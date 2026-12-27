-- 0025 inferred creators from audit details that omitted firewall identity.
-- Only revoke inferred grants. Newer forwards record the creator directly.
-- Request IDs can be reused, so require a single creation workflow and audit
-- event, the linked run on this firewall and an exact endpoint match.
WITH cutoff AS (
    SELECT applied_at FROM schema_migrations WHERE version = 25
), creation_runs AS (
    SELECT request_id, min(id) AS run_id
    FROM workflow_runs
    WHERE request_id <> '' AND trigger = 'port_forward_create' AND NOT dry_run
    GROUP BY request_id HAVING count(*) = 1
), creation_events AS (
    SELECT request_id, min(id) AS audit_id
    FROM audit_log
    WHERE request_id <> '' AND action = 'admin_create_port_forward'
    GROUP BY request_id HAVING count(*) = 1
), verified AS (
    SELECT m.id
    FROM managed_vips m
    JOIN firewalls f ON f.id = m.firewall_id
    LEFT JOIN public_ips p ON p.id = m.public_ip_id AND p.firewall_id = m.firewall_id
    JOIN workflow_runs w ON w.id = m.workflow_run_id AND w.firewall_id = m.firewall_id
    JOIN creation_runs r ON r.run_id = w.id
    JOIN creation_events e ON e.request_id = r.request_id
    JOIN audit_log a ON a.id = e.audit_id
    WHERE w.subject_type = 'port_forward' AND w.subject_id = m.vip_name AND w.status = 'success'
      AND a.outcome = 'success' AND a.user_id = m.created_by_user_id AND a.target = m.vip_name
      AND a.created_at BETWEEN m.created_at AND (SELECT applied_at FROM cutoff)
      AND a.detail = m.protocol || '/' ||
          NULLIF(CASE WHEN m.public_ip_id IS NULL THEN f.external_ip ELSE p.address END, '') ||
          ':' || m.ext_port || ' → ' || m.mapped_ip || ':' || m.mapped_port ||
          ' via ' || m.dst_interface || '/' || m.vlan_interface
)
UPDATE managed_vips m
SET created_by_user_id = NULL
WHERE m.created_by_user_id IS NOT NULL
  AND (m.created_at IS NULL OR m.created_at <= (SELECT applied_at FROM cutoff))
  AND NOT EXISTS (SELECT 1 FROM verified WHERE verified.id = m.id);
