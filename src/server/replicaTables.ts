/** Which tables the desktop app's local copy holds (Phase 1). Shared by the
 * server (src/server/replica.ts), the migration generator
 * (scripts/gen-data-changes.ts) and the tests. No imports: plain data. */

/** Tables never copied to a computer: credentials and secrets, server-side
 * records (FBR, payments, the offline pilot's own bookkeeping), logs written
 * on every request, the website builder, and the change logs themselves.
 * Whatever is not excluded is still read only through the same rules as
 * /api/db (a login gets only what it may read there). */
export const REPLICA_EXCLUDED = new Set([
  "data_changes", "offline_changes", "sync_outbox", "sync_meta",
  "fbr_credentials", "fbr_submissions", "fbr_test_sessions", "fbr_scenario_tests", "fbr_scenario_attempts",
  "offline_devices", "offline_ops", "offline_exceptions",
  "pra_accounts", "pra_pos", "pra_submissions", "pra_audit", "pra_tax_rules", "pra_rule_assignments", "pra_platform",
  "payment_merchants", "payment_attempts", "payment_audit", "payment_events", "payment_refunds", "payment_access_requests",
  "business_link_tokens", "backups", "server_audit_log", "invoice_warranties", "dist_stay_state", "catalog_ownership_log", "onboarding_requests",
  "dist_loc_points", "dist_loc_sessions",
  "supplier_directory", "tenant_supplier_districts",
  "catalog_prices", "catalog_price_proposals", "catalog_price_responses", "catalog_change_requests",
  "platform_settings", "platform_invoices", "platform_payments", "platform_reminders",
  "web_audit", "web_requests", "web_revisions", "web_files", "web_media", "web_domains", "web_sites", "web_pages", "web_products",
]);

/** The platform owner's (Super Admin) copy: the catalogue and the admin lists,
 * followed through the change log. Never a business's stock, prices, sales,
 * customers or patients. */
export const ADMIN_COPY_TABLES = ["categories", "generic_names", "products", "sub_categories", "tenants", "uoms", "users"];
/** Its small platform tables, which have no change log: sent whole with every check. */
export const ADMIN_COPY_WHOLE = ["plan_addons", "subscription_plans"];

/** How a table belongs to a business: by its tenant_id column, the tenants
 * table itself (its id), or settings (keys "<tenant id>::name"). Null: not a
 * business's table (platform tables). */
export function replicaTableKind(table: string, columns: string[]): "tenant" | "tenants" | "settings" | null {
  if (table === "tenants") return "tenants";
  if (table === "settings") return "settings";
  return columns.includes("tenant_id") ? "tenant" : null;
}
