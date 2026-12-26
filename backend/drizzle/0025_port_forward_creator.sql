ALTER TABLE "managed_vips" ADD COLUMN "created_by_user_id" integer;
--> statement-breakpoint
-- Existing forwards get their creator from the audit trail, matched on both the
-- name and the published target (names repeat across firewalls).
UPDATE "managed_vips" AS m SET "created_by_user_id" = (
	SELECT a."user_id" FROM "audit_log" AS a
	WHERE a."action" = 'admin_create_port_forward' AND a."target" = m."vip_name"
		AND strpos(a."detail", ' → ' || m."mapped_ip" || ':' || m."mapped_port" || ' via ') > 0
	ORDER BY a."id" DESC LIMIT 1
);
