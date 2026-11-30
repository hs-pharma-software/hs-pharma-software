/** The products a business carries: its own, and those it has stock rows for.
 * Figures about "the stock" start from these, a few thousand rows, instead of
 * reading the whole shared catalogue to find them. For use inside
 * "p.id IN (...)"; takes the business's id twice. */
export const CARRIED_PRODUCTS = `SELECT held.product_id FROM product_batches held WHERE held.tenant_id = ? AND held.deleted_at IS NULL
  UNION SELECT mine.id FROM products mine WHERE mine.tenant_id = ? AND mine.deleted_at IS NULL`;
