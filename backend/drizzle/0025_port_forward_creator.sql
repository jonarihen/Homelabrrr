ALTER TABLE "managed_vips" ADD COLUMN "created_by_user_id" integer;
--> statement-breakpoint
-- Existing forwards get their creator from the audit trail. Names repeat across
-- firewalls, so protocol, external port, target and interfaces must match too,
-- and a history naming more than one creator leaves it empty (admin-only).
UPDATE "managed_vips" AS m SET "created_by_user_id" = (
	SELECT min(a."user_id") FROM "audit_log" AS a
	WHERE a."action" = 'admin_create_port_forward' AND a."target" = m."vip_name"
		AND starts_with(a."detail", m."protocol" || '/')
		AND strpos(a."detail", ':' || m."ext_port" || ' → ' || m."mapped_ip" || ':' || m."mapped_port" || ' via ' || m."dst_interface" || '/' || m."vlan_interface") > 0
	HAVING count(DISTINCT a."user_id") = 1
);
