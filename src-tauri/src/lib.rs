use tauri_plugin_sql::{Migration, MigrationKind};

mod print;

// Full local schema for the offline-first pharmacy app.
//
// Design notes:
// - Every business table uses a client-generated TEXT `id` (UUID) instead of an
//   autoincrement integer, so rows created offline never collide with rows
//   created elsewhere before they've synced.
// - `created_at` / `updated_at` are ISO-8601 strings (UTC). `updated_at` is the
//   field the sync engine uses for last-write-wins conflict resolution.
// - `deleted_at` is a soft-delete marker (nullable) so deletes can be
//   propagated by the sync engine instead of losing the row's sync history.
// - `sync_outbox` records every local write (insert/update/delete) so the sync
//   engine can replay them to Turso once the app is back online.
// - `sync_meta` is a small key/value table used to remember per-table sync
//   cursors (last pulled `updated_at`) between runs.
fn schema_sql() -> &'static str {
    r#"
    -- ===== Sync infrastructure =====================================
    CREATE TABLE IF NOT EXISTS sync_outbox (
        id TEXT PRIMARY KEY,
        table_name TEXT NOT NULL,
        row_id TEXT NOT NULL,
        op TEXT NOT NULL CHECK (op IN ('insert','update','delete')),
        payload TEXT,
        created_at TEXT NOT NULL,
        synced_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sync_outbox_pending ON sync_outbox (synced_at);

    CREATE TABLE IF NOT EXISTS sync_meta (
        key TEXT PRIMARY KEY,
        value TEXT
    );

    -- ===== Settings ==================================================
    CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at TEXT NOT NULL
    );

    -- ===== Products / catalog =======================================
    CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        flat_discount_pct REAL DEFAULT 0,
        description TEXT,
        image_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sub_categories (
        id TEXT PRIMARY KEY,
        category_id TEXT NOT NULL REFERENCES categories(id),
        name TEXT NOT NULL,
        description TEXT,
        image_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS uoms (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        barcode TEXT,
        name TEXT NOT NULL,
        company_name TEXT,
        description TEXT,
        category_id TEXT REFERENCES categories(id),
        sub_category_id TEXT REFERENCES sub_categories(id),
        base_unit_id TEXT REFERENCES uoms(id),
        secondary_unit_id TEXT REFERENCES uoms(id),
        packing REAL DEFAULT 1,
        tax_rate_pct REAL DEFAULT 0,
        gst_rate_pct REAL DEFAULT 0,
        apply_further_tax INTEGER DEFAULT 0,
        max_stock_qty REAL,
        stock_expiry_limit_days INTEGER,
        location TEXT,
        sale_type TEXT,
        sro_no TEXT,
        sro_item_serial_no TEXT,
        pct_code TEXT,
        online_store_status TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_products_barcode ON products (barcode);
    CREATE INDEX IF NOT EXISTS idx_products_name ON products (name);

    CREATE TABLE IF NOT EXISTS product_batches (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL REFERENCES products(id),
        batch_no TEXT,
        expiry_date TEXT,
        qty REAL NOT NULL DEFAULT 0,
        location TEXT,
        purchase_price REAL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_product_batches_product ON product_batches (product_id);

    CREATE TABLE IF NOT EXISTS price_list (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL REFERENCES products(id),
        batch_no TEXT,
        sale_price REAL DEFAULT 0,
        wholesale_price REAL DEFAULT 0,
        mrp REAL DEFAULT 0,
        comment TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_price_list_product ON price_list (product_id);

    -- ===== Parties: customers / suppliers / staff / salesmen =======
    CREATE TABLE IF NOT EXISTS customers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT,
        phone TEXT,
        cnic_ntn TEXT,
        address TEXT,
        area TEXT,
        province TEXT,
        license_no TEXT,
        license_expiry TEXT,
        discount_pct REAL DEFAULT 0,
        opening_balance REAL DEFAULT 0,
        balance_type TEXT DEFAULT 'receivable',
        credit_limit REAL,
        income_tax_status TEXT,
        sales_tax_status TEXT,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS suppliers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        company_name TEXT,
        email TEXT,
        cnic TEXT,
        phone TEXT,
        address TEXT,
        discount_pct REAL DEFAULT 0,
        opening_balance REAL DEFAULT 0,
        balance_type TEXT DEFAULT 'payable',
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS staff (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        designation TEXT,
        phone TEXT,
        cnic TEXT,
        address TEXT,
        opening_balance REAL DEFAULT 0,
        balance_type TEXT DEFAULT 'payable',
        basic_pay REAL DEFAULT 0,
        date_of_joining TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS salesmen (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    -- ===== Banks / cash =============================================
    CREATE TABLE IF NOT EXISTS banks (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        account_no TEXT,
        account_title TEXT,
        address TEXT,
        phone TEXT,
        opening_balance REAL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS bank_ledger_entries (
        id TEXT PRIMARY KEY,
        bank_id TEXT NOT NULL REFERENCES banks(id),
        date TEXT NOT NULL,
        transaction_type TEXT NOT NULL,
        slip_no TEXT,
        amount REAL NOT NULL DEFAULT 0,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS cash_register_entries (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        transaction_type TEXT NOT NULL,
        amount REAL NOT NULL DEFAULT 0,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    -- ===== Sales: invoices ===========================================
    CREATE TABLE IF NOT EXISTS invoices (
        id TEXT PRIMARY KEY,
        invoice_no INTEGER,
        date TEXT NOT NULL,
        inv_on TEXT DEFAULT 'cash',
        invoice_type TEXT DEFAULT 'retail',
        description TEXT,
        salesman_id TEXT REFERENCES salesmen(id),
        customer_id TEXT REFERENCES customers(id),
        total REAL DEFAULT 0,
        charges REAL DEFAULT 0,
        discount_pct REAL DEFAULT 0,
        discount_rs REAL DEFAULT 0,
        tax_pct REAL DEFAULT 0,
        payable REAL DEFAULT 0,
        paid REAL DEFAULT 0,
        balance REAL DEFAULT 0,
        is_return INTEGER DEFAULT 0,
        is_memorized INTEGER DEFAULT 0,
        converted_invoice_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices (customer_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices (date);

    CREATE TABLE IF NOT EXISTS invoice_items (
        id TEXT PRIMARY KEY,
        invoice_id TEXT NOT NULL REFERENCES invoices(id),
        product_id TEXT NOT NULL REFERENCES products(id),
        batch_no TEXT,
        packing REAL DEFAULT 1,
        uom_id TEXT REFERENCES uoms(id),
        avail_qty REAL,
        qty REAL NOT NULL DEFAULT 0,
        bonus_qty REAL DEFAULT 0,
        purchase_price REAL DEFAULT 0,
        sale_price REAL DEFAULT 0,
        tax_pct REAL DEFAULT 0,
        further_tax_pct REAL DEFAULT 0,
        tax_rs REAL DEFAULT 0,
        discount_pct REAL DEFAULT 0,
        discount_rs REAL DEFAULT 0,
        total REAL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items (invoice_id);

    -- ===== Purchasing: orders / purchases ============================
    CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        order_no INTEGER,
        date TEXT NOT NULL,
        supplier_id TEXT REFERENCES suppliers(id),
        order_type TEXT,
        estimated_price REAL DEFAULT 0,
        advance_payment REAL DEFAULT 0,
        payment_method TEXT,
        bank_id TEXT REFERENCES banks(id),
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS order_items (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(id),
        product_id TEXT NOT NULL REFERENCES products(id),
        packing REAL DEFAULT 1,
        uom_id TEXT REFERENCES uoms(id),
        purchase_price REAL DEFAULT 0,
        qty REAL NOT NULL DEFAULT 0,
        avail_qty REAL,
        max_stock_qty REAL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS purchases (
        id TEXT PRIMARY KEY,
        purchase_no INTEGER,
        date TEXT NOT NULL,
        order_id TEXT REFERENCES orders(id),
        supplier_id TEXT REFERENCES suppliers(id),
        supplier_invoice_no TEXT,
        discount_rs REAL DEFAULT 0,
        discount_pct REAL DEFAULT 0,
        tax REAL DEFAULT 0,
        payable REAL DEFAULT 0,
        paid_amount REAL DEFAULT 0,
        balance REAL DEFAULT 0,
        description TEXT,
        payment_method TEXT,
        bank_id TEXT REFERENCES banks(id),
        slip_no TEXT,
        advance_payment REAL DEFAULT 0,
        is_return INTEGER DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchases (supplier_id);

    CREATE TABLE IF NOT EXISTS purchase_items (
        id TEXT PRIMARY KEY,
        purchase_id TEXT NOT NULL REFERENCES purchases(id),
        product_id TEXT NOT NULL REFERENCES products(id),
        location TEXT,
        batch_no TEXT,
        expiry_date TEXT,
        uom_id TEXT REFERENCES uoms(id),
        purchase_price REAL DEFAULT 0,
        booked_qty REAL DEFAULT 0,
        received_qty REAL DEFAULT 0,
        avail_qty REAL,
        amount REAL DEFAULT 0,
        st_pct REAL DEFAULT 0,
        wht_pct REAL DEFAULT 0,
        total REAL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase ON purchase_items (purchase_id);

    -- ===== Expenses / Revenue / Salary ===============================
    CREATE TABLE IF NOT EXISTS expense_categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS expenses (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        category_id TEXT REFERENCES expense_categories(id),
        expense_by TEXT,
        amount REAL NOT NULL DEFAULT 0,
        payment_method TEXT,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS revenue_categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS revenues (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        category_id TEXT REFERENCES revenue_categories(id),
        revenue_by TEXT,
        amount REAL NOT NULL DEFAULT 0,
        payment_method TEXT,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS salaries (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        salary_month TEXT,
        salary_year INTEGER,
        staff_id TEXT REFERENCES staff(id),
        basic_pay REAL DEFAULT 0,
        payment_method TEXT,
        incentive REAL DEFAULT 0,
        deduction REAL DEFAULT 0,
        tax_rs REAL DEFAULT 0,
        payable_salary REAL DEFAULT 0,
        paid_salary REAL DEFAULT 0,
        balance_salary REAL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    -- ===== Ledger adjustments (shared by customers/suppliers/staff) ==
    CREATE TABLE IF NOT EXISTS ledger_adjustments (
        id TEXT PRIMARY KEY,
        party_type TEXT NOT NULL CHECK (party_type IN ('customer','supplier','staff')),
        party_id TEXT NOT NULL,
        date TEXT NOT NULL,
        invoice_no TEXT,
        balance_type TEXT DEFAULT 'adjustment',
        payment_method TEXT,
        paid_amount REAL DEFAULT 0,
        comment TEXT,
        sms_sent INTEGER DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ledger_party ON ledger_adjustments (party_type, party_id);

    -- ===== Tasks / Attendance / Audit ================================
    CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        assign_date TEXT NOT NULL,
        task_name TEXT NOT NULL,
        assign_by TEXT,
        assign_to TEXT,
        status TEXT DEFAULT 'pending',
        finished_date TEXT,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS attendance (
        id TEXT PRIMARY KEY,
        staff_id TEXT NOT NULL REFERENCES staff(id),
        date TEXT NOT NULL,
        time_in TEXT,
        time_out TEXT,
        hours REAL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS audits (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        audit_name TEXT,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_items (
        id TEXT PRIMARY KEY,
        audit_id TEXT NOT NULL REFERENCES audits(id),
        product_id TEXT NOT NULL REFERENCES products(id),
        counted_qty REAL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    -- ===== Utilities ==================================================
    CREATE TABLE IF NOT EXISTS delete_history (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        delete_from TEXT NOT NULL,
        delete_by TEXT,
        reason TEXT,
        created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS backups (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        status TEXT,
        file_name TEXT,
        created_at TEXT NOT NULL
    );
    "#
}

/// Products <-> Suppliers many-to-many link (Products -> Assign To Supplier).
fn schema_sql_v2() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS product_suppliers (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL REFERENCES products(id),
        supplier_id TEXT NOT NULL REFERENCES suppliers(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_product_suppliers_supplier ON product_suppliers (supplier_id);
    CREATE INDEX IF NOT EXISTS idx_product_suppliers_product ON product_suppliers (product_id);
    "#
}

/// Links a return invoice back to the original bill it's returning items
/// from (Sale Item Return now picks the original invoice first, then items
/// off it, instead of a free-form product search).
fn schema_sql_v3() -> &'static str {
    r#"
    ALTER TABLE invoices ADD COLUMN original_invoice_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_invoices_original ON invoices (original_invoice_id);
    "#
}

/// Quotations: reuses the invoices table (is_quotation=1) so line items,
/// customer/salesman fields etc. are shared, but with their own numbering
/// sequence and kept out of every real invoice/sales query. Accepting a
/// quotation creates a brand-new invoice row and stamps converted_invoice_id
/// back onto the quotation, rather than mutating it in place.
fn schema_sql_v4() -> &'static str {
    r#"
    ALTER TABLE invoices ADD COLUMN is_quotation INTEGER DEFAULT 0;
    ALTER TABLE invoices ADD COLUMN quotation_no INTEGER;
    CREATE INDEX IF NOT EXISTS idx_invoices_quotation ON invoices (is_quotation);
    "#
}

/// Mirrors v3's invoice linking, but for purchases: lets Purchase Item
/// Return (and the new whole-invoice Purchase Return) pick the original
/// purchase first, then compute what's still returnable per line.
fn schema_sql_v5() -> &'static str {
    r#"
    ALTER TABLE purchases ADD COLUMN original_purchase_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_purchases_original ON purchases (original_purchase_id);
    "#
}

/// Sub Categories get the same flat_discount_pct Categories already had —
/// previously only Categories carried a discount column, and neither one
/// was actually settable from any form (Add/Edit always wrote 0), so the
/// field existed but could never do anything.
fn schema_sql_v6() -> &'static str {
    r#"
    ALTER TABLE sub_categories ADD COLUMN flat_discount_pct REAL DEFAULT 0;
    "#
}

/// View Financial Closing was reading a single settings key (only ever the
/// *last* closing, no history, no way to view/print/delete a past one) —
/// this gives each closing its own row like every other record in the app.
fn schema_sql_v7() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS financial_closings (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        closed_at TEXT NOT NULL,
        batch_action TEXT NOT NULL,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    "#
}

/// Sub Category can now carry a default Secondary Unit (e.g. every product
/// in "Tablets" defaults to Tab, "Injections" to Inj) so Product Detail can
/// auto-fill it instead of picking every time — supports the Pack/sub-unit
/// price-and-qty conversion feature across Products, Purchase, Order,
/// Quotation and Invoice.
fn schema_sql_v8() -> &'static str {
    r#"
    ALTER TABLE sub_categories ADD COLUMN default_secondary_unit_id TEXT;
    "#
}

/// Tenants can now carry an MRP discount percentage so that a "dealer portal"
/// login shows all stock prices as MRP * (1 - discount / 100) — used e.g.
/// for "Hadayat Ullah & Sons Pharmacy" at 14.5 %.
fn schema_sql_v10() -> &'static str {
    r#"
    ALTER TABLE tenants ADD COLUMN mrp_discount_pct REAL DEFAULT 0;
    "#
}

/// Dealer portal: a tenant can be a read-only view of another tenant's stock.
/// When source_tenant_id is set the stock page queries that tenant's data
/// instead of the dealer's own (which would be empty).
fn schema_sql_v11() -> &'static str {
    r#"
    ALTER TABLE tenants ADD COLUMN source_tenant_id TEXT;
    "#
}

/// Per-user module permissions for staff accounts. NULL means full access
/// (backward-compatible default). A JSON array of module keys restricts the
/// user to only those modules in the sidebar and settings.
fn schema_sql_v12() -> &'static str {
    r#"
    ALTER TABLE users ADD COLUMN permissions TEXT;
    "#
}

fn schema_sql_v13() -> &'static str {
    r#"
    ALTER TABLE invoices ADD COLUMN fbr_invoice_no TEXT;
    "#
}

fn schema_sql_v14() -> &'static str {
    r#"
    ALTER TABLE products ADD COLUMN hs_code TEXT;
    ALTER TABLE products ADD COLUMN fbr_sale_type TEXT;
    ALTER TABLE products ADD COLUMN fbr_sale_rate REAL DEFAULT 0;
    ALTER TABLE products ADD COLUMN fbr_uom TEXT;
    "#
}

/// Per-invoice buyer snapshot: walk-in customers have no customers row, and
/// FBR needs the buyer details exactly as they were at sale time.
fn schema_sql_v15() -> &'static str {
    r#"
    ALTER TABLE invoices ADD COLUMN customer_name TEXT;
    ALTER TABLE invoices ADD COLUMN customer_phone TEXT;
    ALTER TABLE invoices ADD COLUMN buyer_ntn_cnic TEXT;
    ALTER TABLE invoices ADD COLUMN buyer_province TEXT;
    ALTER TABLE invoices ADD COLUMN buyer_address TEXT;
    ALTER TABLE invoices ADD COLUMN buyer_registration_type TEXT;
    "#
}

/// Narcotic / controlled-drug flag. Backfilled from name + description using
/// the same keywords as src/lib/narcotics.ts.
fn schema_sql_v16() -> &'static str {
    r#"
    ALTER TABLE products ADD COLUMN is_narcotic INTEGER DEFAULT 0;
    UPDATE products SET is_narcotic = 1
    WHERE UPPER(name || ' ' || COALESCE(description, '')) LIKE '%ALPRAZOLAM%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%BROMAZEPAM%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%DIAZEPAM%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%LORAZEPAM%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%CLONAZEPAM%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%MIDAZOLAM%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%CHLORDIAZEPOXIDE%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%OXAZEPAM%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%TEMAZEPAM%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%NITRAZEPAM%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%ZOLPIDEM%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%PHENOBARBITAL%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%TRAMADOL%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%TAPENTADOL%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%NALBUPHINE%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%PENTAZOCINE%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%BUPRENORPHINE%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%MORPHINE%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%PETHIDINE%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%MEPERIDINE%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%FENTANYL%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%CODEINE%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%METHADONE%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%KETAMINE%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%OXYCODONE%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%HYDROCODONE%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%DEXTROPROPOXYPHENE%'
       OR UPPER(name || ' ' || COALESCE(description, '')) LIKE '%EPHEDRINE%';
    "#
}

/// Correct product FBR data to values FBR's reference APIs accept: valid HS
/// codes, UOM allowed per HS code, FBR sale-type names, 18% standard rate and
/// FBR's SRO schedule name for exempt goods.
fn schema_sql_v17() -> &'static str {
    r#"
    UPDATE products SET hs_code = '3004.9099' WHERE hs_code = '3004.9090';
    UPDATE products SET hs_code = '3004.5090' WHERE hs_code = '3004.5000';
    UPDATE products SET hs_code = '9018.3110' WHERE hs_code = '9018.3100';
    UPDATE products SET hs_code = '9018.3990' WHERE hs_code = '9018.3900';
    UPDATE products SET hs_code = '9018.9090' WHERE hs_code = '9018.9000';
    UPDATE products SET fbr_uom = 'Packs' WHERE hs_code LIKE '3004.%' AND COALESCE(fbr_uom, '') NOT IN ('Packs', 'KG');
    UPDATE products SET fbr_uom = 'KG' WHERE hs_code LIKE '3005.%' AND COALESCE(fbr_uom, '') <> 'KG';
    UPDATE products SET fbr_uom = 'Numbers, pieces, units'
      WHERE (hs_code LIKE '9018.%' OR hs_code LIKE '9021.%' OR hs_code LIKE '3822.%') AND fbr_uom IS NULL;
    UPDATE products SET fbr_sale_type = 'Exempt goods' WHERE fbr_sale_type = 'Goods exempt';
    UPDATE products SET fbr_sale_type = 'Goods at Reduced Rate' WHERE fbr_sale_type = 'Goods at reduced rate';
    UPDATE products SET fbr_sale_type = 'Goods at zero-rate' WHERE fbr_sale_type = 'Goods at zero rate';
    UPDATE products SET fbr_sale_rate = 18 WHERE fbr_sale_type = 'Goods at standard rate (default)' AND fbr_sale_rate = 17;
    UPDATE products SET sro_no = '6th Schd Table I'
      WHERE fbr_sale_type = 'Exempt goods' AND sro_no IN ('6th Schedule', 'Sixth Schedule Table I', '6th Schedule Table I');
    UPDATE products SET sro_item_serial_no = '' WHERE fbr_sale_type = 'Exempt goods' AND sro_item_serial_no = '1';
    "#
}

/// Exempt products get SRO "Eighth Schedule Table 1" item 81, the only SRO
/// item FBR's reference APIs (SroSchedule/SROItem) offer for drugs at the
/// Exempt rate. Products already given a serial are left alone.
fn schema_sql_v18() -> &'static str {
    r#"
    UPDATE products SET sro_no = 'Eighth Schedule Table 1', sro_item_serial_no = '81'
    WHERE fbr_sale_type = 'Exempt goods' AND COALESCE(sro_item_serial_no, '') = '';
    "#
}

/// DRAP regulatory data for imported products. Name/description/company stay
/// in their existing columns; only the registration number (used to match on
/// re-import) and the remaining regulatory details (JSON) are new.
fn schema_sql_v19() -> &'static str {
    r#"
    ALTER TABLE products ADD COLUMN drap_reg_no TEXT;
    ALTER TABLE products ADD COLUMN drap_meta TEXT;
    CREATE INDEX IF NOT EXISTS idx_products_drap_reg_no ON products (drap_reg_no);
    "#
}

/// Shared list of product descriptions (generic names) for the Description
/// suggestion menu, seeded once from existing products. The id is derived
/// from the uppercased name so every device and Turso produce the same id
/// for the same name, and the unique index blocks case-only duplicates.
fn schema_sql_v20() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS generic_names (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_generic_names_name ON generic_names (UPPER(TRIM(name)));
    INSERT OR IGNORE INTO generic_names (id, name, created_at, updated_at)
    SELECT 'gn-' || lower(hex(UPPER(TRIM(description)))), TRIM(MIN(description)), '2026-10-23T00:00:00.000Z', '2026-10-23T00:00:00.000Z'
    FROM products
    WHERE deleted_at IS NULL AND TRIM(COALESCE(description, '')) <> ''
    GROUP BY UPPER(TRIM(description));
    "#
}

/// FBR fixes the unit per HS code (KG for rubber teats, disinfectants, soap,
/// diapers...), so the quantity sent must be in that unit: fbr_qty_factor is
/// how much of the FBR unit one base unit is (a 500 g pack in KG = 0.5).
/// Also corrects four non-medicines that were classed as exempt medicines;
/// each update only applies while the product still has the old value.
fn schema_sql_v22() -> &'static str {
    r#"
    ALTER TABLE products ADD COLUMN fbr_qty_factor REAL DEFAULT 1;
    UPDATE products SET hs_code = '3822.1900', fbr_sale_type = 'Goods at standard rate (default)', fbr_sale_rate = 18,
        fbr_uom = 'Numbers, pieces, units', sro_no = '', sro_item_serial_no = ''
      WHERE name = 'ACON MALARIA' AND hs_code = '3004.9099';
    UPDATE products SET hs_code = '3822.1900', fbr_sale_type = 'Goods at standard rate (default)', fbr_sale_rate = 18,
        fbr_uom = 'Numbers, pieces, units', sro_no = '', sro_item_serial_no = ''
      WHERE name = 'ONCALL EXTRA SUGAR STRIP' AND hs_code = '3004.9099';
    UPDATE products SET hs_code = '9018.3990', fbr_sale_type = 'Goods at standard rate (default)', fbr_sale_rate = 18,
        fbr_uom = 'Numbers, pieces, units', sro_no = '', sro_item_serial_no = ''
      WHERE name = 'IV CANULA 22G' AND hs_code = '3004.9099';
    UPDATE products SET hs_code = '3924.9000', fbr_sale_type = 'Goods at standard rate (default)', fbr_sale_rate = 18,
        fbr_uom = 'Numbers, pieces, units', sro_no = '', sro_item_serial_no = ''
      WHERE name = 'MECHICO FEEDER' AND hs_code = '3004.9099';
    "#
}

/// Action permissions for staff logins (edit/delete invoice or purchase,
/// submit to FBR), stored as a JSON array of DENIED action keys so every
/// existing staff login keeps full access until the owner restricts it.
fn schema_sql_v23() -> &'static str {
    r#"
    ALTER TABLE users ADD COLUMN denied_actions TEXT;
    "#
}

/// Purchase drafts: the Add Purchase form's state as JSON. Saved explicitly
/// (Draft button) or automatically while typing, so work survives the app
/// closing or crashing; removed when the purchase is saved.
fn schema_sql_v24() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS purchase_drafts (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        title TEXT,
        payload TEXT NOT NULL,
        is_auto INTEGER DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_purchase_drafts_tenant ON purchase_drafts (tenant_id);
    "#
}

/// Per-tenant controls set by the Super Admin: business type, accessible
/// sections (NULL = the plan's modules), actions denied to every login of the
/// tenant, whether FBR Digital Invoicing is allowed, and whether the tenant
/// may edit its print templates.
fn schema_sql_v25() -> &'static str {
    r#"
    ALTER TABLE tenants ADD COLUMN business_type TEXT;
    ALTER TABLE tenants ADD COLUMN allowed_modules TEXT;
    ALTER TABLE tenants ADD COLUMN denied_actions TEXT;
    ALTER TABLE tenants ADD COLUMN fbr_allowed INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE tenants ADD COLUMN print_templates_editable INTEGER NOT NULL DEFAULT 1;
    "#
}

/// Restaurant module. Every table is private to one tenant (tenant_id on
/// every row, every query filters by it). Menu items live here, NOT in the
/// shared `products` catalog, so a restaurant never sees another business's
/// products. `local_secrets` is device-only (never synced): PRA tokens.
fn schema_sql_v26() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS rest_categories (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT,
        sort_order INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1, avail_from TEXT, avail_to TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rest_categories_tenant ON rest_categories (tenant_id);

    CREATE TABLE IF NOT EXISTS rest_menu_items (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, category_id TEXT, code TEXT NOT NULL, name TEXT NOT NULL,
        description TEXT, price REAL NOT NULL DEFAULT 0, takeaway_price REAL, variants TEXT, modifiers TEXT,
        station TEXT, prep_minutes INTEGER, tax_exempt INTEGER DEFAULT 0, is_available INTEGER DEFAULT 1,
        image TEXT, sort_order INTEGER DEFAULT 0, cost REAL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rest_menu_items_tenant ON rest_menu_items (tenant_id, category_id);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_rest_menu_items_code ON rest_menu_items (tenant_id, code) WHERE deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS rest_tables (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, area TEXT, capacity INTEGER DEFAULT 4,
        sort_order INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1, status TEXT NOT NULL DEFAULT 'available',
        current_order_id TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rest_tables_tenant ON rest_tables (tenant_id);

    CREATE TABLE IF NOT EXISTS rest_orders (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, order_no INTEGER NOT NULL, order_type TEXT NOT NULL,
        table_id TEXT, status TEXT NOT NULL DEFAULT 'open', customer_name TEXT, customer_phone TEXT, guests INTEGER,
        cashier_id TEXT, cashier_name TEXT, offers TEXT, coupon TEXT,
        gross REAL DEFAULT 0, discount REAL DEFAULT 0, service_charge REAL DEFAULT 0, tax REAL DEFAULT 0,
        tax_rate REAL DEFAULT 0, total REAL DEFAULT 0, paid REAL DEFAULT 0, payment_status TEXT NOT NULL DEFAULT 'unpaid',
        payments TEXT, invoice_no INTEGER, invoiced_at TEXT, refund_of TEXT, cancel_reason TEXT, notes TEXT,
        opened_at TEXT, closed_at TEXT, pra_status TEXT NOT NULL DEFAULT 'not_required', pra_invoice_no TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rest_orders_tenant ON rest_orders (tenant_id, status);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_rest_orders_no ON rest_orders (tenant_id, order_no);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_rest_orders_invoice ON rest_orders (tenant_id, invoice_no) WHERE invoice_no IS NOT NULL;

    CREATE TABLE IF NOT EXISTS rest_order_items (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, order_id TEXT NOT NULL, menu_item_id TEXT, deal_id TEXT,
        parent_item_id TEXT, code TEXT, name TEXT NOT NULL, category_id TEXT, variant TEXT, modifiers TEXT,
        qty REAL NOT NULL DEFAULT 1, unit_price REAL NOT NULL DEFAULT 0, line_total REAL NOT NULL DEFAULT 0,
        tax_exempt INTEGER DEFAULT 0, notes TEXT, station TEXT, kitchen_status TEXT NOT NULL DEFAULT 'new',
        kot_no INTEGER, sent_at TEXT, cancel_reason TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rest_order_items_order ON rest_order_items (tenant_id, order_id);
    CREATE INDEX IF NOT EXISTS idx_rest_order_items_kitchen ON rest_order_items (tenant_id, kitchen_status);

    CREATE TABLE IF NOT EXISTS rest_kots (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, order_id TEXT NOT NULL, kot_no INTEGER NOT NULL, station TEXT,
        item_ids TEXT, printed_count INTEGER DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rest_kots_order ON rest_kots (tenant_id, order_id);

    CREATE TABLE IF NOT EXISTS rest_deals (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, description TEXT,
        image TEXT, price REAL NOT NULL DEFAULT 0, items TEXT NOT NULL, start_date TEXT, end_date TEXT, days TEXT,
        start_time TEXT, end_time TEXT, max_redemptions INTEGER, redemptions INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_rest_deals_code ON rest_deals (tenant_id, code) WHERE deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS rest_offers (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL,
        value REAL DEFAULT 0, buy_qty INTEGER, get_qty INTEGER, applies_to TEXT NOT NULL DEFAULT 'order', target_ids TEXT,
        min_order REAL, min_qty REAL, max_discount REAL, start_date TEXT, end_date TEXT, days TEXT, start_time TEXT,
        end_time TEXT, usage_limit INTEGER, used_count INTEGER DEFAULT 0, coupon_code TEXT, stackable INTEGER DEFAULT 0,
        exclude_discounted INTEGER DEFAULT 1, is_active INTEGER DEFAULT 1,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_rest_offers_code ON rest_offers (tenant_id, code) WHERE deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS rest_ingredients (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, unit TEXT NOT NULL, purchase_unit TEXT,
        purchase_factor REAL DEFAULT 1, stock REAL NOT NULL DEFAULT 0, cost REAL DEFAULT 0, reorder_level REAL DEFAULT 0,
        is_active INTEGER DEFAULT 1,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rest_ingredients_tenant ON rest_ingredients (tenant_id);

    CREATE TABLE IF NOT EXISTS rest_recipe_lines (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, menu_item_id TEXT NOT NULL, ingredient_id TEXT NOT NULL,
        qty REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rest_recipe_item ON rest_recipe_lines (tenant_id, menu_item_id);

    CREATE TABLE IF NOT EXISTS rest_stock_moves (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, ingredient_id TEXT NOT NULL, qty REAL NOT NULL, reason TEXT NOT NULL,
        ref_id TEXT, note TEXT, created_by TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rest_stock_moves_tenant ON rest_stock_moves (tenant_id, ingredient_id);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_rest_stock_moves_ref ON rest_stock_moves (tenant_id, ingredient_id, reason, ref_id);

    CREATE TABLE IF NOT EXISTS rest_pra_submissions (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, order_id TEXT NOT NULL, usin TEXT NOT NULL, invoice_type INTEGER NOT NULL,
        ref_usin TEXT, status TEXT NOT NULL, attempts INTEGER DEFAULT 0, pra_invoice_no TEXT, response_code TEXT,
        response_text TEXT, payload TEXT, last_error TEXT, submitted_at TEXT, lock_until TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_rest_pra_usin ON rest_pra_submissions (tenant_id, usin, invoice_type);

    CREATE TABLE IF NOT EXISTS rest_audit (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT, user_name TEXT, action TEXT NOT NULL,
        record_type TEXT, record_id TEXT, detail TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rest_audit_tenant ON rest_audit (tenant_id, created_at);

    CREATE TABLE IF NOT EXISTS local_secrets (
        key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    "#
}

/// Electric / Electronics / Solar store module. Tenant-owned catalog (not the
/// shared pharmacy `products` table), serial-numbered units, documents
/// (sales, purchases, quotations, returns) with frozen line snapshots,
/// signed stock movements in base units, party payments, warranty claims.
/// `local_assets` is device-only (never synced): the uploaded Urdu font.
fn schema_sql_v28() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS es_categories (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, name_ur TEXT, grp TEXT,
        sort_order INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_es_categories_tenant ON es_categories (tenant_id);

    CREATE TABLE IF NOT EXISTS es_products (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, category_id TEXT, product_type TEXT NOT NULL DEFAULT 'general',
        sku TEXT NOT NULL, barcode TEXT, name TEXT NOT NULL, name_ur TEXT, description TEXT, description_ur TEXT,
        brand TEXT, manufacturer TEXT, model TEXT, unit TEXT NOT NULL DEFAULT 'pcs', purchase_unit TEXT,
        purchase_factor REAL NOT NULL DEFAULT 1, cost REAL DEFAULT 0, avg_cost REAL DEFAULT 0, price REAL DEFAULT 0,
        wholesale_price REAL, min_price REAL, tax_rate REAL DEFAULT 0, supplier_id TEXT, reorder_level REAL DEFAULT 0,
        location TEXT, image TEXT, is_active INTEGER DEFAULT 1, serial_tracked INTEGER DEFAULT 0,
        warranty_mfr_months INTEGER, warranty_seller_months INTEGER, specs TEXT, notes TEXT, stock REAL NOT NULL DEFAULT 0,
        hs_code TEXT, fbr_sale_type TEXT, fbr_sale_rate REAL, fbr_uom TEXT, sro_no TEXT, sro_item_serial_no TEXT,
        fbr_qty_factor REAL DEFAULT 1,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_es_products_tenant ON es_products (tenant_id, category_id);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_es_products_sku ON es_products (tenant_id, sku) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_es_products_barcode ON es_products (tenant_id, barcode) WHERE barcode IS NOT NULL AND deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS es_serials (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, product_id TEXT NOT NULL, serial TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'in_stock', purchase_doc_id TEXT, sale_doc_id TEXT, customer_id TEXT, customer_name TEXT,
        warranty_start TEXT, warranty_end TEXT, seller_warranty_end TEXT, supplier_ref TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_es_serials ON es_serials (tenant_id, product_id, serial);
    CREATE INDEX IF NOT EXISTS idx_es_serials_status ON es_serials (tenant_id, status);

    CREATE TABLE IF NOT EXISTS es_docs (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, doc_type TEXT NOT NULL, doc_no INTEGER NOT NULL, date TEXT NOT NULL,
        party_type TEXT, party_id TEXT, party_name TEXT, party_phone TEXT, party_address TEXT, lang TEXT,
        gross REAL DEFAULT 0, discount REAL DEFAULT 0, tax REAL DEFAULT 0, total REAL DEFAULT 0, paid REAL DEFAULT 0,
        balance REAL DEFAULT 0, cost_total REAL DEFAULT 0, payments TEXT, status TEXT NOT NULL DEFAULT 'final',
        ref_doc_id TEXT, supplier_invoice_no TEXT, notes TEXT, valid_until TEXT, fbr_status TEXT, fbr_invoice_no TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_es_docs_no ON es_docs (tenant_id, doc_type, doc_no);
    CREATE INDEX IF NOT EXISTS idx_es_docs_date ON es_docs (tenant_id, doc_type, date);

    CREATE TABLE IF NOT EXISTS es_doc_items (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, doc_id TEXT NOT NULL, product_id TEXT, ref_item_id TEXT,
        sku TEXT, name TEXT NOT NULL, name_ur TEXT, model TEXT, unit TEXT, unit_factor REAL NOT NULL DEFAULT 1,
        qty REAL NOT NULL, base_qty REAL NOT NULL, price REAL NOT NULL DEFAULT 0, discount REAL DEFAULT 0,
        tax_rate REAL DEFAULT 0, tax REAL DEFAULT 0, line_total REAL NOT NULL DEFAULT 0, cost REAL DEFAULT 0,
        serials TEXT, warranty_months INTEGER, warranty_end TEXT, returned_qty REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_es_doc_items_doc ON es_doc_items (tenant_id, doc_id);

    CREATE TABLE IF NOT EXISTS es_stock_moves (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, product_id TEXT NOT NULL, qty REAL NOT NULL, reason TEXT NOT NULL,
        doc_id TEXT, doc_item_id TEXT, unit_cost REAL, note TEXT, created_by TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_es_stock_moves_product ON es_stock_moves (tenant_id, product_id);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_es_stock_moves_line ON es_stock_moves (tenant_id, doc_item_id, reason) WHERE doc_item_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS es_payments (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, party_type TEXT NOT NULL, party_id TEXT, doc_id TEXT,
        amount REAL NOT NULL, method TEXT NOT NULL, date TEXT NOT NULL, note TEXT, created_by TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_es_payments_party ON es_payments (tenant_id, party_type, party_id);

    CREATE TABLE IF NOT EXISTS es_warranty_claims (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, serial_id TEXT, product_id TEXT, customer_id TEXT, customer_name TEXT,
        issue TEXT, status TEXT NOT NULL DEFAULT 'open', resolution TEXT, opened_at TEXT, closed_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_es_claims_tenant ON es_warranty_claims (tenant_id, status);

    CREATE TABLE IF NOT EXISTS es_audit (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT, user_name TEXT, action TEXT NOT NULL,
        record_type TEXT, record_id TEXT, detail TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_es_audit_tenant ON es_audit (tenant_id, created_at);

    CREATE TABLE IF NOT EXISTS local_assets (
        key TEXT PRIMARY KEY, mime TEXT, data TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    "#
}

/// Shared pharmacy / general-store product catalog (v31).
/// Adds catalog_group and product_classification columns so products can be
/// shared across pharmacy-family tenants (retail_pharmacy, medical_store,
/// hospital_pharmacy) while each tenant still maintains its own stock,
/// batches, pricing and transactions.
///
/// catalog_group values:
///   'pharma'        — shared pharma master; visible to retail_pharmacy,
///                     medical_store, hospital_pharmacy
///   'general_store' — shared general-store master; visible to the above
///                     plus general_store tenants
///   NULL            — tenant-private (electric, solar, restaurant, etc.)
///                     or quarantined (tenant_id also NULL)
///
/// product_classification mirrors catalog_group for products that a
/// pharmacy tenant explicitly tagged as Pharma or General Store.
fn schema_sql_v31() -> &'static str {
    r#"
    ALTER TABLE products ADD COLUMN catalog_group TEXT;
    ALTER TABLE products ADD COLUMN product_classification TEXT;
    ALTER TABLE categories ADD COLUMN catalog_group TEXT;
    ALTER TABLE sub_categories ADD COLUMN catalog_group TEXT;
    CREATE INDEX IF NOT EXISTS idx_products_catalog_group ON products (catalog_group) WHERE catalog_group IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_products_classification ON products (product_classification, tenant_id);
    CREATE INDEX IF NOT EXISTS idx_categories_catalog_group ON categories (catalog_group) WHERE catalog_group IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_sub_categories_catalog_group ON sub_categories (catalog_group) WHERE catalog_group IS NOT NULL
    "#
}

/// Backfill catalog_group for unowned products (v32).
/// v31 added the catalog_group column but did not populate it — that was done
/// via a separate Turso migration script that never ran on local SQLite.
/// All pre-existing unowned products (tenant_id IS NULL) are pharma products
/// quarantined by v29; they default to 'pharma' unless product_classification
/// says otherwise.  Unowned categories and sub_categories share the same rule.
fn schema_sql_v32() -> &'static str {
    r#"
    UPDATE products
       SET catalog_group = COALESCE(product_classification, 'pharma')
     WHERE tenant_id IS NULL
       AND deleted_at IS NULL
       AND catalog_group IS NULL;

    UPDATE categories
       SET catalog_group = 'pharma'
     WHERE tenant_id IS NULL
       AND deleted_at IS NULL
       AND catalog_group IS NULL;

    UPDATE sub_categories
       SET catalog_group = 'pharma'
     WHERE tenant_id IS NULL
       AND deleted_at IS NULL
       AND catalog_group IS NULL
    "#
}

/// Clinic Management module (v34): patients, doctors, appointments,
/// consultations, prescriptions, pharmacy notifications and link config.
/// All clinic tables are tenant-scoped; pharmacy notifications are owned
/// by the pharmacy tenant so pharmacy staff can query their own inbox.
fn schema_sql_v34() -> &'static str {
    r#"
    -- ── Clinic: patients ──────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS clinic_patients (
        id          TEXT PRIMARY KEY,
        tenant_id   TEXT NOT NULL,
        mrn         TEXT,
        name        TEXT NOT NULL,
        dob         TEXT,
        gender      TEXT,
        phone       TEXT,
        address     TEXT,
        blood_group TEXT,
        allergies   TEXT,
        emergency_contact TEXT,
        notes       TEXT,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL,
        deleted_at  TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_cp_tenant ON clinic_patients (tenant_id, name);
    CREATE INDEX IF NOT EXISTS idx_cp_mrn   ON clinic_patients (tenant_id, mrn);

    -- ── Clinic: doctors ───────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS clinic_doctors (
        id                TEXT PRIMARY KEY,
        tenant_id         TEXT NOT NULL,
        name              TEXT NOT NULL,
        specialization    TEXT,
        qualification     TEXT,
        phone             TEXT,
        email             TEXT,
        consultation_fee  REAL DEFAULT 0,
        follow_up_fee     REAL DEFAULT 0,
        follow_up_days    INTEGER DEFAULT 30,
        slot_minutes      INTEGER DEFAULT 15,
        available_days    TEXT,
        notes             TEXT,
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL,
        deleted_at        TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_cd_tenant ON clinic_doctors (tenant_id, name);

    -- ── Clinic: appointments ──────────────────────────────────────────
    -- status: scheduled | confirmed | checked_in | waiting | in_consultation
    --         | completed | cancelled | no_show
    CREATE TABLE IF NOT EXISTS clinic_appointments (
        id          TEXT PRIMARY KEY,
        tenant_id   TEXT NOT NULL,
        patient_id  TEXT NOT NULL,
        doctor_id   TEXT NOT NULL,
        date        TEXT NOT NULL,
        time        TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'scheduled',
        type        TEXT NOT NULL DEFAULT 'routine',
        reason      TEXT,
        notes       TEXT,
        token_no    INTEGER,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL,
        deleted_at  TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ca_tenant_date ON clinic_appointments (tenant_id, date, status);
    CREATE INDEX IF NOT EXISTS idx_ca_doctor_date ON clinic_appointments (doctor_id, date);
    CREATE INDEX IF NOT EXISTS idx_ca_patient     ON clinic_appointments (patient_id);

    -- ── Clinic: consultations ─────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS clinic_consultations (
        id             TEXT PRIMARY KEY,
        tenant_id      TEXT NOT NULL,
        appointment_id TEXT NOT NULL,
        patient_id     TEXT NOT NULL,
        doctor_id      TEXT NOT NULL,
        date           TEXT NOT NULL,
        complaint      TEXT,
        history        TEXT,
        vitals         TEXT,
        findings       TEXT,
        diagnosis      TEXT,
        advice         TEXT,
        followup_date  TEXT,
        followup_notes TEXT,
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL,
        deleted_at     TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_cc_appointment ON clinic_consultations (appointment_id);
    CREATE INDEX IF NOT EXISTS idx_cc_patient ON clinic_consultations (patient_id);

    -- ── Clinic: prescriptions ─────────────────────────────────────────
    -- status: draft | finalized | sent | acknowledged | partially_dispensed
    --         | dispensed | cancelled
    CREATE TABLE IF NOT EXISTS clinic_prescriptions (
        id                TEXT PRIMARY KEY,
        tenant_id         TEXT NOT NULL,
        consultation_id   TEXT,
        patient_id        TEXT NOT NULL,
        doctor_id         TEXT NOT NULL,
        date              TEXT NOT NULL,
        status            TEXT NOT NULL DEFAULT 'draft',
        pharmacy_tenant_id TEXT,
        sent_at           TEXT,
        acknowledged_at   TEXT,
        dispensed_at      TEXT,
        notes             TEXT,
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL,
        deleted_at        TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_crx_tenant    ON clinic_prescriptions (tenant_id, date);
    CREATE INDEX IF NOT EXISTS idx_crx_patient   ON clinic_prescriptions (patient_id);
    CREATE INDEX IF NOT EXISTS idx_crx_pharmacy  ON clinic_prescriptions (pharmacy_tenant_id, status);

    -- ── Clinic: prescription items ────────────────────────────────────
    CREATE TABLE IF NOT EXISTS clinic_rx_items (
        id              TEXT PRIMARY KEY,
        prescription_id TEXT NOT NULL,
        product_id      TEXT,
        product_name    TEXT NOT NULL,
        strength        TEXT,
        dosage_form     TEXT,
        dose            TEXT,
        route           TEXT,
        frequency       TEXT,
        duration        TEXT,
        qty             REAL NOT NULL DEFAULT 1,
        instructions    TEXT,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL,
        deleted_at      TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_crxi_rx ON clinic_rx_items (prescription_id);

    -- ── Pharmacy: rx notifications (owned by pharmacy tenant) ─────────
    -- One row per prescription sent to a pharmacy. Idempotent on prescription_id.
    CREATE TABLE IF NOT EXISTS pharmacy_rx_notifications (
        id                TEXT PRIMARY KEY,
        pharmacy_tenant_id TEXT NOT NULL,
        prescription_id   TEXT NOT NULL,
        clinic_tenant_id  TEXT NOT NULL,
        clinic_name       TEXT NOT NULL,
        patient_name      TEXT NOT NULL,
        patient_id        TEXT NOT NULL,
        doctor_name       TEXT NOT NULL,
        rx_date           TEXT NOT NULL,
        item_count        INTEGER NOT NULL DEFAULT 0,
        status            TEXT NOT NULL DEFAULT 'pending',
        invoice_id        TEXT,
        read_at           TEXT,
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_pharm_rx_notif ON pharmacy_rx_notifications (pharmacy_tenant_id, prescription_id);
    CREATE INDEX IF NOT EXISTS idx_pharm_rx_status ON pharmacy_rx_notifications (pharmacy_tenant_id, status);

    -- ── Clinic ↔ Pharmacy link config ─────────────────────────────────
    CREATE TABLE IF NOT EXISTS clinic_pharmacy_link (
        id                TEXT PRIMARY KEY,
        clinic_tenant_id  TEXT NOT NULL,
        pharmacy_tenant_id TEXT NOT NULL,
        is_active         INTEGER NOT NULL DEFAULT 1,
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_clinic_pharmacy ON clinic_pharmacy_link (clinic_tenant_id)
    "#
}

/// Admission from the doctor's desk and planned surgeries (additive):
/// - hospital_episodes.from_episode_id: the OPD visit an admission came from.
/// - hospital_surgery_bookings: a surgery planned for an admission, with its type
///   (an "ot" service of the Surgery tab), fee, surgeon, planned date and status.
/// v44: lab results with several parameters (CBC panel) as JSON, a random
/// token per lab request for the online report behind the QR code, and the
/// modality of a radiology study in Performing Images.
fn schema_sql_v44() -> &'static str {
    r#"
    ALTER TABLE hospital_lab_orders ADD COLUMN components TEXT;
    ALTER TABLE hospital_lab_requests ADD COLUMN public_token TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_hosp_lab_req_public_token ON hospital_lab_requests (public_token) WHERE public_token IS NOT NULL;
    ALTER TABLE hospital_services ADD COLUMN modality TEXT
    "#
}

/// Surgery invoices: the charge breakdown of a surgery type and of a booked
/// surgery (operation fee, OT, paramedics, anaesthesia, OT medicine, room,
/// indoor medicine), the booking's invoice, and the admission an invoice bills.
/// The admission made from a visit (hospital_episodes.from_episode_id, v43) is
/// looked up by that visit. Also the v1 indexes the shared Turso database never
/// received (its first schema was created by migrate-turso.cjs, not v1); on a
/// desktop database they already exist and these are no-ops.
/// Admission confirmation: an admission made from a visit (consultant, or a
/// referral from Emergency) waits for the Head Nurse of its department (or the
/// Nursing Superintendent). Empty on older and direct admissions.
/// PHC MSDS medical record foundation. Forms (consents, care plans, notes,
/// discharge, transfer ...) are versioned definitions in src/config/forms; a
/// record holds one filled form for a patient (and visit / admission) or a
/// department register entry. Finalized records change only through
/// revisions (append-only, with reason). Checklist entries record a person
/// affirming (self_confirmation) or observing (observation) a safety step;
/// nothing is ever recorded as done without someone choosing it.
/// Inpatient medication orders and the medication administration record
/// (MSDS MOM-1, MOM-3). Orders reuse hospital_rx_items (order_type =
/// 'inpatient'), are never replaced, and carry who ordered them and when,
/// stop details, high-risk verification and verbal-order countersignature.
/// Each administration is one append-only row with its identity and
/// medicine / dose / route / time checks; errors are voided with a reason.
/// Theatre and anaesthesia records (MSDS COP-4, COP-5): forms and checklist
/// answers can belong to one surgery of an admission (subject_id = the
/// surgery booking), and vital signs carry the phase (ward, during
/// anaesthesia, recovery) with heart rhythm and airway for anaesthesia
/// monitoring. All columns are nullable; existing rows are ward readings.
/// Server audit log: every write the web version sends through the server
/// (/api/db), with who sent it and the statement (never the values, which can
/// hold patient data). Written by the server only; unused on the desktop.
/// Infection prevention and control (MSDS IPC-1, IPC-2). Hand-hygiene
/// observation audits by an IPC auditor (sessions of observed opportunities),
/// kept apart from clinicians' own confirmations. Sterilization: autoclaves,
/// cycles with physical / chemical / biological results, release by a
/// verifier other than the operator, recall; the instrument sets of a load and
/// the surgeries they were actually used in.
/// Hospital blood bank (MSDS COP-2, CQI-2 Ind. 104; Punjab Blood Transfusion
/// Safety Act 2016): donors and donations, blood units with screening and
/// status through the chain (quarantine, available, reserved, issued,
/// transfused, returned, discarded), requests, compatibility tests, issues
/// and the bedside transfusion, and transfusion reactions with the report to
/// the Authority.
/// Admission advice: the consultant advises admission (reason, ward / room,
/// expected days, urgency); printed on the consultation and shown to reception.
fn schema_sql_v65() -> &'static str {
    r#"
    ALTER TABLE clinic_consultations ADD COLUMN admit_advised INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE clinic_consultations ADD COLUMN admit_reason TEXT;
    ALTER TABLE clinic_consultations ADD COLUMN admit_ward TEXT;
    ALTER TABLE clinic_consultations ADD COLUMN admit_days INTEGER;
    ALTER TABLE clinic_consultations ADD COLUMN admit_urgency TEXT;
    ALTER TABLE clinic_consultations ADD COLUMN admit_advised_at TEXT;
    "#
}

/// Four more business types (additive only; nothing existing changes):
/// - Mobile shop: IMEI-tracked handsets, each unit bought and sold by IMEI.
/// - Cloth store: type / colour / size on products, a saved measurements book
///   (custom sizes) found by name or mobile, and the measurement on a bill.
/// - Diagnostic lab: visits at reception (on the clinic patient / service /
///   order tables), sample collection, results, and the pathologist's
///   verification before a report is released.
/// - Marquee / banquet hall: halls, dishes and menu packages, event bookings
///   with dishes and extras, payments.
fn schema_sql_v67() -> &'static str {
    r#"
    ALTER TABLE products ADD COLUMN track_imei INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE products ADD COLUMN attr_type TEXT;
    ALTER TABLE products ADD COLUMN attr_color TEXT;
    ALTER TABLE products ADD COLUMN attr_size TEXT;
    CREATE TABLE IF NOT EXISTS mobile_imei_units (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, product_id TEXT NOT NULL, imei TEXT NOT NULL, imei2 TEXT,
        status TEXT NOT NULL DEFAULT 'in_stock', purchase_id TEXT, purchase_price REAL NOT NULL DEFAULT 0,
        invoice_id TEXT, sold_at TEXT, customer_name TEXT, customer_mobile TEXT, customer_cnic TEXT, notes TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_mobile_imei ON mobile_imei_units (tenant_id, imei);
    CREATE INDEX IF NOT EXISTS ix_mobile_imei_product ON mobile_imei_units (tenant_id, product_id, status);
    CREATE INDEX IF NOT EXISTS ix_mobile_imei_invoice ON mobile_imei_units (tenant_id, invoice_id);
    CREATE TABLE IF NOT EXISTS cloth_measurements (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, customer_name TEXT NOT NULL, mobile TEXT, garment TEXT NOT NULL,
        measurements TEXT NOT NULL DEFAULT '{}', notes TEXT, last_used_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_cloth_measurements_mobile ON cloth_measurements (tenant_id, mobile);
    CREATE INDEX IF NOT EXISTS ix_cloth_measurements_name ON cloth_measurements (tenant_id, customer_name);
    ALTER TABLE invoices ADD COLUMN measurement_id TEXT;
    CREATE TABLE IF NOT EXISTS lab_visits (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, visit_no TEXT NOT NULL, patient_id TEXT NOT NULL, referred_by TEXT,
        priority TEXT NOT NULL DEFAULT 'routine', status TEXT NOT NULL DEFAULT 'registered', notes TEXT, created_by TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_lab_visits ON lab_visits (tenant_id, created_at);
    ALTER TABLE clinic_orders ADD COLUMN lab_visit_id TEXT;
    ALTER TABLE clinic_orders ADD COLUMN collected_by TEXT;
    ALTER TABLE clinic_orders ADD COLUMN collected_at TEXT;
    ALTER TABLE clinic_orders ADD COLUMN verified_by TEXT;
    ALTER TABLE clinic_orders ADD COLUMN verified_at TEXT;
    ALTER TABLE clinic_orders ADD COLUMN pathologist_note TEXT;
    CREATE INDEX IF NOT EXISTS ix_clinic_orders_lab_visit ON clinic_orders (tenant_id, lab_visit_id);
    CREATE TABLE IF NOT EXISTS banquet_halls (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, capacity INTEGER, rent REAL NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1, notes TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE TABLE IF NOT EXISTS banquet_dishes (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, price_per_head REAL NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1, notes TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE TABLE IF NOT EXISTS banquet_packages (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, price_per_head REAL NOT NULL DEFAULT 0,
        dish_ids TEXT NOT NULL DEFAULT '[]', is_active INTEGER NOT NULL DEFAULT 1, notes TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE TABLE IF NOT EXISTS banquet_bookings (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, booking_no TEXT NOT NULL, customer_name TEXT NOT NULL, mobile TEXT NOT NULL,
        cnic TEXT, address TEXT, event_type TEXT NOT NULL, event_date TEXT NOT NULL, slot TEXT NOT NULL, start_time TEXT, end_time TEXT,
        hall_id TEXT, guests INTEGER NOT NULL DEFAULT 0, package_id TEXT, per_head_rate REAL NOT NULL DEFAULT 0,
        hall_rent REAL NOT NULL DEFAULT 0, extras_amount REAL NOT NULL DEFAULT 0, discount REAL NOT NULL DEFAULT 0,
        total REAL NOT NULL DEFAULT 0, paid REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'confirmed', notes TEXT,
        invoice_id TEXT, created_by TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_banquet_bookings_date ON banquet_bookings (tenant_id, event_date, slot);
    CREATE TABLE IF NOT EXISTS banquet_booking_items (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, booking_id TEXT NOT NULL, kind TEXT NOT NULL, dish_id TEXT, name TEXT NOT NULL,
        qty REAL NOT NULL DEFAULT 1, rate REAL NOT NULL DEFAULT 0, amount REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_banquet_booking_items ON banquet_booking_items (tenant_id, booking_id);
    CREATE TABLE IF NOT EXISTS banquet_payments (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, booking_id TEXT NOT NULL, date TEXT NOT NULL, amount REAL NOT NULL,
        method TEXT NOT NULL DEFAULT 'cash', note TEXT, received_by TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_banquet_payments ON banquet_payments (tenant_id, booking_id)
    "#
}

/// v68 — contractor products: the article name sent to FBR when it differs
/// from the name printed on the invoice.
fn schema_sql_v68() -> &'static str {
    r#"
    ALTER TABLE products ADD COLUMN fbr_article_name TEXT;
    "#
}

/// v69 — contractor Medicine / General invoices: the Super Admin allows
/// Medicine invoices per tenant; a Medicine invoice line carries a batch
/// written by hand (printed only, not tied to stock batches).
fn schema_sql_v69() -> &'static str {
    r#"
    ALTER TABLE tenants ADD COLUMN medicine_invoice_allowed INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE invoice_items ADD COLUMN line_batch TEXT;
    "#
}

/// Plans: a yearly option with its discount (20% by default) and the
/// description's text style on the pricing page; FBR Digital Invoicing
/// integration as an add-on (price on quote until set). Additions only.
fn schema_sql_v78() -> &'static str {
    r#"
    ALTER TABLE subscription_plans ADD COLUMN annual_enabled INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE subscription_plans ADD COLUMN annual_discount_pct REAL NOT NULL DEFAULT 20;
    ALTER TABLE subscription_plans ADD COLUMN description_style TEXT;
    INSERT OR IGNORE INTO plan_addons (id, name, description, feature, price, billing, business_types, is_public, sort_order, created_at, updated_at) VALUES ('addon-fbr-integration', 'FBR Digital Invoicing integration', 'Send your sale invoices to FBR Digital Invoicing from the POS: registration check, sandbox testing and go-live.', 'fbr_setup', 0, 'one_time', NULL, 1, 10, '2026-11-07T00:00:00.000Z', '2026-11-07T00:00:00.000Z');
    "#
}

/// Multi-branch (Enterprise): branches, users per branch, capacity requests,
/// audit, stock transfers; branch_id on branch-owned records (existing rows go
/// to each business's main branch); document numbers per branch.
fn schema_sql_v79() -> &'static str {
    r#"
    -- Multi-branch (Enterprise). One business = one tenant; its branches are rows here.
    -- The main branch of every business has the id 'main-' || tenant id, so existing
    -- records are assigned to it below and new businesses get it on first use.
    CREATE TABLE IF NOT EXISTS branches (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id),
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        is_main INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        address TEXT,
        phone TEXT,
        email TEXT,
        manager_user_id TEXT,
        hours TEXT,
        settings TEXT,
        online_fulfillment INTEGER NOT NULL DEFAULT 0,
        capacity_released INTEGER NOT NULL DEFAULT 0,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_branches_code ON branches (tenant_id, code);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_branches_main ON branches (tenant_id) WHERE is_main = 1;
    CREATE TABLE IF NOT EXISTS branch_users (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        branch_id TEXT NOT NULL REFERENCES branches(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        is_manager INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_branch_users ON branch_users (branch_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_branch_users_user ON branch_users (user_id);
    CREATE TABLE IF NOT EXISTS branch_capacity_requests (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        requested_by TEXT,
        extra INTEGER NOT NULL,
        current_limit INTEGER,
        reason TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        approved_limit INTEGER,
        decided_by TEXT,
        decided_at TEXT,
        decision_note TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_branch_capreq_tenant ON branch_capacity_requests (tenant_id, status);
    CREATE TABLE IF NOT EXISTS branch_audit (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        branch_id TEXT,
        actor_user_id TEXT,
        actor_role TEXT,
        action TEXT NOT NULL,
        detail TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_branch_audit_tenant ON branch_audit (tenant_id, created_at);
    CREATE TABLE IF NOT EXISTS branch_transfers (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        transfer_no INTEGER NOT NULL,
        from_branch_id TEXT NOT NULL REFERENCES branches(id),
        to_branch_id TEXT NOT NULL REFERENCES branches(id),
        status TEXT NOT NULL DEFAULT 'in_transit',
        note TEXT,
        idempotency_key TEXT,
        created_by TEXT,
        dispatched_at TEXT NOT NULL,
        received_by TEXT,
        received_at TEXT,
        receipt_note TEXT,
        cancelled_by TEXT,
        cancelled_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_branch_transfers_no ON branch_transfers (tenant_id, transfer_no);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_branch_transfers_idem ON branch_transfers (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE TABLE IF NOT EXISTS branch_transfer_items (
        id TEXT PRIMARY KEY,
        transfer_id TEXT NOT NULL REFERENCES branch_transfers(id),
        tenant_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        source_batch_id TEXT NOT NULL,
        batch_no TEXT,
        expiry_date TEXT,
        purchase_price REAL,
        qty REAL NOT NULL,
        received_qty REAL,
        dest_batch_id TEXT,
        note TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_branch_transfer_items ON branch_transfer_items (transfer_id);
    -- Branch allowance: plan default (Enterprise 5, others 1), Super Admin override or unlimited.
    ALTER TABLE subscription_plans ADD COLUMN branch_limit INTEGER;
    ALTER TABLE tenants ADD COLUMN branch_limit INTEGER;
    ALTER TABLE tenants ADD COLUMN branch_unlimited INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE tenants ADD COLUMN multi_branch_disabled INTEGER NOT NULL DEFAULT 0;
    UPDATE subscription_plans SET branch_limit = 5 WHERE branch_limit IS NULL AND UPPER(name) LIKE '%ENTERPRISE%';
    INSERT OR IGNORE INTO branches (id, tenant_id, code, name, is_main, status, address, phone, email, online_fulfillment, created_at, updated_at)
        SELECT 'main-' || id, id, 'MAIN', 'Main Branch', 1, 'active', address, phone, email, 1, '2026-11-07T12:00:00.000Z', '2026-11-07T12:00:00.000Z' FROM tenants;
    -- Branch-owned records: every existing row goes to its business's main branch.
    ALTER TABLE product_batches ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_product_batches_branch ON product_batches (tenant_id, branch_id);
    UPDATE product_batches SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE product_batch_expiry_changes ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_product_batch_expiry_changes_branch ON product_batch_expiry_changes (tenant_id, branch_id);
    UPDATE product_batch_expiry_changes SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE invoices ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_invoices_branch ON invoices (tenant_id, branch_id);
    UPDATE invoices SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE invoice_items ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_invoice_items_branch ON invoice_items (tenant_id, branch_id);
    UPDATE invoice_items SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE orders ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_orders_branch ON orders (tenant_id, branch_id);
    UPDATE orders SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE order_items ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_order_items_branch ON order_items (tenant_id, branch_id);
    UPDATE order_items SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE purchases ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_purchases_branch ON purchases (tenant_id, branch_id);
    UPDATE purchases SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE purchase_items ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_purchase_items_branch ON purchase_items (tenant_id, branch_id);
    UPDATE purchase_items SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE purchase_drafts ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_purchase_drafts_branch ON purchase_drafts (tenant_id, branch_id);
    UPDATE purchase_drafts SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE expenses ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_expenses_branch ON expenses (tenant_id, branch_id);
    UPDATE expenses SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE revenues ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_revenues_branch ON revenues (tenant_id, branch_id);
    UPDATE revenues SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE cash_register_entries ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_cash_register_entries_branch ON cash_register_entries (tenant_id, branch_id);
    UPDATE cash_register_entries SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE bank_ledger_entries ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_bank_ledger_entries_branch ON bank_ledger_entries (tenant_id, branch_id);
    UPDATE bank_ledger_entries SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE ledger_adjustments ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_ledger_adjustments_branch ON ledger_adjustments (tenant_id, branch_id);
    UPDATE ledger_adjustments SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE audits ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_audits_branch ON audits (tenant_id, branch_id);
    UPDATE audits SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE audit_items ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_audit_items_branch ON audit_items (tenant_id, branch_id);
    UPDATE audit_items SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE financial_closings ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_financial_closings_branch ON financial_closings (tenant_id, branch_id);
    UPDATE financial_closings SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE mobile_imei_units ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_mobile_imei_units_branch ON mobile_imei_units (tenant_id, branch_id);
    UPDATE mobile_imei_units SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE rest_tables ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_rest_tables_branch ON rest_tables (tenant_id, branch_id);
    UPDATE rest_tables SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE rest_orders ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_rest_orders_branch ON rest_orders (tenant_id, branch_id);
    UPDATE rest_orders SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE rest_order_items ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_rest_order_items_branch ON rest_order_items (tenant_id, branch_id);
    UPDATE rest_order_items SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE rest_kots ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_rest_kots_branch ON rest_kots (tenant_id, branch_id);
    UPDATE rest_kots SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE rest_pra_submissions ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_rest_pra_submissions_branch ON rest_pra_submissions (tenant_id, branch_id);
    UPDATE rest_pra_submissions SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE es_docs ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_es_docs_branch ON es_docs (tenant_id, branch_id);
    UPDATE es_docs SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE es_doc_items ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_es_doc_items_branch ON es_doc_items (tenant_id, branch_id);
    UPDATE es_doc_items SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE es_payments ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_es_payments_branch ON es_payments (tenant_id, branch_id);
    UPDATE es_payments SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE es_warranty_claims ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_es_warranty_claims_branch ON es_warranty_claims (tenant_id, branch_id);
    UPDATE es_warranty_claims SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE clinic_appointments ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_clinic_appointments_branch ON clinic_appointments (tenant_id, branch_id);
    UPDATE clinic_appointments SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE clinic_consultations ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_clinic_consultations_branch ON clinic_consultations (tenant_id, branch_id);
    UPDATE clinic_consultations SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE clinic_prescriptions ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_clinic_prescriptions_branch ON clinic_prescriptions (tenant_id, branch_id);
    UPDATE clinic_prescriptions SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE clinic_orders ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_clinic_orders_branch ON clinic_orders (tenant_id, branch_id);
    UPDATE clinic_orders SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE lab_visits ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_lab_visits_branch ON lab_visits (tenant_id, branch_id);
    UPDATE lab_visits SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE hospital_lab_requests ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_hospital_lab_requests_branch ON hospital_lab_requests (tenant_id, branch_id);
    UPDATE hospital_lab_requests SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE banquet_halls ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_banquet_halls_branch ON banquet_halls (tenant_id, branch_id);
    UPDATE banquet_halls SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE banquet_bookings ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_banquet_bookings_branch ON banquet_bookings (tenant_id, branch_id);
    UPDATE banquet_bookings SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE banquet_booking_items ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_banquet_booking_items_branch ON banquet_booking_items (tenant_id, branch_id);
    UPDATE banquet_booking_items SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE banquet_payments ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_banquet_payments_branch ON banquet_payments (tenant_id, branch_id);
    UPDATE banquet_payments SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE hospital_episodes ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_hospital_episodes_branch ON hospital_episodes (tenant_id, branch_id);
    UPDATE hospital_episodes SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE hospital_charges ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_hospital_charges_branch ON hospital_charges (tenant_id, branch_id);
    UPDATE hospital_charges SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE hospital_payments ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_hospital_payments_branch ON hospital_payments (tenant_id, branch_id);
    UPDATE hospital_payments SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE hospital_lab_orders ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_hospital_lab_orders_branch ON hospital_lab_orders (tenant_id, branch_id);
    UPDATE hospital_lab_orders SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE hospital_imaging_orders ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_hospital_imaging_orders_branch ON hospital_imaging_orders (tenant_id, branch_id);
    UPDATE hospital_imaging_orders SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE hospital_cash_closings ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_hospital_cash_closings_branch ON hospital_cash_closings (tenant_id, branch_id);
    UPDATE hospital_cash_closings SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE hospital_vitals ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_hospital_vitals_branch ON hospital_vitals (tenant_id, branch_id);
    UPDATE hospital_vitals SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE hospital_mar_entries ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_hospital_mar_entries_branch ON hospital_mar_entries (tenant_id, branch_id);
    UPDATE hospital_mar_entries SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE hospital_surgery_bookings ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_hospital_surgery_bookings_branch ON hospital_surgery_bookings (tenant_id, branch_id);
    UPDATE hospital_surgery_bookings SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE hospital_er_triage ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_hospital_er_triage_branch ON hospital_er_triage (tenant_id, branch_id);
    UPDATE hospital_er_triage SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE dist_docs ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_dist_docs_branch ON dist_docs (tenant_id, branch_id);
    UPDATE dist_docs SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE dist_doc_items ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_dist_doc_items_branch ON dist_doc_items (tenant_id, branch_id);
    UPDATE dist_doc_items SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE dist_payments ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_dist_payments_branch ON dist_payments (tenant_id, branch_id);
    UPDATE dist_payments SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE dist_bookings ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_dist_bookings_branch ON dist_bookings (tenant_id, branch_id);
    UPDATE dist_bookings SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE dist_booking_items ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_dist_booking_items_branch ON dist_booking_items (tenant_id, branch_id);
    UPDATE dist_booking_items SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    ALTER TABLE web_orders ADD COLUMN branch_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_web_orders_branch ON web_orders (tenant_id, branch_id);
    UPDATE web_orders SET branch_id = 'main-' || tenant_id WHERE branch_id IS NULL AND tenant_id IS NOT NULL;
    -- Document numbers run per branch.
    DROP INDEX IF EXISTS ux_rest_orders_no;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_rest_orders_branch_no ON rest_orders (tenant_id, COALESCE(branch_id, 'main-' || tenant_id), order_no);
    DROP INDEX IF EXISTS ux_rest_orders_invoice;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_rest_orders_branch_invoice ON rest_orders (tenant_id, COALESCE(branch_id, 'main-' || tenant_id), invoice_no) WHERE invoice_no IS NOT NULL;
    DROP INDEX IF EXISTS ux_rest_pra_usin;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_rest_pra_branch_usin ON rest_pra_submissions (tenant_id, COALESCE(branch_id, 'main-' || tenant_id), usin, invoice_type);
    DROP INDEX IF EXISTS ux_es_docs_no;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_es_docs_branch_no ON es_docs (tenant_id, COALESCE(branch_id, 'main-' || tenant_id), doc_type, doc_no);
    DROP INDEX IF EXISTS ux_dist_bookings_no;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_bookings_branch_no ON dist_bookings (tenant_id, COALESCE(branch_id, 'main-' || tenant_id), booking_no);
    DROP INDEX IF EXISTS ux_dist_docs_no;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_docs_branch_no ON dist_docs (tenant_id, COALESCE(branch_id, 'main-' || tenant_id), doc_type, doc_no);
    DROP INDEX IF EXISTS ux_hosp_episode_no;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hosp_episode_branch_no ON hospital_episodes (tenant_id, COALESCE(branch_id, 'main-' || tenant_id), episode_no);
    DROP INDEX IF EXISTS ux_hosp_labreq_labno;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hosp_labreq_branch_labno ON hospital_lab_requests (tenant_id, COALESCE(branch_id, 'main-' || tenant_id), lab_no);
    DROP INDEX IF EXISTS ux_hosp_labreq_invoice;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hosp_labreq_branch_invoice ON hospital_lab_requests (tenant_id, COALESCE(branch_id, 'main-' || tenant_id), invoice_no);
    DROP INDEX IF EXISTS ux_cash_closing_no;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_cash_closing_branch_no ON hospital_cash_closings (tenant_id, COALESCE(branch_id, 'main-' || tenant_id), closing_no);
    "#
}

/// Online payments: merchant connections (platform and per business, secrets
/// encrypted), payment attempts, provider events, refunds, access requests, audit.
fn schema_sql_v80() -> &'static str {
    r#"
    -- Online payments (JazzCash, Easypaisa, cards through their hosted pages).
    -- Merchant connections: the platform's own (tenant_id NULL) and each business's.
    -- Secrets are stored encrypted (credentials_enc); masked hints only for display.
    CREATE TABLE IF NOT EXISTS payment_merchants (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        provider TEXT NOT NULL,
        environment TEXT NOT NULL DEFAULT 'sandbox',
        status TEXT NOT NULL DEFAULT 'setup',
        enabled INTEGER NOT NULL DEFAULT 0,
        methods TEXT,
        approved_domains TEXT,
        credentials_enc TEXT,
        credential_hints TEXT,
        last_test_at TEXT,
        last_test_ok INTEGER,
        last_test_note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_payment_merchants ON payment_merchants (COALESCE(tenant_id, '~platform'), provider, environment);
    -- One row per attempt to pay; an order may have several, only one can be paid.
    CREATE TABLE IF NOT EXISTS payment_attempts (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        branch_id TEXT,
        purpose TEXT NOT NULL,
        ref_id TEXT NOT NULL,
        merchant_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        method TEXT NOT NULL,
        environment TEXT NOT NULL,
        amount_minor INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'PKR',
        reference TEXT NOT NULL,
        idempotency_key TEXT,
        status TEXT NOT NULL DEFAULT 'created',
        provider_txn_ref TEXT,
        provider_status TEXT,
        settlement_status TEXT NOT NULL DEFAULT 'unsettled',
        return_url TEXT,
        paid_at TEXT,
        applied_at TEXT,
        review_note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_payment_attempts_ref ON payment_attempts (reference);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_payment_attempts_idem ON payment_attempts (purpose, ref_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_payment_attempts_ref ON payment_attempts (purpose, ref_id);
    CREATE INDEX IF NOT EXISTS idx_payment_attempts_tenant ON payment_attempts (tenant_id, created_at);
    -- What the provider said (redacted), each time.
    CREATE TABLE IF NOT EXISTS payment_events (
        id TEXT PRIMARY KEY,
        attempt_id TEXT,
        tenant_id TEXT,
        kind TEXT NOT NULL,
        provider_status TEXT,
        verified INTEGER NOT NULL DEFAULT 0,
        note TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_payment_events_attempt ON payment_events (attempt_id, created_at);
    CREATE TABLE IF NOT EXISTS payment_refunds (
        id TEXT PRIMARY KEY,
        attempt_id TEXT NOT NULL,
        tenant_id TEXT,
        amount_minor INTEGER NOT NULL,
        mode TEXT NOT NULL,
        status TEXT NOT NULL,
        reason TEXT,
        provider_ref TEXT,
        idempotency_key TEXT,
        requested_by TEXT,
        completed_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_payment_refunds_idem ON payment_refunds (attempt_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE TABLE IF NOT EXISTS payment_access_requests (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        methods TEXT NOT NULL,
        note TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        requested_by TEXT,
        decided_by TEXT,
        decision_note TEXT,
        created_at TEXT NOT NULL,
        decided_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_payment_requests_tenant ON payment_access_requests (tenant_id, status);
    CREATE TABLE IF NOT EXISTS payment_audit (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        actor_user_id TEXT,
        actor_role TEXT,
        action TEXT NOT NULL,
        detail TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_payment_audit_tenant ON payment_audit (tenant_id, created_at);
    "#
}

fn schema_sql_v93() -> &'static str {
    r#"
    -- Structured ultrasound reports (the values the doctor fills in, JSON) and
    -- the random key of a radiology report's online copy (its QR code).
    ALTER TABLE hospital_imaging_orders ADD COLUMN structured_report TEXT;
    ALTER TABLE hospital_imaging_orders ADD COLUMN public_token TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_hospital_imaging_public_token ON hospital_imaging_orders (public_token) WHERE public_token IS NOT NULL;
    "#
}

fn schema_sql_v112() -> &'static str {
    r#"
    -- Super Admin > Duplicate Products. Products whose names match by more
    -- than half (in the shared catalogue, or a business's own product against
    -- a shared one) are shown to the Super Admin, who merges them: every record
    -- of the merged product (stock, prices, invoices, purchases, ...) moves to
    -- the kept one and the merged product is removed. product_merges keeps each
    -- merge; product_duplicate_dismissals the pairs marked "not duplicates".
    -- Both are server-only.
    CREATE TABLE IF NOT EXISTS product_merges (
        id TEXT PRIMARY KEY, survivor_id TEXT NOT NULL, survivor_name TEXT NOT NULL, merged_id TEXT NOT NULL, merged_name TEXT NOT NULL,
        merged_tenant_id TEXT, moved TEXT, merged_by TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_product_merges_created ON product_merges (created_at);
    CREATE TABLE IF NOT EXISTS product_duplicate_dismissals (
        id TEXT PRIMARY KEY, a_id TEXT NOT NULL, b_id TEXT NOT NULL, dismissed_by TEXT, created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_product_duplicate_dismissals ON product_duplicate_dismissals (a_id, b_id)
    "#
}

fn schema_sql_v113() -> &'static str {
    r#"
    -- MAVIN Offline 0.3.8 keeps its databases and backups in a hidden folder
    -- on a drive other than C: when the computer has one. The device reports
    -- that folder so the Super Admin can find it (support, recovery).
    ALTER TABLE offline_devices ADD COLUMN data_path TEXT;
    "#
}

fn schema_sql_v123() -> &'static str {
    r#"
    ALTER TABLE invoices ADD COLUMN print_without_date INTEGER NOT NULL DEFAULT 0;
    "#
}

fn schema_sql_v122() -> &'static str {
    r#"
    -- server-only: invoice product warranties are issued through the authenticated API.
    CREATE TABLE IF NOT EXISTS invoice_warranties (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        invoice_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        serial_no TEXT NOT NULL COLLATE NOCASE,
        purchase_no TEXT NOT NULL,
        details TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (tenant_id, purchase_no),
        UNIQUE (tenant_id, invoice_id, product_id, serial_no)
    );
    "#
}

fn schema_sql_v121() -> &'static str {
    r#"
    ALTER TABLE invoices ADD COLUMN delivery_challan_date TEXT;
    "#
}

fn schema_sql_v120() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS dist_stay_state (
        session_id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        state TEXT,
        updated_at TEXT NOT NULL
    );
    "#
}

fn schema_sql_v119() -> &'static str {
    r#"
    -- server-only: the supplier directory of MAVIN.pk (Super Admin > Supplier Directory).
    -- Licensed distributors by district, and the districts a pharmacy was given. Never copied
    -- to a business's computer: a business gets its own supplier rows (suppliers.directory_id).
    CREATE TABLE IF NOT EXISTS supplier_directory (
        id TEXT PRIMARY KEY, district TEXT NOT NULL, town TEXT, name TEXT NOT NULL, name_key TEXT NOT NULL,
        licence_no TEXT, licence_key TEXT NOT NULL DEFAULT '', address TEXT, phone TEXT,
        source TEXT NOT NULL DEFAULT 'licence', source_tenant_id TEXT, approved INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_supplier_directory_key ON supplier_directory (district, name_key, licence_key);
    CREATE INDEX IF NOT EXISTS idx_supplier_directory_district ON supplier_directory (district, approved);
    CREATE INDEX IF NOT EXISTS idx_supplier_directory_review ON supplier_directory (approved, source);
    CREATE TABLE IF NOT EXISTS tenant_supplier_districts (
        tenant_id TEXT NOT NULL, district TEXT NOT NULL, assigned_at TEXT NOT NULL, assigned_by TEXT,
        PRIMARY KEY (tenant_id, district)
    );
    CREATE INDEX IF NOT EXISTS idx_tenant_supplier_districts_district ON tenant_supplier_districts (district);
    -- A supplier a business adds itself goes to the directory of its district, waiting for the Super Admin.
    CREATE TRIGGER IF NOT EXISTS trg_supplier_to_directory AFTER INSERT ON suppliers
    WHEN NEW.directory_id IS NULL AND NEW.tenant_id IS NOT NULL AND NEW.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM tenant_supplier_districts WHERE tenant_id = NEW.tenant_id)
    BEGIN
        INSERT OR IGNORE INTO supplier_directory (id, district, town, name, name_key, licence_no, licence_key, address, phone, source, source_tenant_id, approved, created_at, updated_at)
        SELECT lower(hex(randomblob(16))), (SELECT MIN(district) FROM tenant_supplier_districts WHERE tenant_id = NEW.tenant_id),
               NEW.town, trim(NEW.name),
               lower(trim(CASE WHEN lower(trim(NEW.name)) LIKE 'm/s %' THEN substr(trim(NEW.name), 5) ELSE NEW.name END)),
               NEW.licence_no, COALESCE(NEW.licence_no, ''), NEW.address, NEW.phone, 'tenant', NEW.tenant_id, 0, NEW.created_at, NEW.updated_at
        WHERE trim(NEW.name) <> '' AND NOT EXISTS (
            SELECT 1 FROM supplier_directory d WHERE d.district = (SELECT MIN(district) FROM tenant_supplier_districts WHERE tenant_id = NEW.tenant_id)
              AND d.name_key = lower(trim(CASE WHEN lower(trim(NEW.name)) LIKE 'm/s %' THEN substr(trim(NEW.name), 5) ELSE NEW.name END)) AND d.deleted_at IS NULL);
    END;
    "#
}

fn schema_sql_v118() -> &'static str {
    r#"
    -- Pre-installed suppliers: a pharmacy that was given a district gets that district's licensed
    -- distributors as its own supplier rows. directory_id says which directory entry a row came from.
    ALTER TABLE suppliers ADD COLUMN directory_id TEXT;
    ALTER TABLE suppliers ADD COLUMN town TEXT;
    ALTER TABLE suppliers ADD COLUMN licence_no TEXT;
    CREATE INDEX IF NOT EXISTS idx_suppliers_directory ON suppliers (tenant_id, directory_id);
    "#
}

fn schema_sql_v117() -> &'static str {
    r#"
    -- server-only: indexes that start with the business, so the shared database (billed per row
    -- read) finds a day's invoices, or a business's small lists, without reading other
    -- businesses' rows. The Windows app's local copy holds one business and needs none of this.
    -- Invoices were found through is_quotation (0 for nearly every invoice of every business)
    -- or date alone: both read all businesses' invoices first. They are replaced.
    CREATE INDEX IF NOT EXISTS idx_invoices_tenant_date ON invoices (tenant_id, date);
    CREATE INDEX IF NOT EXISTS idx_invoices_tenant_created ON invoices (tenant_id, created_at);
    DROP INDEX IF EXISTS idx_invoices_quotation;
    DROP INDEX IF EXISTS idx_invoices_date;
    CREATE INDEX IF NOT EXISTS idx_purchases_tenant_date ON purchases (tenant_id, date);
    CREATE INDEX IF NOT EXISTS idx_expenses_tenant_date ON expenses (tenant_id, date);
    CREATE INDEX IF NOT EXISTS idx_revenues_tenant_date ON revenues (tenant_id, date);
    CREATE INDEX IF NOT EXISTS idx_cash_register_entries_tenant_date ON cash_register_entries (tenant_id, date);
    CREATE INDEX IF NOT EXISTS idx_ledger_adjustments_tenant_date ON ledger_adjustments (tenant_id, date);
    CREATE INDEX IF NOT EXISTS idx_attendance_tenant_date ON attendance (tenant_id, date);
    CREATE INDEX IF NOT EXISTS idx_delete_history_tenant_date ON delete_history (tenant_id, date);
    CREATE INDEX IF NOT EXISTS idx_backups_tenant_date ON backups (tenant_id, date);
    -- Lists of one business that had no index on the business at all.
    CREATE INDEX IF NOT EXISTS idx_salesmen_tenant ON salesmen (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_banks_tenant ON banks (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_expense_categories_tenant ON expense_categories (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_revenue_categories_tenant ON revenue_categories (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_tenant ON tasks (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_product_suppliers_tenant ON product_suppliers (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_banquet_dishes_tenant ON banquet_dishes (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_banquet_packages_tenant ON banquet_packages (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_hospital_indent_books_tenant ON hospital_indent_books (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_staff_tenant ON staff (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_branch_users_tenant ON branch_users (tenant_id);
    "#
}

fn schema_sql_v116() -> &'static str {
    r#"
    -- server-only: MAVIN.pk's own billing of its tenants (Super Admin >
    -- Billing). Never copied to a business's computer and never reached
    -- through /api/db (src/server/platformBilling.ts).
    CREATE TABLE IF NOT EXISTS platform_settings (
        key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    -- The tenant's details are kept as they were when the invoice was made.
    CREATE TABLE IF NOT EXISTS platform_invoices (
        id TEXT PRIMARY KEY, invoice_no INTEGER NOT NULL, number TEXT NOT NULL, tenant_id TEXT NOT NULL,
        tenant_name TEXT NOT NULL, tenant_owner TEXT, tenant_phone TEXT, tenant_email TEXT, tenant_address TEXT,
        issue_date TEXT NOT NULL, due_date TEXT NOT NULL, plan_id TEXT, plan_name TEXT, renew_days INTEGER NOT NULL DEFAULT 0,
        lines TEXT NOT NULL, subtotal REAL NOT NULL, discount REAL NOT NULL DEFAULT 0, tax_pct REAL NOT NULL DEFAULT 0,
        tax REAL NOT NULL DEFAULT 0, total REAL NOT NULL, paid REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
        notes TEXT, renewed_from TEXT, renewed_to TEXT, paid_at TEXT, cancelled_at TEXT, cancel_reason TEXT,
        created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_platform_invoices_no ON platform_invoices (invoice_no);
    CREATE INDEX IF NOT EXISTS idx_platform_invoices_tenant ON platform_invoices (tenant_id, status);
    CREATE INDEX IF NOT EXISTS idx_platform_invoices_status ON platform_invoices (status, due_date);
    CREATE TABLE IF NOT EXISTS platform_payments (
        id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, tenant_id TEXT NOT NULL, amount REAL NOT NULL, method TEXT NOT NULL,
        reference TEXT, paid_on TEXT NOT NULL, note TEXT, created_by TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_platform_payments_invoice ON platform_payments (invoice_id);
    CREATE INDEX IF NOT EXISTS idx_platform_payments_day ON platform_payments (paid_on);
    -- A WhatsApp message the Super Admin opened for a tenant.
    CREATE TABLE IF NOT EXISTS platform_reminders (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, invoice_id TEXT, kind TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_platform_reminders_tenant ON platform_reminders (tenant_id, created_at);
    "#
}

fn schema_sql_v115() -> &'static str {
    r#"
    -- server-only: indexes for MAVIN.pk's shared database (billed per row read).
    -- The Windows app's local copy makes the ones it needs itself
    -- (desktop/src/core/mirror.ts), so its structure is not rebuilt for these.
    -- One product's stock, price and purchases, without reading all the business's.
    CREATE INDEX IF NOT EXISTS idx_product_batches_tenant_product ON product_batches (tenant_id, product_id);
    CREATE INDEX IF NOT EXISTS idx_price_list_tenant_product ON price_list (tenant_id, product_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_purchase_items_tenant_product ON purchase_items (tenant_id, product_id);
    -- Names and generic names that start with what is typed.
    CREATE INDEX IF NOT EXISTS idx_products_name_nocase ON products (name COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS idx_products_generic_nocase ON products (description COLLATE NOCASE);
    "#
}

fn schema_sql_v114() -> &'static str {
    r#"
    -- Shared catalogue prices (pharmacy and general store). A shared product's
    -- usual retail price and MRP (per base unit) prefill a business's first
    -- purchase of it. A price increase a business confirms in a purchase is
    -- proposed to the others for a week: once enough of them confirm it, it
    -- becomes the usual price. A business's own price is only changed by that
    -- business. Server-only (src/server/catalogPrices.ts).
    CREATE TABLE IF NOT EXISTS catalog_prices (
        product_id TEXT PRIMARY KEY, sale_price REAL NOT NULL, mrp REAL NOT NULL DEFAULT 0, source_tenant_id TEXT, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS catalog_price_proposals (
        id TEXT PRIMARY KEY, product_id TEXT NOT NULL, catalog_group TEXT NOT NULL, proposed_by TEXT NOT NULL,
        old_price REAL NOT NULL DEFAULT 0, new_price REAL NOT NULL, status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL, expires_at TEXT NOT NULL, accepted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_catalog_price_proposals_open ON catalog_price_proposals (expires_at, status);
    CREATE INDEX IF NOT EXISTS idx_catalog_price_proposals_product ON catalog_price_proposals (product_id);
    CREATE TABLE IF NOT EXISTS catalog_price_responses (
        id TEXT PRIMARY KEY, proposal_id TEXT NOT NULL, tenant_id TEXT NOT NULL, answer TEXT NOT NULL, user_id TEXT, created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_catalog_price_responses ON catalog_price_responses (proposal_id, tenant_id);
    -- A lower retail price, or a new pack size, of a shared product: a business
    -- reports it and the Super Admin decides. An approved pack size converts
    -- every business's stock and records (src/server/catalogChanges.ts).
    CREATE TABLE IF NOT EXISTS catalog_change_requests (
        id TEXT PRIMARY KEY, product_id TEXT NOT NULL, catalog_group TEXT NOT NULL, kind TEXT NOT NULL, tenant_id TEXT NOT NULL, user_id TEXT,
        old_price REAL NOT NULL DEFAULT 0, new_price REAL NOT NULL DEFAULT 0, old_packing REAL, new_packing REAL, note TEXT,
        status TEXT NOT NULL DEFAULT 'pending', approved_price REAL, approved_mrp REAL, moved TEXT,
        created_at TEXT NOT NULL, decided_at TEXT, decided_by TEXT, decision_note TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_catalog_change_requests_status ON catalog_change_requests (status, decided_at);
    CREATE INDEX IF NOT EXISTS idx_catalog_change_requests_product ON catalog_change_requests (product_id)
    "#
}

fn schema_sql_v111() -> &'static str {
    r#"
    -- eProcurement vendor registration. A vendor signs up at ep.mavin.pk and
    -- fills four steps (company, owner and business type; address; bank;
    -- review), then submits it to the Super Admin, who approves, rejects,
    -- asks for changes, suspends or blacklists. Only approved vendors appear in
    -- the directory hospitals add vendors from. Hospitals no longer create
    -- vendor logins or set their passwords. Accounts made by hospitals before
    -- this stay approved (the vendor completes the details at next sign-in).
    -- profile: the registration details (JSON, server-only like all ep_*).
    ALTER TABLE ep_vendors ADD COLUMN status TEXT NOT NULL DEFAULT 'approved';
    ALTER TABLE ep_vendors ADD COLUMN profile TEXT;
    ALTER TABLE ep_vendors ADD COLUMN business_kind TEXT;
    ALTER TABLE ep_vendors ADD COLUMN categories TEXT;
    ALTER TABLE ep_vendors ADD COLUMN city TEXT;
    ALTER TABLE ep_vendors ADD COLUMN self_registered INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE ep_vendors ADD COLUMN signup_ip TEXT;
    ALTER TABLE ep_vendors ADD COLUMN submitted_at TEXT;
    ALTER TABLE ep_vendors ADD COLUMN reviewed_at TEXT;
    ALTER TABLE ep_vendors ADD COLUMN reviewed_by TEXT;
    ALTER TABLE ep_vendors ADD COLUMN review_note TEXT;
    ALTER TABLE ep_vendors ADD COLUMN blacklisted_at TEXT;
    ALTER TABLE ep_vendors ADD COLUMN blacklist_reason TEXT;
    CREATE INDEX IF NOT EXISTS idx_ep_vendors_status ON ep_vendors (status, submitted_at);
    -- The kinds of work a vendor picks from (Super Admin > eProcurement > Business types).
    CREATE TABLE IF NOT EXISTS ep_categories (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_ep_categories_name ON ep_categories (kind, name) WHERE deleted_at IS NULL;
    INSERT OR IGNORE INTO ep_categories (id, kind, name, is_active, sort, created_at, updated_at) VALUES
    ('epcat-sup-01', 'supplier', 'Medicines & pharmaceuticals', 1, 1, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-sup-02', 'supplier', 'Surgical & disposables', 1, 2, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-sup-03', 'supplier', 'Medical equipment', 1, 3, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-sup-04', 'supplier', 'Laboratory reagents & supplies', 1, 4, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-sup-05', 'supplier', 'Radiology & imaging supplies', 1, 5, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-sup-06', 'supplier', 'Stationery & printing', 1, 6, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-sup-07', 'supplier', 'Furniture & fixtures', 1, 7, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-sup-08', 'supplier', 'IT & electronics', 1, 8, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-sup-09', 'supplier', 'Cleaning & housekeeping supplies', 1, 9, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-sup-10', 'supplier', 'Food & kitchen supplies', 1, 10, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-sup-11', 'supplier', 'Linen & uniforms', 1, 11, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-sup-12', 'supplier', 'Medical gases', 1, 12, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-ser-01', 'services', 'Equipment maintenance & repair', 1, 1, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-ser-02', 'services', 'Building maintenance & construction', 1, 2, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-ser-03', 'services', 'Cleaning & janitorial', 1, 3, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-ser-04', 'services', 'Security services', 1, 4, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-ser-05', 'services', 'Catering', 1, 5, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-ser-06', 'services', 'Laundry', 1, 6, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-ser-07', 'services', 'Waste management', 1, 7, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-ser-08', 'services', 'IT services & software', 1, 8, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-ser-09', 'services', 'Transport & ambulance', 1, 9, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-ser-10', 'services', 'Printing services', 1, 10, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-ser-11', 'services', 'Consultancy', 1, 11, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z'),
    ('epcat-ser-12', 'services', 'Pest control', 1, 12, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z');
    -- Forgot password emails the code to the login's email: give earlier vendor logins the vendor's email.
    UPDATE users SET email = (SELECT lower(trim(e.email)) FROM ep_vendors e WHERE e.user_id = users.id AND e.deleted_at IS NULL AND e.email LIKE '%_@_%._%')
     WHERE platform_role = 'vendor' AND (email IS NULL OR email = '')
       AND EXISTS (SELECT 1 FROM ep_vendors e WHERE e.user_id = users.id AND e.deleted_at IS NULL AND e.email LIKE '%_@_%._%');
    "#
}

fn schema_sql_v110() -> &'static str {
    r#"
    -- eProcurement across hospitals. A vendor has ONE account (ep_vendors,
    -- signed in at ep.mavin.pk) linked to every hospital that uses them: a
    -- vendor_portal_logins row per hospital (its own supplier row there), so
    -- the portal shows requests and orders from all of them while each hospital
    -- sees only its own. Portal vendors form a shared directory the purchase
    -- officers search; picking one adds them to the hospital's suppliers.
    -- ep_items: the shared list of items every hospital has asked rates for.
    -- Both are global and server-only (never through /api/db).
    CREATE TABLE IF NOT EXISTS ep_vendors (
        id TEXT PRIMARY KEY, vendor_code TEXT NOT NULL, user_id TEXT NOT NULL, name TEXT NOT NULL, email TEXT, phone TEXT, address TEXT,
        created_by_tenant TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_ep_vendors_code ON ep_vendors (vendor_code);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_ep_vendors_user ON ep_vendors (user_id) WHERE deleted_at IS NULL;
    CREATE TABLE IF NOT EXISTS ep_items (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL, uom TEXT, specification TEXT, uses INTEGER NOT NULL DEFAULT 0,
        created_by_tenant TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_ep_items_name ON ep_items (name_key) WHERE deleted_at IS NULL;
    -- One login, several hospitals: unique per (login, hospital) instead of per login.
    DROP INDEX IF EXISTS ux_vendor_portal_logins_user;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_vendor_portal_logins_user_tenant ON vendor_portal_logins (user_id, tenant_id) WHERE deleted_at IS NULL;
    ALTER TABLE vendor_portal_logins ADD COLUMN ep_vendor_id TEXT;
    ALTER TABLE vendor_portal_logins ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1;
    "#
}

fn schema_sql_v109() -> &'static str {
    r#"
    -- Hospital Purchase Cell: purchase orders and the vendor portal.
    -- The purchase officer sends a request for rates (RFQ: items with
    -- specification, quantity and unit) to one vendor (a petty purchase) or
    -- several (a quotation). Each vendor signs in to the vendor portal and sees
    -- only the requests sent to them, quotes a rate per item (never seeing
    -- another vendor's rate), receives the purchase orders issued to them and
    -- submits an invoice against one. The purchase officer forwards the invoice
    -- to the stores as a store purchase (v103): store keepers verify it and
    -- Finance pays it. A vendor login is a users row with platform_role
    -- 'vendor' linked here to its supplier (vendor_portal_logins: server only).
    -- eProcurement is a special service: the Super Admin switches it on per
    -- hospital (tenants.eprocurement_allowed); off, the tabs are hidden and
    -- the vendor portal and vendor logins are refused.
    ALTER TABLE tenants ADD COLUMN eprocurement_allowed INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE IF NOT EXISTS hospital_rfqs (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, rfq_no TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'quotation', title TEXT, status TEXT NOT NULL DEFAULT 'open',
        due_date TEXT, note TEXT, created_by_name TEXT, awarded_at TEXT, awarded_by_name TEXT, cancelled_at TEXT, cancel_reason TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hospital_rfqs_no ON hospital_rfqs (tenant_id, rfq_no) WHERE deleted_at IS NULL;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_rfqs_ins AFTER INSERT ON hospital_rfqs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_rfqs', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_rfqs_upd AFTER UPDATE ON hospital_rfqs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_rfqs', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_rfqs_del AFTER DELETE ON hospital_rfqs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_rfqs', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TABLE IF NOT EXISTS hospital_rfq_items (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, rfq_id TEXT NOT NULL, product_id TEXT, product_name TEXT NOT NULL, specification TEXT,
        qty REAL NOT NULL DEFAULT 0, uom TEXT, store TEXT, sort INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_rfq_items ON hospital_rfq_items (tenant_id, rfq_id);
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_rfq_items_ins AFTER INSERT ON hospital_rfq_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_rfq_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_rfq_items_upd AFTER UPDATE ON hospital_rfq_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_rfq_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_rfq_items_del AFTER DELETE ON hospital_rfq_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_rfq_items', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TABLE IF NOT EXISTS hospital_rfq_vendors (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, rfq_id TEXT NOT NULL, vendor_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'requested',
        quoted_at TEXT, delivery_days INTEGER, valid_till TEXT, remarks TEXT, decline_reason TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hospital_rfq_vendors ON hospital_rfq_vendors (tenant_id, rfq_id, vendor_id) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_hospital_rfq_vendors_vendor ON hospital_rfq_vendors (tenant_id, vendor_id);
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_rfq_vendors_ins AFTER INSERT ON hospital_rfq_vendors BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_rfq_vendors', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_rfq_vendors_upd AFTER UPDATE ON hospital_rfq_vendors BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_rfq_vendors', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_rfq_vendors_del AFTER DELETE ON hospital_rfq_vendors BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_rfq_vendors', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TABLE IF NOT EXISTS hospital_rfq_quotes (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, rfq_id TEXT NOT NULL, rfq_item_id TEXT NOT NULL, vendor_id TEXT NOT NULL, rate REAL,
        offered_spec TEXT, available INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hospital_rfq_quotes ON hospital_rfq_quotes (tenant_id, rfq_item_id, vendor_id) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_hospital_rfq_quotes ON hospital_rfq_quotes (tenant_id, rfq_id);
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_rfq_quotes_ins AFTER INSERT ON hospital_rfq_quotes BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_rfq_quotes', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_rfq_quotes_upd AFTER UPDATE ON hospital_rfq_quotes BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_rfq_quotes', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_rfq_quotes_del AFTER DELETE ON hospital_rfq_quotes BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_rfq_quotes', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TABLE IF NOT EXISTS hospital_purchase_orders (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, po_no TEXT NOT NULL, rfq_id TEXT, vendor_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'quotation',
        status TEXT NOT NULL DEFAULT 'issued', total REAL NOT NULL DEFAULT 0, delivery_days INTEGER, note TEXT, issued_by_name TEXT, issued_at TEXT,
        cancelled_at TEXT, cancel_reason TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hospital_purchase_orders_no ON hospital_purchase_orders (tenant_id, po_no) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_hospital_purchase_orders_vendor ON hospital_purchase_orders (tenant_id, vendor_id);
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_purchase_orders_ins AFTER INSERT ON hospital_purchase_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_purchase_orders', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_purchase_orders_upd AFTER UPDATE ON hospital_purchase_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_purchase_orders', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_purchase_orders_del AFTER DELETE ON hospital_purchase_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_purchase_orders', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TABLE IF NOT EXISTS hospital_po_items (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, po_id TEXT NOT NULL, rfq_item_id TEXT, product_id TEXT, product_name TEXT NOT NULL, specification TEXT,
        qty REAL NOT NULL DEFAULT 0, uom TEXT, rate REAL NOT NULL DEFAULT 0, store TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_po_items ON hospital_po_items (tenant_id, po_id);
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_po_items_ins AFTER INSERT ON hospital_po_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_po_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_po_items_upd AFTER UPDATE ON hospital_po_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_po_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_po_items_del AFTER DELETE ON hospital_po_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_po_items', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TABLE IF NOT EXISTS hospital_vendor_invoices (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, po_id TEXT NOT NULL, vendor_id TEXT NOT NULL, invoice_no TEXT NOT NULL, invoice_date TEXT NOT NULL,
        amount REAL NOT NULL DEFAULT 0, note TEXT, status TEXT NOT NULL DEFAULT 'submitted', store_purchase_id TEXT, return_reason TEXT, submitted_at TEXT,
        forwarded_at TEXT, forwarded_by_name TEXT, returned_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_vendor_invoices ON hospital_vendor_invoices (tenant_id, status);
    CREATE INDEX IF NOT EXISTS idx_hospital_vendor_invoices_po ON hospital_vendor_invoices (tenant_id, po_id);
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_vendor_invoices_ins AFTER INSERT ON hospital_vendor_invoices BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_vendor_invoices', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_vendor_invoices_upd AFTER UPDATE ON hospital_vendor_invoices BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_vendor_invoices', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_vendor_invoices_del AFTER DELETE ON hospital_vendor_invoices BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_vendor_invoices', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TABLE IF NOT EXISTS vendor_portal_logins (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, vendor_id TEXT NOT NULL, created_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_vendor_portal_logins_user ON vendor_portal_logins (user_id) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_vendor_portal_logins_vendor ON vendor_portal_logins (tenant_id, vendor_id);
    CREATE TRIGGER IF NOT EXISTS trg_dc_vendor_portal_logins_ins AFTER INSERT ON vendor_portal_logins BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('vendor_portal_logins', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_vendor_portal_logins_upd AFTER UPDATE ON vendor_portal_logins BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('vendor_portal_logins', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_vendor_portal_logins_del AFTER DELETE ON vendor_portal_logins BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('vendor_portal_logins', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    "#
}

fn schema_sql_v107() -> &'static str {
    r#"
    ALTER TABLE salaries ADD COLUMN overtime_hours REAL DEFAULT 0;
    ALTER TABLE salaries ADD COLUMN overtime_pay REAL DEFAULT 0;
    ALTER TABLE salaries ADD COLUMN shares REAL DEFAULT 0;
    ALTER TABLE salaries ADD COLUMN pay_status TEXT DEFAULT 'unpaid';
    ALTER TABLE salaries ADD COLUMN paid_at TEXT;
    ALTER TABLE salaries ADD COLUMN slip_no TEXT;
    ALTER TABLE salaries ADD COLUMN created_by_name TEXT;
    CREATE INDEX IF NOT EXISTS idx_salary_staff_month ON salaries (tenant_id, staff_id, salary_month, salary_year) WHERE deleted_at IS NULL;
    "#
}

fn schema_sql_v108() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS hospital_salary_payments (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, salary_id TEXT NOT NULL REFERENCES salaries(id),
        amount REAL NOT NULL CHECK (amount > 0), method TEXT NOT NULL, paid_at TEXT NOT NULL,
        reference TEXT, notes TEXT, paid_by_name TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_salary_payments_salary ON hospital_salary_payments (tenant_id, salary_id, paid_at);
    CREATE TRIGGER IF NOT EXISTS trg_hospital_salary_payment_apply AFTER INSERT ON hospital_salary_payments BEGIN
        SELECT RAISE(ABORT, 'Payment exceeds the remaining salary balance or salary record is missing.')
         WHERE NOT EXISTS (
            SELECT 1 FROM salaries WHERE id = NEW.salary_id AND tenant_id = NEW.tenant_id AND deleted_at IS NULL
              AND balance_salary >= NEW.amount
        );
        UPDATE salaries
           SET paid_salary = COALESCE(paid_salary, 0) + NEW.amount,
               balance_salary = MAX(0, COALESCE(balance_salary, 0) - NEW.amount),
               pay_status = CASE WHEN COALESCE(balance_salary, 0) - NEW.amount <= 0.004 THEN 'paid' ELSE 'partial' END,
               paid_at = NEW.paid_at, payment_method = NEW.method, updated_at = NEW.updated_at
         WHERE id = NEW.salary_id AND tenant_id = NEW.tenant_id;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_salary_payments_ins AFTER INSERT ON hospital_salary_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_salary_payments', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_salary_payments_upd AFTER UPDATE ON hospital_salary_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_salary_payments', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_salary_payments_del AFTER DELETE ON hospital_salary_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_salary_payments', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    "#
}

fn schema_sql_v106() -> &'static str {
    r#"
    ALTER TABLE hospital_indents ADD COLUMN received_by_name TEXT;
    "#
}

fn schema_sql_v105() -> &'static str {
    r#"
    ALTER TABLE staff ADD COLUMN working_hours_per_day REAL;
    ALTER TABLE staff ADD COLUMN sunday_off INTEGER;
    ALTER TABLE staff ADD COLUMN overtime_multiplier REAL;
    "#
}

fn schema_sql_v104() -> &'static str {
    r#"
    -- Store indents. The purchase officer orders an indent book for a head
    -- nurse / department in-charge; a store keeper issues it, and the holder
    -- then demands items from a store. The store keeper issues them (stock
    -- out); the holder confirms what was received (with a comment) or returns
    -- items, which the store keeper accepts back into stock or refuses.
    CREATE TABLE IF NOT EXISTS hospital_indent_books (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, book_no TEXT NOT NULL, holder_staff_id TEXT NOT NULL, holder_name TEXT, department TEXT,
        status TEXT NOT NULL DEFAULT 'requested', requested_by_name TEXT, requested_at TEXT, issued_by_name TEXT, issued_at TEXT, note TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_indent_books_ins AFTER INSERT ON hospital_indent_books BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_indent_books', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_indent_books_upd AFTER UPDATE ON hospital_indent_books BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_indent_books', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_indent_books_del AFTER DELETE ON hospital_indent_books BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_indent_books', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TABLE IF NOT EXISTS hospital_indents (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, indent_no TEXT NOT NULL, book_id TEXT NOT NULL, store TEXT NOT NULL, department TEXT,
        requested_by_staff_id TEXT, requested_by_name TEXT, status TEXT NOT NULL DEFAULT 'pending', note TEXT,
        issued_by_name TEXT, issued_at TEXT, received_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_indents_store ON hospital_indents (tenant_id, store, status);
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_indents_ins AFTER INSERT ON hospital_indents BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_indents', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_indents_upd AFTER UPDATE ON hospital_indents BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_indents', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_indents_del AFTER DELETE ON hospital_indents BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_indents', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TABLE IF NOT EXISTS hospital_indent_items (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, indent_id TEXT NOT NULL, product_id TEXT, product_name TEXT NOT NULL, company_name TEXT,
        qty_requested REAL NOT NULL DEFAULT 0, qty_issued REAL, qty_received REAL, received_note TEXT,
        return_qty REAL, return_status TEXT, return_note TEXT, return_decided_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_indent_items ON hospital_indent_items (tenant_id, indent_id);
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_indent_items_ins AFTER INSERT ON hospital_indent_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_indent_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_indent_items_upd AFTER UPDATE ON hospital_indent_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_indent_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_indent_items_del AFTER DELETE ON hospital_indent_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_indent_items', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    "#
}

fn schema_sql_v103() -> &'static str {
    r#"
    -- Hospital stores (Stationery & Printing, General, Lab, Radiology,
    -- Medicine). The purchase officer's purchase names each item's store; once
    -- posted it is locked. The store keeper verifies (received quantities, a
    -- stock entry number per item) or returns it with a reason; verified, the
    -- stock enters the store and the bill goes to Finance. The stock ledger
    -- holds every movement of every store (+ in, - out). A store keeper /
    -- purchase officer works in all stores or chosen ones (staff.stores).
    ALTER TABLE staff ADD COLUMN stores TEXT;
    CREATE TABLE IF NOT EXISTS hospital_store_purchases (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, purchase_no TEXT NOT NULL, vendor_id TEXT, vendor_invoice_no TEXT, date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft', total REAL NOT NULL DEFAULT 0, paid REAL NOT NULL DEFAULT 0, balance REAL NOT NULL DEFAULT 0,
        note TEXT, return_reason TEXT, created_by_name TEXT, posted_at TEXT, posted_by_name TEXT, returned_at TEXT, returned_by_name TEXT,
        verified_at TEXT, cancelled_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hospital_store_purchases_no ON hospital_store_purchases (tenant_id, purchase_no) WHERE deleted_at IS NULL;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_store_purchases_ins AFTER INSERT ON hospital_store_purchases BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_store_purchases', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_store_purchases_upd AFTER UPDATE ON hospital_store_purchases BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_store_purchases', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_store_purchases_del AFTER DELETE ON hospital_store_purchases BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_store_purchases', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TABLE IF NOT EXISTS hospital_store_purchase_items (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, purchase_id TEXT NOT NULL, store TEXT NOT NULL, product_id TEXT, product_name TEXT NOT NULL,
        company_name TEXT, qty REAL NOT NULL DEFAULT 0, received_qty REAL, rate REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
        entry_no TEXT, entered_on TEXT, verified_by_name TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_store_purchase_items ON hospital_store_purchase_items (tenant_id, purchase_id);
    CREATE INDEX IF NOT EXISTS idx_hospital_store_purchase_items_store ON hospital_store_purchase_items (tenant_id, store, status);
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_store_purchase_items_ins AFTER INSERT ON hospital_store_purchase_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_store_purchase_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_store_purchase_items_upd AFTER UPDATE ON hospital_store_purchase_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_store_purchase_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_store_purchase_items_del AFTER DELETE ON hospital_store_purchase_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_store_purchase_items', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TABLE IF NOT EXISTS hospital_store_stock (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, store TEXT NOT NULL, product_id TEXT, product_name TEXT NOT NULL, company_name TEXT, vendor_id TEXT,
        qty REAL NOT NULL, unit_cost REAL NOT NULL DEFAULT 0, kind TEXT NOT NULL, ref_type TEXT, ref_id TEXT, entry_no TEXT, date TEXT NOT NULL,
        notes TEXT, by_name TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_store_stock ON hospital_store_stock (tenant_id, store, product_name);
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_store_stock_ins AFTER INSERT ON hospital_store_stock BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_store_stock', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_store_stock_upd AFTER UPDATE ON hospital_store_stock BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_store_stock', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_store_stock_del AFTER DELETE ON hospital_store_stock BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_store_stock', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    "#
}

fn schema_sql_v102() -> &'static str {
    r#"
    -- A doctor's qualification (MBBS, FCPS ...), printed on the prescription under the name.
    ALTER TABLE staff ADD COLUMN qualification TEXT
    "#
}

fn schema_sql_v101() -> &'static str {
    r#"
    -- Hospital staff with more than one role (a ward nurse who is also the
    -- infection control nurse; an MO who is also on infection control): the
    -- other roles as a JSON list; the login opens the pages of every role.
    -- Lab and radiology services: the ordering doctor's share besides the
    -- performing doctor's, kept on each charge.
    ALTER TABLE staff ADD COLUMN extra_roles TEXT;
    ALTER TABLE hospital_services ADD COLUMN ordering_doctor_share REAL;
    ALTER TABLE hospital_charges ADD COLUMN ordering_doctor_share REAL
    "#
}

fn schema_sql_v100() -> &'static str {
    r#"
    -- Hospital Purchase Cell: Supplier & Vendors (a vendor number of its own,
    -- bank details for payment), bills for services bought from vendors
    -- (tenting, catering, welding, repairs, buildings...) with their types,
    -- and payments made by Finance against purchases and service bills.
    ALTER TABLE suppliers ADD COLUMN vendor_no TEXT;
    ALTER TABLE suppliers ADD COLUMN party_kind TEXT;
    ALTER TABLE suppliers ADD COLUMN proprietor TEXT;
    ALTER TABLE suppliers ADD COLUMN bank_name TEXT;
    ALTER TABLE suppliers ADD COLUMN bank_title TEXT;
    ALTER TABLE suppliers ADD COLUMN iban TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_suppliers_vendor_no ON suppliers (tenant_id, vendor_no) WHERE vendor_no IS NOT NULL AND deleted_at IS NULL;
    CREATE TABLE IF NOT EXISTS hospital_service_types (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hospital_service_types ON hospital_service_types (tenant_id, name) WHERE deleted_at IS NULL;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_service_types_ins AFTER INSERT ON hospital_service_types BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_service_types', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_service_types_upd AFTER UPDATE ON hospital_service_types BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_service_types', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_service_types_del AFTER DELETE ON hospital_service_types BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_service_types', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TABLE IF NOT EXISTS hospital_service_bills (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, bill_no TEXT NOT NULL, vendor_id TEXT NOT NULL, vendor_invoice_no TEXT,
        service_type TEXT, description TEXT, date TEXT NOT NULL,
        amount REAL NOT NULL DEFAULT 0, tax REAL NOT NULL DEFAULT 0, discount REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0,
        paid REAL NOT NULL DEFAULT 0, balance REAL NOT NULL DEFAULT 0, created_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_service_bills_vendor ON hospital_service_bills (tenant_id, vendor_id);
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_service_bills_ins AFTER INSERT ON hospital_service_bills BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_service_bills', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_service_bills_upd AFTER UPDATE ON hospital_service_bills BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_service_bills', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_service_bills_del AFTER DELETE ON hospital_service_bills BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_service_bills', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TABLE IF NOT EXISTS hospital_vendor_payments (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, doc_type TEXT NOT NULL, doc_id TEXT NOT NULL, vendor_id TEXT,
        amount REAL NOT NULL DEFAULT 0, method TEXT NOT NULL, reference TEXT, dated TEXT NOT NULL, notes TEXT, paid_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_vendor_payments_doc ON hospital_vendor_payments (tenant_id, doc_type, doc_id);
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_vendor_payments_ins AFTER INSERT ON hospital_vendor_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_vendor_payments', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_vendor_payments_upd AFTER UPDATE ON hospital_vendor_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_vendor_payments', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_vendor_payments_del AFTER DELETE ON hospital_vendor_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_vendor_payments', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    -- Insured patients: the company (Insurance Companies), policy (insurance_no),
    -- valid till and the insured amount; the bill above it is the patient's.
    -- A claim per episode for what the insurance covers, with its status.
    ALTER TABLE hospital_patients ADD COLUMN insured INTEGER;
    ALTER TABLE hospital_patients ADD COLUMN insurance_company_id TEXT;
    ALTER TABLE hospital_patients ADD COLUMN insurance_valid_till TEXT;
    ALTER TABLE hospital_patients ADD COLUMN insured_amount REAL;
    CREATE TABLE IF NOT EXISTS hospital_insurance_claims (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, episode_id TEXT NOT NULL, patient_id TEXT NOT NULL, company_id TEXT,
        claim_amount REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'sent', paid_amount REAL NOT NULL DEFAULT 0,
        claim_ref TEXT, sent_on TEXT, settled_on TEXT, updated_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hospital_claims_episode ON hospital_insurance_claims (tenant_id, episode_id) WHERE deleted_at IS NULL;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_insurance_claims_ins AFTER INSERT ON hospital_insurance_claims BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_insurance_claims', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_insurance_claims_upd AFTER UPDATE ON hospital_insurance_claims BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_insurance_claims', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_insurance_claims_del AFTER DELETE ON hospital_insurance_claims BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_insurance_claims', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    "#
}

fn schema_sql_v99() -> &'static str {
    r#"
    -- Surgery shares and expenses (consultant, MO, nurses, anaesthesia, other,
    -- and the OT / IPD medicine of the linked pharmacy's Pre Invoice), as JSON
    -- on the surgery type and kept on each booking as it was then.
    ALTER TABLE hospital_services ADD COLUMN surgery_shares TEXT;
    ALTER TABLE hospital_surgery_bookings ADD COLUMN surgery_shares TEXT
    "#
}

fn schema_sql_v98() -> &'static str {
    r#"
    -- Hospital Pharmacy Department > Selected Brands: for each generic the
    -- doctors prescribe (e.g. "Omeprazole 20mg Cap"), the brand of the linked
    -- hospital pharmacy the administrator chose (e.g. Omesec 20mg Cap). Doctors
    -- see the generic; the print and the pharmacy order carry the brand.
    CREATE TABLE IF NOT EXISTS hospital_brand_selections (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, generic_label TEXT NOT NULL, generic_name TEXT,
        product_id TEXT NOT NULL, product_name TEXT NOT NULL, company_name TEXT, pharmacy_tenant_id TEXT,
        selected_by_name TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hospital_brand_generic ON hospital_brand_selections (tenant_id, generic_label) WHERE deleted_at IS NULL;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_brand_selections_ins AFTER INSERT ON hospital_brand_selections BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_brand_selections', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_brand_selections_upd AFTER UPDATE ON hospital_brand_selections BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_brand_selections', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_brand_selections_del AFTER DELETE ON hospital_brand_selections BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_brand_selections', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    "#
}

fn schema_sql_v97() -> &'static str {
    r#"
    -- Hospital MR numbers: MR-<number>-<registration date DDMMYYYY>-<year>.
    -- The number counts on for ever; the year part is renewed at the
    -- patient's first visit of a new year, each earlier MR kept in the history.
    -- Existing patients are converted: MR-000123 keeps its number 123, the
    -- registration date is when the patient was added, the year that of the
    -- latest visit (else the registration).
    -- Shares (Service Master and consultation fees): the doctor's and staff's
    -- share per unit, the rest the hospital's; each charge keeps its shares.
    ALTER TABLE hospital_services ADD COLUMN doctor_share REAL;
    ALTER TABLE hospital_services ADD COLUMN staff_share REAL;
    ALTER TABLE staff ADD COLUMN consultation_doctor_share REAL;
    ALTER TABLE hospital_charges ADD COLUMN doctor_share REAL;
    ALTER TABLE hospital_charges ADD COLUMN staff_share REAL;
    ALTER TABLE hospital_patients ADD COLUMN mr_seq INTEGER;
    ALTER TABLE hospital_patients ADD COLUMN mr_reg_date TEXT;
    ALTER TABLE hospital_patients ADD COLUMN mr_year INTEGER;
    CREATE INDEX IF NOT EXISTS idx_hosp_patient_mr_seq ON hospital_patients (tenant_id, mr_seq);
    CREATE TABLE IF NOT EXISTS hospital_patient_mr_history (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, patient_id TEXT NOT NULL, mr_no TEXT NOT NULL,
        replaced_on TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hosp_mr_history_patient ON hospital_patient_mr_history (tenant_id, patient_id);
    CREATE INDEX IF NOT EXISTS idx_hosp_mr_history_mr ON hospital_patient_mr_history (tenant_id, mr_no);
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_patient_mr_history_ins AFTER INSERT ON hospital_patient_mr_history BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_patient_mr_history', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_patient_mr_history_upd AFTER UPDATE ON hospital_patient_mr_history BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_patient_mr_history', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_patient_mr_history_del AFTER DELETE ON hospital_patient_mr_history BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_patient_mr_history', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    UPDATE hospital_patients SET mr_seq = CAST(substr(mr_no, 4) AS INTEGER) WHERE mr_seq IS NULL AND (mr_no GLOB 'MR-[0-9]*' AND substr(mr_no, 4) NOT GLOB '*[^0-9]*');
    UPDATE hospital_patients SET mr_seq = CAST(substr(mr_no, 4, instr(substr(mr_no, 4), '-') - 1) AS INTEGER) WHERE mr_seq IS NULL AND (mr_no GLOB 'MR-[0-9]*-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]');
    UPDATE hospital_patients SET mr_seq =
        COALESCE((SELECT MAX(CASE WHEN (h2.mr_no GLOB 'MR-[0-9]*' AND substr(h2.mr_no, 4) NOT GLOB '*[^0-9]*') THEN CAST(substr(h2.mr_no, 4) AS INTEGER) WHEN (h2.mr_no GLOB 'MR-[0-9]*-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]') THEN CAST(substr(h2.mr_no, 4, instr(substr(h2.mr_no, 4), '-') - 1) AS INTEGER) END) FROM hospital_patients h2 WHERE h2.tenant_id = hospital_patients.tenant_id), 0)
        + (SELECT COUNT(*) FROM hospital_patients h3 WHERE h3.tenant_id = hospital_patients.tenant_id
             AND NOT (h3.mr_no GLOB 'MR-[0-9]*' AND substr(h3.mr_no, 4) NOT GLOB '*[^0-9]*') AND NOT (h3.mr_no GLOB 'MR-[0-9]*-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]')
             AND (h3.created_at < hospital_patients.created_at OR (h3.created_at = hospital_patients.created_at AND h3.id <= hospital_patients.id)))
      WHERE mr_seq IS NULL AND NOT (mr_no GLOB 'MR-[0-9]*' AND substr(mr_no, 4) NOT GLOB '*[^0-9]*') AND NOT (mr_no GLOB 'MR-[0-9]*-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]');
    UPDATE hospital_patients SET mr_reg_date = substr(created_at, 1, 10) WHERE mr_reg_date IS NULL;
    UPDATE hospital_patients SET mr_year = COALESCE(
        (SELECT CAST(substr(MAX(e.date), 1, 4) AS INTEGER) FROM hospital_episodes e WHERE e.patient_id = hospital_patients.id AND e.tenant_id = hospital_patients.tenant_id AND e.deleted_at IS NULL),
        CAST(substr(mr_reg_date, 1, 4) AS INTEGER)) WHERE mr_year IS NULL;
    INSERT INTO hospital_patient_mr_history (id, tenant_id, patient_id, mr_no, replaced_on, created_at, updated_at)
        SELECT lower(hex(randomblob(16))), p.tenant_id, p.id, p.mr_no, strftime('%Y-%m-%d', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        FROM hospital_patients p
        WHERE NOT (p.mr_no GLOB 'MR-[0-9]*-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]') AND p.mr_seq IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM hospital_patient_mr_history h WHERE h.tenant_id = p.tenant_id AND h.patient_id = p.id AND h.mr_no = p.mr_no);
    UPDATE hospital_patients SET mr_no = 'MR-' || printf('%04d', mr_seq) || '-' || substr(mr_reg_date, 9, 2) || substr(mr_reg_date, 6, 2) || substr(mr_reg_date, 1, 4) || '-' || mr_year
      WHERE NOT (mr_no GLOB 'MR-[0-9]*-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]') AND mr_seq IS NOT NULL AND mr_reg_date IS NOT NULL AND mr_year IS NOT NULL
    "#
}

fn schema_sql_v96() -> &'static str {
    r#"
    -- Pharmacies: insurance. A business's insurance companies; a customer's
    -- company, policy number and expiry; and a claim per invoice (the whole
    -- invoice) with its status: sent, in_process, paid or unpaid. An insured
    -- customer's invoice with no claim row is "not claimed".
    CREATE TABLE IF NOT EXISTS insurance_companies (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, phone TEXT, notes TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_insurance_companies_name ON insurance_companies (tenant_id, name) WHERE deleted_at IS NULL;
    CREATE TRIGGER IF NOT EXISTS trg_dc_insurance_companies_ins AFTER INSERT ON insurance_companies BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('insurance_companies', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_insurance_companies_upd AFTER UPDATE ON insurance_companies BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('insurance_companies', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_insurance_companies_del AFTER DELETE ON insurance_companies BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('insurance_companies', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    ALTER TABLE customers ADD COLUMN insurance_company_id TEXT;
    ALTER TABLE customers ADD COLUMN insurance_policy_no TEXT;
    ALTER TABLE customers ADD COLUMN insurance_expiry TEXT;
    CREATE INDEX IF NOT EXISTS idx_customers_insurance ON customers (tenant_id, insurance_company_id);
    CREATE TABLE IF NOT EXISTS insurance_claims (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, invoice_id TEXT NOT NULL, customer_id TEXT, company_id TEXT,
        amount REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'sent', claim_ref TEXT, notes TEXT,
        sent_on TEXT, settled_on TEXT, updated_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_insurance_claims_invoice ON insurance_claims (tenant_id, invoice_id) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_insurance_claims_company ON insurance_claims (tenant_id, company_id);
    CREATE TRIGGER IF NOT EXISTS trg_dc_insurance_claims_ins AFTER INSERT ON insurance_claims BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('insurance_claims', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_insurance_claims_upd AFTER UPDATE ON insurance_claims BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('insurance_claims', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_insurance_claims_del AFTER DELETE ON insurance_claims BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('insurance_claims', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    "#
}

fn schema_sql_v95() -> &'static str {
    r#"
    -- Pharmacies: Pre Invoices, saved invoice patterns (e.g. a Gynae operation's
    -- medicines) used again and again: lines kept as JSON [{productId, name,
    -- qty, unit}], billed at the day's prices and batches when used.
    CREATE TABLE IF NOT EXISTS invoice_templates (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT,
        lines TEXT NOT NULL DEFAULT '[]', created_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_invoice_templates_tenant ON invoice_templates (tenant_id);
    CREATE TRIGGER IF NOT EXISTS trg_dc_invoice_templates_ins AFTER INSERT ON invoice_templates BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('invoice_templates', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_invoice_templates_upd AFTER UPDATE ON invoice_templates BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('invoice_templates', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_invoice_templates_del AFTER DELETE ON invoice_templates BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('invoice_templates', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    "#
}

fn schema_sql_v94() -> &'static str {
    r#"
    -- Pharmacies: the prescribing doctor on a narcotics sale (required for
    -- narcotics, PMDC number optional), a business's own flat discount per
    -- product (used on every invoice before the category's; a table, not a
    -- products column, because pharmacies share catalogue products), and
    -- audits that are started, counted and closed, keeping each line's system
    -- stock and unit cost as they were (for the audit report's shortage amount).
    ALTER TABLE invoices ADD COLUMN doctor_name TEXT;
    ALTER TABLE invoices ADD COLUMN doctor_reg_no TEXT;
    CREATE TABLE IF NOT EXISTS product_flat_discounts (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, product_id TEXT NOT NULL, discount_pct REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_product_flat_discounts ON product_flat_discounts (tenant_id, product_id) WHERE deleted_at IS NULL;
    CREATE TRIGGER IF NOT EXISTS trg_dc_product_flat_discounts_ins AFTER INSERT ON product_flat_discounts BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('product_flat_discounts', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_product_flat_discounts_upd AFTER UPDATE ON product_flat_discounts BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('product_flat_discounts', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_product_flat_discounts_del AFTER DELETE ON product_flat_discounts BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('product_flat_discounts', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    ALTER TABLE audits ADD COLUMN status TEXT;
    ALTER TABLE audits ADD COLUMN closed_at TEXT;
    ALTER TABLE audits ADD COLUMN closed_by_name TEXT;
    ALTER TABLE audit_items ADD COLUMN system_qty REAL;
    ALTER TABLE audit_items ADD COLUMN unit_cost REAL;
    "#
}

fn schema_sql_v92() -> &'static str {
    r#"
    -- PRA findings: production whitelisting tracked per PNTN + POS ID (per
    -- counter); each payment component kept with its reference; a credit
    -- note keeps the original invoice's PRA fiscal number; the PRA cases a
    -- submission depends on (each gated until PRA confirms it).
    ALTER TABLE pra_pos ADD COLUMN whitelist_status TEXT NOT NULL DEFAULT 'not_requested';
    ALTER TABLE pra_pos ADD COLUMN whitelist_ip TEXT;
    ALTER TABLE pra_pos ADD COLUMN whitelist_reference TEXT;
    ALTER TABLE pra_pos ADD COLUMN whitelist_updated_at TEXT;
    ALTER TABLE pra_submissions ADD COLUMN payment_components TEXT;
    ALTER TABLE pra_submissions ADD COLUMN ref_fiscal_invoice_no TEXT;
    ALTER TABLE pra_submissions ADD COLUMN case_keys TEXT;
    ALTER TABLE pra_submissions ADD COLUMN total_quantity REAL NOT NULL DEFAULT 0;
    "#
}

fn schema_sql_v91() -> &'static str {
    r#"
    -- PRA (Punjab Revenue Authority) eIMS, server side: a business's access
    -- (granted by the platform Super Admin), its POS counters mapped to the
    -- POS IDs PRA issued, every submission (one live per invoice), an audit
    -- trail, and the tax-rule catalogue with rules assigned to a business.
    -- Server-only tables (prefix pra_): never readable through /api/db or the
    -- desktop copy. Separate from FBR DI.
    CREATE TABLE IF NOT EXISTS pra_accounts (
        tenant_id TEXT PRIMARY KEY,
        status TEXT NOT NULL DEFAULT 'disabled',
        pntn TEXT,
        registered_name TEXT,
        registration_status TEXT NOT NULL DEFAULT 'not_started',
        sandbox_status TEXT NOT NULL DEFAULT 'not_started',
        whitelist_status TEXT NOT NULL DEFAULT 'not_requested',
        whitelist_ip TEXT,
        live_approved_by TEXT,
        live_approved_at TEXT,
        suspended_reason TEXT,
        notes TEXT,
        updated_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pra_pos (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        counter TEXT NOT NULL,
        sector TEXT NOT NULL,
        environment TEXT NOT NULL DEFAULT 'sandbox',
        sandbox_pos_id TEXT,
        production_pos_id TEXT,
        sandbox_token_enc TEXT,
        production_token_enc TEXT,
        sandbox_token_hint TEXT,
        production_token_hint TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        approved_by TEXT,
        approved_at TEXT,
        active_from TEXT,
        updated_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_pra_pos_counter ON pra_pos (tenant_id, branch_id, counter) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_pra_pos_tenant ON pra_pos (tenant_id, branch_id);
    CREATE TABLE IF NOT EXISTS pra_submissions (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        branch_id TEXT,
        pos_row_id TEXT NOT NULL,
        pos_id TEXT NOT NULL,
        environment TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        usin TEXT NOT NULL,
        ref_usin TEXT,
        invoice_type INTEGER NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        fiscal_invoice_no TEXT,
        response_code TEXT,
        response_text TEXT,
        payload TEXT,
        payload_hash TEXT,
        payment_methods TEXT,
        pra_payment_mode INTEGER,
        rule_snapshot TEXT,
        sale_value REAL NOT NULL DEFAULT 0,
        sales_tax REAL NOT NULL DEFAULT 0,
        pra_withholding REAL NOT NULL DEFAULT 0,
        income_tax_withholding REAL NOT NULL DEFAULT 0,
        total REAL NOT NULL DEFAULT 0,
        blocked_reason TEXT,
        lock_until TEXT,
        sent_at TEXT,
        accepted_at TEXT,
        resolved_by TEXT,
        resolved_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_pra_submissions_source ON pra_submissions (tenant_id, source_type, source_id, invoice_type, environment);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_pra_submissions_usin ON pra_submissions (pos_id, environment, usin, invoice_type);
    CREATE INDEX IF NOT EXISTS idx_pra_submissions_status ON pra_submissions (tenant_id, status, created_at);
    CREATE TABLE IF NOT EXISTS pra_audit (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        actor_id TEXT,
        actor_role TEXT,
        action TEXT NOT NULL,
        detail TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pra_audit_tenant ON pra_audit (tenant_id, created_at);
    CREATE TABLE IF NOT EXISTS pra_tax_rules (
        id TEXT PRIMARY KEY,
        rule_key TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        sector TEXT NOT NULL,
        service TEXT NOT NULL,
        classification_code TEXT,
        rate_type TEXT NOT NULL DEFAULT 'percent',
        rate REAL,
        fixed_amount REAL,
        fixed_unit TEXT,
        payment_condition TEXT NOT NULL DEFAULT 'any',
        alt_rate REAL,
        input_adjustment TEXT NOT NULL DEFAULT 'unknown',
        exemptions TEXT,
        effective_from TEXT NOT NULL,
        effective_to TEXT,
        source TEXT NOT NULL,
        clause TEXT,
        source_url TEXT,
        last_verified_at TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        review_notes TEXT,
        needs_scope_review INTEGER NOT NULL DEFAULT 0,
        eims_applicable TEXT NOT NULL DEFAULT 'unconfirmed',
        created_by TEXT,
        approved_by TEXT,
        approved_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_pra_tax_rules_version ON pra_tax_rules (rule_key, version);
    CREATE TABLE IF NOT EXISTS pra_rule_assignments (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        branch_id TEXT,
        rule_key TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        contract_note TEXT,
        assigned_by TEXT,
        assigned_at TEXT NOT NULL,
        revoked_by TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pra_rule_assignments ON pra_rule_assignments (tenant_id, status);
    CREATE TABLE IF NOT EXISTS pra_platform (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_by TEXT,
        updated_at TEXT NOT NULL
    );
    "#
}

fn schema_sql_v90() -> &'static str {
    r#"
    -- Distribution: company schemes on products (buy N get M free / extra %),
    -- bonus and discounts on booking lines, and delivery of invoices
    -- (collected by the supply man, delivered or returned).
    CREATE TABLE IF NOT EXISTS dist_product_schemes (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        min_qty REAL NOT NULL,
        bonus_qty REAL NOT NULL DEFAULT 0,
        extra_disc_pct REAL NOT NULL DEFAULT 0,
        valid_from TEXT,
        valid_to TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        note TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dist_product_schemes ON dist_product_schemes (tenant_id, product_id);
    ALTER TABLE dist_booking_items ADD COLUMN bonus_qty REAL NOT NULL DEFAULT 0;
    ALTER TABLE dist_booking_items ADD COLUMN disc_pct REAL NOT NULL DEFAULT 0;
    ALTER TABLE dist_booking_items ADD COLUMN extra_disc_pct REAL NOT NULL DEFAULT 0;
    ALTER TABLE dist_bookings ADD COLUMN loc_distance_m REAL;
    ALTER TABLE dist_docs ADD COLUMN delivery_status TEXT;
    ALTER TABLE dist_docs ADD COLUMN delivery_by TEXT;
    ALTER TABLE dist_docs ADD COLUMN delivery_by_name TEXT;
    ALTER TABLE dist_docs ADD COLUMN collected_at TEXT;
    ALTER TABLE dist_docs ADD COLUMN delivered_at TEXT;
    ALTER TABLE dist_docs ADD COLUMN delivery_note TEXT;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_product_schemes_ins AFTER INSERT ON dist_product_schemes BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_product_schemes', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_product_schemes_upd AFTER UPDATE ON dist_product_schemes BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_product_schemes', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_product_schemes_del AFTER DELETE ON dist_product_schemes BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_product_schemes', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    "#
}

fn schema_sql_v89() -> &'static str {
    r#"
    -- Distribution upgrade: invoice and purchase line fields (bonus, discount %,
    -- extra discount %, withholding tax per line), narcotic products, salesman
    -- wages and career, salaries and month closing; offline desktops per branch.
    ALTER TABLE dist_doc_items ADD COLUMN bonus_qty REAL NOT NULL DEFAULT 0;
    ALTER TABLE dist_doc_items ADD COLUMN disc_pct REAL NOT NULL DEFAULT 0;
    ALTER TABLE dist_doc_items ADD COLUMN extra_disc_pct REAL NOT NULL DEFAULT 0;
    ALTER TABLE dist_doc_items ADD COLUMN wht_rate REAL NOT NULL DEFAULT 0;
    ALTER TABLE dist_doc_items ADD COLUMN wht_amount REAL NOT NULL DEFAULT 0;
    ALTER TABLE dist_products ADD COLUMN is_narcotic INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE dist_salesmen ADD COLUMN wage_type TEXT NOT NULL DEFAULT 'monthly';
    ALTER TABLE dist_salesmen ADD COLUMN wage_amount REAL NOT NULL DEFAULT 0;
    ALTER TABLE dist_salesmen ADD COLUMN joined_on TEXT;
    ALTER TABLE dist_salesmen ADD COLUMN closed_on TEXT;
    ALTER TABLE dist_salesmen ADD COLUMN close_reason TEXT;
    CREATE TABLE IF NOT EXISTS dist_salaries (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        salesman_id TEXT NOT NULL,
        month TEXT NOT NULL,
        wage_type TEXT NOT NULL,
        rate REAL NOT NULL DEFAULT 0,
        days_worked REAL,
        amount REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'unpaid',
        paid_on TEXT,
        paid_method TEXT,
        expense_id TEXT,
        closing_id TEXT,
        note TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_salaries_month ON dist_salaries (tenant_id, salesman_id, month) WHERE deleted_at IS NULL;
    CREATE TABLE IF NOT EXISTS dist_month_closings (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        month TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'final',
        salaries_total REAL NOT NULL DEFAULT 0,
        salaries_count INTEGER NOT NULL DEFAULT 0,
        report TEXT,
        closed_by TEXT,
        closed_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_month_closings ON dist_month_closings (tenant_id, month) WHERE deleted_at IS NULL;
    ALTER TABLE tenants ADD COLUMN offline_devices_per_branch INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE offline_devices ADD COLUMN deleted_at TEXT;
    -- More than one device per branch when MAVIN.pk allows it (checked in code, tenants.offline_devices_per_branch).
    DROP INDEX IF EXISTS ux_offline_devices_branch_active;
    CREATE INDEX IF NOT EXISTS idx_offline_devices_branch ON offline_devices (tenant_id, branch_id, status);
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_salaries_ins AFTER INSERT ON dist_salaries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_salaries', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_salaries_upd AFTER UPDATE ON dist_salaries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_salaries', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_salaries_del AFTER DELETE ON dist_salaries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_salaries', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_month_closings_ins AFTER INSERT ON dist_month_closings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_month_closings', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_month_closings_upd AFTER UPDATE ON dist_month_closings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_month_closings', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_month_closings_del AFTER DELETE ON dist_month_closings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_month_closings', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    "#
}

fn schema_sql_v88() -> &'static str {
    r#"
    -- The change log the desktop app's local copy follows (Phase 1): which row
    -- of which table changed, for which business (and branch). Filled by the
    -- triggers below; rows themselves are read through the same rules as /api/db.
    CREATE TABLE IF NOT EXISTS data_changes (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        tbl TEXT NOT NULL,
        row_id TEXT NOT NULL,
        tenant_id TEXT,
        branch_id TEXT,
        op TEXT NOT NULL,
        changed_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_data_changes_tenant ON data_changes (tenant_id, seq);
    CREATE TRIGGER IF NOT EXISTS trg_dc_attendance_ins AFTER INSERT ON attendance BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('attendance', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_attendance_upd AFTER UPDATE ON attendance BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('attendance', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_attendance_del AFTER DELETE ON attendance BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('attendance', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_audit_items_ins AFTER INSERT ON audit_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('audit_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_audit_items_upd AFTER UPDATE ON audit_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('audit_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_audit_items_del AFTER DELETE ON audit_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('audit_items', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_audits_ins AFTER INSERT ON audits BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('audits', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_audits_upd AFTER UPDATE ON audits BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('audits', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_audits_del AFTER DELETE ON audits BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('audits', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_bank_ledger_entries_ins AFTER INSERT ON bank_ledger_entries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('bank_ledger_entries', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_bank_ledger_entries_upd AFTER UPDATE ON bank_ledger_entries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('bank_ledger_entries', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_bank_ledger_entries_del AFTER DELETE ON bank_ledger_entries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('bank_ledger_entries', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banks_ins AFTER INSERT ON banks BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banks', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banks_upd AFTER UPDATE ON banks BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banks', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banks_del AFTER DELETE ON banks BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banks', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_booking_items_ins AFTER INSERT ON banquet_booking_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_booking_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_booking_items_upd AFTER UPDATE ON banquet_booking_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_booking_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_booking_items_del AFTER DELETE ON banquet_booking_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_booking_items', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_bookings_ins AFTER INSERT ON banquet_bookings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_bookings', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_bookings_upd AFTER UPDATE ON banquet_bookings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_bookings', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_bookings_del AFTER DELETE ON banquet_bookings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_bookings', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_dishes_ins AFTER INSERT ON banquet_dishes BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_dishes', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_dishes_upd AFTER UPDATE ON banquet_dishes BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_dishes', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_dishes_del AFTER DELETE ON banquet_dishes BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_dishes', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_halls_ins AFTER INSERT ON banquet_halls BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_halls', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_halls_upd AFTER UPDATE ON banquet_halls BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_halls', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_halls_del AFTER DELETE ON banquet_halls BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_halls', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_packages_ins AFTER INSERT ON banquet_packages BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_packages', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_packages_upd AFTER UPDATE ON banquet_packages BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_packages', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_packages_del AFTER DELETE ON banquet_packages BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_packages', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_payments_ins AFTER INSERT ON banquet_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_payments', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_payments_upd AFTER UPDATE ON banquet_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_payments', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_banquet_payments_del AFTER DELETE ON banquet_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('banquet_payments', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branch_audit_ins AFTER INSERT ON branch_audit BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branch_audit', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branch_audit_upd AFTER UPDATE ON branch_audit BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branch_audit', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branch_audit_del AFTER DELETE ON branch_audit BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branch_audit', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branch_capacity_requests_ins AFTER INSERT ON branch_capacity_requests BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branch_capacity_requests', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branch_capacity_requests_upd AFTER UPDATE ON branch_capacity_requests BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branch_capacity_requests', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branch_capacity_requests_del AFTER DELETE ON branch_capacity_requests BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branch_capacity_requests', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branch_transfer_items_ins AFTER INSERT ON branch_transfer_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branch_transfer_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branch_transfer_items_upd AFTER UPDATE ON branch_transfer_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branch_transfer_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branch_transfer_items_del AFTER DELETE ON branch_transfer_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branch_transfer_items', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branch_transfers_ins AFTER INSERT ON branch_transfers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branch_transfers', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branch_transfers_upd AFTER UPDATE ON branch_transfers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branch_transfers', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branch_transfers_del AFTER DELETE ON branch_transfers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branch_transfers', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branch_users_ins AFTER INSERT ON branch_users BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branch_users', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branch_users_upd AFTER UPDATE ON branch_users BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branch_users', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branch_users_del AFTER DELETE ON branch_users BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branch_users', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branches_ins AFTER INSERT ON branches BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branches', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branches_upd AFTER UPDATE ON branches BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branches', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_branches_del AFTER DELETE ON branches BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('branches', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_cash_register_entries_ins AFTER INSERT ON cash_register_entries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('cash_register_entries', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_cash_register_entries_upd AFTER UPDATE ON cash_register_entries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('cash_register_entries', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_cash_register_entries_del AFTER DELETE ON cash_register_entries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('cash_register_entries', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_categories_ins AFTER INSERT ON categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('categories', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_categories_upd AFTER UPDATE ON categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('categories', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_categories_del AFTER DELETE ON categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('categories', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_appointments_ins AFTER INSERT ON clinic_appointments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_appointments', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_appointments_upd AFTER UPDATE ON clinic_appointments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_appointments', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_appointments_del AFTER DELETE ON clinic_appointments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_appointments', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_consultations_ins AFTER INSERT ON clinic_consultations BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_consultations', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_consultations_upd AFTER UPDATE ON clinic_consultations BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_consultations', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_consultations_del AFTER DELETE ON clinic_consultations BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_consultations', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_doctors_ins AFTER INSERT ON clinic_doctors BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_doctors', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_doctors_upd AFTER UPDATE ON clinic_doctors BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_doctors', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_doctors_del AFTER DELETE ON clinic_doctors BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_doctors', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_orders_ins AFTER INSERT ON clinic_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_orders', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_orders_upd AFTER UPDATE ON clinic_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_orders', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_orders_del AFTER DELETE ON clinic_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_orders', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_patients_ins AFTER INSERT ON clinic_patients BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_patients', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_patients_upd AFTER UPDATE ON clinic_patients BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_patients', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_patients_del AFTER DELETE ON clinic_patients BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_patients', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_prescriptions_ins AFTER INSERT ON clinic_prescriptions BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_prescriptions', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_prescriptions_upd AFTER UPDATE ON clinic_prescriptions BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_prescriptions', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_prescriptions_del AFTER DELETE ON clinic_prescriptions BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_prescriptions', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_rx_items_ins AFTER INSERT ON clinic_rx_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_rx_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_rx_items_upd AFTER UPDATE ON clinic_rx_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_rx_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_rx_items_del AFTER DELETE ON clinic_rx_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_rx_items', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_services_ins AFTER INSERT ON clinic_services BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_services', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_services_upd AFTER UPDATE ON clinic_services BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_services', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_clinic_services_del AFTER DELETE ON clinic_services BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('clinic_services', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_cloth_measurements_ins AFTER INSERT ON cloth_measurements BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('cloth_measurements', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_cloth_measurements_upd AFTER UPDATE ON cloth_measurements BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('cloth_measurements', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_cloth_measurements_del AFTER DELETE ON cloth_measurements BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('cloth_measurements', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_customers_ins AFTER INSERT ON customers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('customers', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_customers_upd AFTER UPDATE ON customers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('customers', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_customers_del AFTER DELETE ON customers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('customers', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_delete_history_ins AFTER INSERT ON delete_history BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('delete_history', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_delete_history_upd AFTER UPDATE ON delete_history BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('delete_history', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_delete_history_del AFTER DELETE ON delete_history BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('delete_history', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_audit_ins AFTER INSERT ON dist_audit BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_audit', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_audit_upd AFTER UPDATE ON dist_audit BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_audit', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_audit_del AFTER DELETE ON dist_audit BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_audit', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_booking_events_ins AFTER INSERT ON dist_booking_events BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_booking_events', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_booking_events_upd AFTER UPDATE ON dist_booking_events BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_booking_events', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_booking_events_del AFTER DELETE ON dist_booking_events BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_booking_events', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_booking_items_ins AFTER INSERT ON dist_booking_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_booking_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_booking_items_upd AFTER UPDATE ON dist_booking_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_booking_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_booking_items_del AFTER DELETE ON dist_booking_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_booking_items', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_bookings_ins AFTER INSERT ON dist_bookings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_bookings', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_bookings_upd AFTER UPDATE ON dist_bookings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_bookings', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_bookings_del AFTER DELETE ON dist_bookings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_bookings', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_categories_ins AFTER INSERT ON dist_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_categories', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_categories_upd AFTER UPDATE ON dist_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_categories', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_categories_del AFTER DELETE ON dist_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_categories', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_companies_ins AFTER INSERT ON dist_companies BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_companies', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_companies_upd AFTER UPDATE ON dist_companies BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_companies', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_companies_del AFTER DELETE ON dist_companies BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_companies', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_config_ins AFTER INSERT ON dist_config BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_config', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_config_upd AFTER UPDATE ON dist_config BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_config', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_config_del AFTER DELETE ON dist_config BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_config', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_customers_ins AFTER INSERT ON dist_customers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_customers', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_customers_upd AFTER UPDATE ON dist_customers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_customers', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_customers_del AFTER DELETE ON dist_customers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_customers', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_doc_items_ins AFTER INSERT ON dist_doc_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_doc_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_doc_items_upd AFTER UPDATE ON dist_doc_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_doc_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_doc_items_del AFTER DELETE ON dist_doc_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_doc_items', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_docs_ins AFTER INSERT ON dist_docs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_docs', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_docs_upd AFTER UPDATE ON dist_docs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_docs', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_docs_del AFTER DELETE ON dist_docs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_docs', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_payments_ins AFTER INSERT ON dist_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_payments', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_payments_upd AFTER UPDATE ON dist_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_payments', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_payments_del AFTER DELETE ON dist_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_payments', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_products_ins AFTER INSERT ON dist_products BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_products', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_products_upd AFTER UPDATE ON dist_products BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_products', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_products_del AFTER DELETE ON dist_products BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_products', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_salesmen_ins AFTER INSERT ON dist_salesmen BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_salesmen', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_salesmen_upd AFTER UPDATE ON dist_salesmen BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_salesmen', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_salesmen_del AFTER DELETE ON dist_salesmen BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_salesmen', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_stock_moves_ins AFTER INSERT ON dist_stock_moves BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_stock_moves', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_stock_moves_upd AFTER UPDATE ON dist_stock_moves BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_stock_moves', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_stock_moves_del AFTER DELETE ON dist_stock_moves BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_stock_moves', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_targets_ins AFTER INSERT ON dist_targets BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_targets', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_targets_upd AFTER UPDATE ON dist_targets BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_targets', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_targets_del AFTER DELETE ON dist_targets BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_targets', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_tax_checks_ins AFTER INSERT ON dist_tax_checks BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_tax_checks', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_tax_checks_upd AFTER UPDATE ON dist_tax_checks BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_tax_checks', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_tax_checks_del AFTER DELETE ON dist_tax_checks BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_tax_checks', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_user_perms_ins AFTER INSERT ON dist_user_perms BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_user_perms', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_user_perms_upd AFTER UPDATE ON dist_user_perms BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_user_perms', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_dist_user_perms_del AFTER DELETE ON dist_user_perms BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('dist_user_perms', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_audit_ins AFTER INSERT ON es_audit BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_audit', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_audit_upd AFTER UPDATE ON es_audit BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_audit', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_audit_del AFTER DELETE ON es_audit BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_audit', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_categories_ins AFTER INSERT ON es_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_categories', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_categories_upd AFTER UPDATE ON es_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_categories', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_categories_del AFTER DELETE ON es_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_categories', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_doc_items_ins AFTER INSERT ON es_doc_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_doc_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_doc_items_upd AFTER UPDATE ON es_doc_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_doc_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_doc_items_del AFTER DELETE ON es_doc_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_doc_items', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_docs_ins AFTER INSERT ON es_docs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_docs', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_docs_upd AFTER UPDATE ON es_docs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_docs', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_docs_del AFTER DELETE ON es_docs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_docs', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_payments_ins AFTER INSERT ON es_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_payments', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_payments_upd AFTER UPDATE ON es_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_payments', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_payments_del AFTER DELETE ON es_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_payments', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_products_ins AFTER INSERT ON es_products BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_products', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_products_upd AFTER UPDATE ON es_products BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_products', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_products_del AFTER DELETE ON es_products BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_products', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_serials_ins AFTER INSERT ON es_serials BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_serials', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_serials_upd AFTER UPDATE ON es_serials BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_serials', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_serials_del AFTER DELETE ON es_serials BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_serials', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_stock_moves_ins AFTER INSERT ON es_stock_moves BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_stock_moves', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_stock_moves_upd AFTER UPDATE ON es_stock_moves BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_stock_moves', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_stock_moves_del AFTER DELETE ON es_stock_moves BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_stock_moves', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_warranty_claims_ins AFTER INSERT ON es_warranty_claims BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_warranty_claims', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_warranty_claims_upd AFTER UPDATE ON es_warranty_claims BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_warranty_claims', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_es_warranty_claims_del AFTER DELETE ON es_warranty_claims BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('es_warranty_claims', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_expense_categories_ins AFTER INSERT ON expense_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('expense_categories', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_expense_categories_upd AFTER UPDATE ON expense_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('expense_categories', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_expense_categories_del AFTER DELETE ON expense_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('expense_categories', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_expenses_ins AFTER INSERT ON expenses BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('expenses', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_expenses_upd AFTER UPDATE ON expenses BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('expenses', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_expenses_del AFTER DELETE ON expenses BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('expenses', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_financial_closings_ins AFTER INSERT ON financial_closings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('financial_closings', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_financial_closings_upd AFTER UPDATE ON financial_closings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('financial_closings', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_financial_closings_del AFTER DELETE ON financial_closings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('financial_closings', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_generic_names_ins AFTER INSERT ON generic_names BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('generic_names', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_generic_names_upd AFTER UPDATE ON generic_names BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('generic_names', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_generic_names_del AFTER DELETE ON generic_names BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('generic_names', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_adr_reports_ins AFTER INSERT ON hospital_adr_reports BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_adr_reports', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_adr_reports_upd AFTER UPDATE ON hospital_adr_reports BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_adr_reports', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_adr_reports_del AFTER DELETE ON hospital_adr_reports BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_adr_reports', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_appraisals_ins AFTER INSERT ON hospital_appraisals BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_appraisals', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_appraisals_upd AFTER UPDATE ON hospital_appraisals BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_appraisals', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_appraisals_del AFTER DELETE ON hospital_appraisals BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_appraisals', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_crossmatches_ins AFTER INSERT ON hospital_bb_crossmatches BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_crossmatches', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_crossmatches_upd AFTER UPDATE ON hospital_bb_crossmatches BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_crossmatches', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_crossmatches_del AFTER DELETE ON hospital_bb_crossmatches BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_crossmatches', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_donations_ins AFTER INSERT ON hospital_bb_donations BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_donations', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_donations_upd AFTER UPDATE ON hospital_bb_donations BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_donations', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_donations_del AFTER DELETE ON hospital_bb_donations BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_donations', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_donors_ins AFTER INSERT ON hospital_bb_donors BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_donors', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_donors_upd AFTER UPDATE ON hospital_bb_donors BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_donors', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_donors_del AFTER DELETE ON hospital_bb_donors BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_donors', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_issues_ins AFTER INSERT ON hospital_bb_issues BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_issues', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_issues_upd AFTER UPDATE ON hospital_bb_issues BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_issues', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_issues_del AFTER DELETE ON hospital_bb_issues BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_issues', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_reactions_ins AFTER INSERT ON hospital_bb_reactions BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_reactions', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_reactions_upd AFTER UPDATE ON hospital_bb_reactions BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_reactions', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_reactions_del AFTER DELETE ON hospital_bb_reactions BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_reactions', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_requests_ins AFTER INSERT ON hospital_bb_requests BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_requests', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_requests_upd AFTER UPDATE ON hospital_bb_requests BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_requests', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_requests_del AFTER DELETE ON hospital_bb_requests BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_requests', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_units_ins AFTER INSERT ON hospital_bb_units BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_units', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_units_upd AFTER UPDATE ON hospital_bb_units BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_units', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_bb_units_del AFTER DELETE ON hospital_bb_units BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_bb_units', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_capa_ins AFTER INSERT ON hospital_capa BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_capa', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_capa_upd AFTER UPDATE ON hospital_capa BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_capa', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_capa_del AFTER DELETE ON hospital_capa BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_capa', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_cash_closings_ins AFTER INSERT ON hospital_cash_closings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_cash_closings', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_cash_closings_upd AFTER UPDATE ON hospital_cash_closings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_cash_closings', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_cash_closings_del AFTER DELETE ON hospital_cash_closings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_cash_closings', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_cd_register_ins AFTER INSERT ON hospital_cd_register BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_cd_register', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_cd_register_upd AFTER UPDATE ON hospital_cd_register BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_cd_register', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_cd_register_del AFTER DELETE ON hospital_cd_register BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_cd_register', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_charges_ins AFTER INSERT ON hospital_charges BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_charges', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_charges_upd AFTER UPDATE ON hospital_charges BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_charges', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_charges_del AFTER DELETE ON hospital_charges BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_charges', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_checklist_entries_ins AFTER INSERT ON hospital_checklist_entries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_checklist_entries', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_checklist_entries_upd AFTER UPDATE ON hospital_checklist_entries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_checklist_entries', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_checklist_entries_del AFTER DELETE ON hospital_checklist_entries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_checklist_entries', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_collection_centers_ins AFTER INSERT ON hospital_collection_centers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_collection_centers', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_collection_centers_upd AFTER UPDATE ON hospital_collection_centers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_collection_centers', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_collection_centers_del AFTER DELETE ON hospital_collection_centers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_collection_centers', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_complaints_ins AFTER INSERT ON hospital_complaints BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_complaints', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_complaints_upd AFTER UPDATE ON hospital_complaints BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_complaints', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_complaints_del AFTER DELETE ON hospital_complaints BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_complaints', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_critical_alerts_ins AFTER INSERT ON hospital_critical_alerts BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_critical_alerts', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_critical_alerts_upd AFTER UPDATE ON hospital_critical_alerts BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_critical_alerts', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_critical_alerts_del AFTER DELETE ON hospital_critical_alerts BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_critical_alerts', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_departments_ins AFTER INSERT ON hospital_departments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_departments', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_departments_upd AFTER UPDATE ON hospital_departments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_departments', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_departments_del AFTER DELETE ON hospital_departments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_departments', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_documents_ins AFTER INSERT ON hospital_documents BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_documents', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_documents_upd AFTER UPDATE ON hospital_documents BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_documents', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_documents_del AFTER DELETE ON hospital_documents BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_documents', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_drills_ins AFTER INSERT ON hospital_drills BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_drills', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_drills_upd AFTER UPDATE ON hospital_drills BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_drills', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_drills_del AFTER DELETE ON hospital_drills BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_drills', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_duty_roster_ins AFTER INSERT ON hospital_duty_roster BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_duty_roster', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_duty_roster_upd AFTER UPDATE ON hospital_duty_roster BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_duty_roster', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_duty_roster_del AFTER DELETE ON hospital_duty_roster BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_duty_roster', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_episodes_ins AFTER INSERT ON hospital_episodes BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_episodes', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_episodes_upd AFTER UPDATE ON hospital_episodes BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_episodes', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_episodes_del AFTER DELETE ON hospital_episodes BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_episodes', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_equipment_ins AFTER INSERT ON hospital_equipment BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_equipment', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_equipment_upd AFTER UPDATE ON hospital_equipment BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_equipment', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_equipment_del AFTER DELETE ON hospital_equipment BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_equipment', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_equipment_logs_ins AFTER INSERT ON hospital_equipment_logs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_equipment_logs', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_equipment_logs_upd AFTER UPDATE ON hospital_equipment_logs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_equipment_logs', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_equipment_logs_del AFTER DELETE ON hospital_equipment_logs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_equipment_logs', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_er_triage_ins AFTER INSERT ON hospital_er_triage BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_er_triage', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_er_triage_upd AFTER UPDATE ON hospital_er_triage BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_er_triage', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_er_triage_del AFTER DELETE ON hospital_er_triage BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_er_triage', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_form_records_ins AFTER INSERT ON hospital_form_records BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_form_records', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_form_records_upd AFTER UPDATE ON hospital_form_records BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_form_records', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_form_records_del AFTER DELETE ON hospital_form_records BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_form_records', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_form_revisions_ins AFTER INSERT ON hospital_form_revisions BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_form_revisions', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_form_revisions_upd AFTER UPDATE ON hospital_form_revisions BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_form_revisions', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_form_revisions_del AFTER DELETE ON hospital_form_revisions BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_form_revisions', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_formulary_ins AFTER INSERT ON hospital_formulary BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_formulary', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_formulary_upd AFTER UPDATE ON hospital_formulary BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_formulary', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_formulary_del AFTER DELETE ON hospital_formulary BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_formulary', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_fridge_logs_ins AFTER INSERT ON hospital_fridge_logs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_fridge_logs', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_fridge_logs_upd AFTER UPDATE ON hospital_fridge_logs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_fridge_logs', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_fridge_logs_del AFTER DELETE ON hospital_fridge_logs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_fridge_logs', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_hh_observations_ins AFTER INSERT ON hospital_hh_observations BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_hh_observations', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_hh_observations_upd AFTER UPDATE ON hospital_hh_observations BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_hh_observations', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_hh_observations_del AFTER DELETE ON hospital_hh_observations BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_hh_observations', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_hh_sessions_ins AFTER INSERT ON hospital_hh_sessions BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_hh_sessions', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_hh_sessions_upd AFTER UPDATE ON hospital_hh_sessions BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_hh_sessions', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_hh_sessions_del AFTER DELETE ON hospital_hh_sessions BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_hh_sessions', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_imaging_orders_ins AFTER INSERT ON hospital_imaging_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_imaging_orders', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_imaging_orders_upd AFTER UPDATE ON hospital_imaging_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_imaging_orders', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_imaging_orders_del AFTER DELETE ON hospital_imaging_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_imaging_orders', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_incidents_ins AFTER INSERT ON hospital_incidents BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_incidents', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_incidents_upd AFTER UPDATE ON hospital_incidents BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_incidents', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_incidents_del AFTER DELETE ON hospital_incidents BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_incidents', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_lab_orders_ins AFTER INSERT ON hospital_lab_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_lab_orders', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_lab_orders_upd AFTER UPDATE ON hospital_lab_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_lab_orders', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_lab_orders_del AFTER DELETE ON hospital_lab_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_lab_orders', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_lab_report_log_ins AFTER INSERT ON hospital_lab_report_log BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_lab_report_log', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_lab_report_log_upd AFTER UPDATE ON hospital_lab_report_log BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_lab_report_log', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_lab_report_log_del AFTER DELETE ON hospital_lab_report_log BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_lab_report_log', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_lab_requests_ins AFTER INSERT ON hospital_lab_requests BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_lab_requests', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_lab_requests_upd AFTER UPDATE ON hospital_lab_requests BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_lab_requests', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_lab_requests_del AFTER DELETE ON hospital_lab_requests BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_lab_requests', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_licences_ins AFTER INSERT ON hospital_licences BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_licences', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_licences_upd AFTER UPDATE ON hospital_licences BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_licences', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_licences_del AFTER DELETE ON hospital_licences BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_licences', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_mar_entries_ins AFTER INSERT ON hospital_mar_entries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_mar_entries', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_mar_entries_upd AFTER UPDATE ON hospital_mar_entries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_mar_entries', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_mar_entries_del AFTER DELETE ON hospital_mar_entries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_mar_entries', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_mlc_cases_ins AFTER INSERT ON hospital_mlc_cases BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_mlc_cases', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_mlc_cases_upd AFTER UPDATE ON hospital_mlc_cases BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_mlc_cases', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_mlc_cases_del AFTER DELETE ON hospital_mlc_cases BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_mlc_cases', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_patients_ins AFTER INSERT ON hospital_patients BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_patients', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_patients_upd AFTER UPDATE ON hospital_patients BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_patients', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_patients_del AFTER DELETE ON hospital_patients BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_patients', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_payments_ins AFTER INSERT ON hospital_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_payments', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_payments_upd AFTER UPDATE ON hospital_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_payments', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_payments_del AFTER DELETE ON hospital_payments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_payments', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_record_releases_ins AFTER INSERT ON hospital_record_releases BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_record_releases', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_record_releases_upd AFTER UPDATE ON hospital_record_releases BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_record_releases', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_record_releases_del AFTER DELETE ON hospital_record_releases BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_record_releases', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_rx_items_ins AFTER INSERT ON hospital_rx_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_rx_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_rx_items_upd AFTER UPDATE ON hospital_rx_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_rx_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_rx_items_del AFTER DELETE ON hospital_rx_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_rx_items', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_services_ins AFTER INSERT ON hospital_services BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_services', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_services_upd AFTER UPDATE ON hospital_services BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_services', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_services_del AFTER DELETE ON hospital_services BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_services', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_staff_credentials_ins AFTER INSERT ON hospital_staff_credentials BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_staff_credentials', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_staff_credentials_upd AFTER UPDATE ON hospital_staff_credentials BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_staff_credentials', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_staff_credentials_del AFTER DELETE ON hospital_staff_credentials BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_staff_credentials', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_staff_training_ins AFTER INSERT ON hospital_staff_training BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_staff_training', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_staff_training_upd AFTER UPDATE ON hospital_staff_training BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_staff_training', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_staff_training_del AFTER DELETE ON hospital_staff_training BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_staff_training', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_steril_cycles_ins AFTER INSERT ON hospital_steril_cycles BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_steril_cycles', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_steril_cycles_upd AFTER UPDATE ON hospital_steril_cycles BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_steril_cycles', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_steril_cycles_del AFTER DELETE ON hospital_steril_cycles BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_steril_cycles', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_steril_equipment_ins AFTER INSERT ON hospital_steril_equipment BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_steril_equipment', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_steril_equipment_upd AFTER UPDATE ON hospital_steril_equipment BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_steril_equipment', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_steril_equipment_del AFTER DELETE ON hospital_steril_equipment BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_steril_equipment', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_steril_items_ins AFTER INSERT ON hospital_steril_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_steril_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_steril_items_upd AFTER UPDATE ON hospital_steril_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_steril_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_steril_items_del AFTER DELETE ON hospital_steril_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_steril_items', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_steril_usage_ins AFTER INSERT ON hospital_steril_usage BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_steril_usage', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_steril_usage_upd AFTER UPDATE ON hospital_steril_usage BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_steril_usage', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_steril_usage_del AFTER DELETE ON hospital_steril_usage BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_steril_usage', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_surgery_bookings_ins AFTER INSERT ON hospital_surgery_bookings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_surgery_bookings', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_surgery_bookings_upd AFTER UPDATE ON hospital_surgery_bookings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_surgery_bookings', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_surgery_bookings_del AFTER DELETE ON hospital_surgery_bookings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_surgery_bookings', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_vitals_ins AFTER INSERT ON hospital_vitals BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_vitals', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_vitals_upd AFTER UPDATE ON hospital_vitals BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_vitals', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_hospital_vitals_del AFTER DELETE ON hospital_vitals BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('hospital_vitals', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_invoice_items_ins AFTER INSERT ON invoice_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('invoice_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_invoice_items_upd AFTER UPDATE ON invoice_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('invoice_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_invoice_items_del AFTER DELETE ON invoice_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('invoice_items', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_invoices_ins AFTER INSERT ON invoices BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('invoices', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_invoices_upd AFTER UPDATE ON invoices BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('invoices', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_invoices_del AFTER DELETE ON invoices BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('invoices', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_lab_visits_ins AFTER INSERT ON lab_visits BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('lab_visits', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_lab_visits_upd AFTER UPDATE ON lab_visits BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('lab_visits', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_lab_visits_del AFTER DELETE ON lab_visits BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('lab_visits', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_ledger_adjustments_ins AFTER INSERT ON ledger_adjustments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('ledger_adjustments', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_ledger_adjustments_upd AFTER UPDATE ON ledger_adjustments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('ledger_adjustments', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_ledger_adjustments_del AFTER DELETE ON ledger_adjustments BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('ledger_adjustments', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_mobile_imei_units_ins AFTER INSERT ON mobile_imei_units BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('mobile_imei_units', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_mobile_imei_units_upd AFTER UPDATE ON mobile_imei_units BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('mobile_imei_units', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_mobile_imei_units_del AFTER DELETE ON mobile_imei_units BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('mobile_imei_units', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_order_items_ins AFTER INSERT ON order_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('order_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_order_items_upd AFTER UPDATE ON order_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('order_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_order_items_del AFTER DELETE ON order_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('order_items', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_orders_ins AFTER INSERT ON orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('orders', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_orders_upd AFTER UPDATE ON orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('orders', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_orders_del AFTER DELETE ON orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('orders', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_price_list_ins AFTER INSERT ON price_list BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('price_list', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_price_list_upd AFTER UPDATE ON price_list BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('price_list', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_price_list_del AFTER DELETE ON price_list BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('price_list', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_product_batch_expiry_changes_ins AFTER INSERT ON product_batch_expiry_changes BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('product_batch_expiry_changes', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_product_batch_expiry_changes_upd AFTER UPDATE ON product_batch_expiry_changes BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('product_batch_expiry_changes', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_product_batch_expiry_changes_del AFTER DELETE ON product_batch_expiry_changes BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('product_batch_expiry_changes', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_product_batches_ins AFTER INSERT ON product_batches BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('product_batches', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_product_batches_upd AFTER UPDATE ON product_batches BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('product_batches', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_product_batches_del AFTER DELETE ON product_batches BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('product_batches', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_product_suppliers_ins AFTER INSERT ON product_suppliers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('product_suppliers', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_product_suppliers_upd AFTER UPDATE ON product_suppliers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('product_suppliers', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_product_suppliers_del AFTER DELETE ON product_suppliers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('product_suppliers', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_products_ins AFTER INSERT ON products BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('products', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_products_upd AFTER UPDATE ON products BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('products', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_products_del AFTER DELETE ON products BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('products', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_purchase_drafts_ins AFTER INSERT ON purchase_drafts BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('purchase_drafts', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_purchase_drafts_upd AFTER UPDATE ON purchase_drafts BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('purchase_drafts', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_purchase_drafts_del AFTER DELETE ON purchase_drafts BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('purchase_drafts', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_purchase_items_ins AFTER INSERT ON purchase_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('purchase_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_purchase_items_upd AFTER UPDATE ON purchase_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('purchase_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_purchase_items_del AFTER DELETE ON purchase_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('purchase_items', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_purchases_ins AFTER INSERT ON purchases BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('purchases', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_purchases_upd AFTER UPDATE ON purchases BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('purchases', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_purchases_del AFTER DELETE ON purchases BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('purchases', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_radiology_dicom_events_ins AFTER INSERT ON radiology_dicom_events BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('radiology_dicom_events', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_radiology_dicom_events_upd AFTER UPDATE ON radiology_dicom_events BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('radiology_dicom_events', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_radiology_dicom_events_del AFTER DELETE ON radiology_dicom_events BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('radiology_dicom_events', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_radiology_machines_ins AFTER INSERT ON radiology_machines BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('radiology_machines', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_radiology_machines_upd AFTER UPDATE ON radiology_machines BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('radiology_machines', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_radiology_machines_del AFTER DELETE ON radiology_machines BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('radiology_machines', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_radiology_modalities_ins AFTER INSERT ON radiology_modalities BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('radiology_modalities', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_radiology_modalities_upd AFTER UPDATE ON radiology_modalities BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('radiology_modalities', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_radiology_modalities_del AFTER DELETE ON radiology_modalities BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('radiology_modalities', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_radiology_pacs_ins AFTER INSERT ON radiology_pacs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('radiology_pacs', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_radiology_pacs_upd AFTER UPDATE ON radiology_pacs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('radiology_pacs', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_radiology_pacs_del AFTER DELETE ON radiology_pacs BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('radiology_pacs', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_radiology_templates_ins AFTER INSERT ON radiology_templates BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('radiology_templates', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_radiology_templates_upd AFTER UPDATE ON radiology_templates BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('radiology_templates', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_radiology_templates_del AFTER DELETE ON radiology_templates BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('radiology_templates', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_audit_ins AFTER INSERT ON rest_audit BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_audit', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_audit_upd AFTER UPDATE ON rest_audit BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_audit', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_audit_del AFTER DELETE ON rest_audit BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_audit', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_categories_ins AFTER INSERT ON rest_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_categories', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_categories_upd AFTER UPDATE ON rest_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_categories', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_categories_del AFTER DELETE ON rest_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_categories', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_deals_ins AFTER INSERT ON rest_deals BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_deals', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_deals_upd AFTER UPDATE ON rest_deals BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_deals', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_deals_del AFTER DELETE ON rest_deals BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_deals', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_ingredients_ins AFTER INSERT ON rest_ingredients BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_ingredients', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_ingredients_upd AFTER UPDATE ON rest_ingredients BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_ingredients', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_ingredients_del AFTER DELETE ON rest_ingredients BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_ingredients', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_kots_ins AFTER INSERT ON rest_kots BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_kots', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_kots_upd AFTER UPDATE ON rest_kots BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_kots', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_kots_del AFTER DELETE ON rest_kots BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_kots', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_menu_items_ins AFTER INSERT ON rest_menu_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_menu_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_menu_items_upd AFTER UPDATE ON rest_menu_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_menu_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_menu_items_del AFTER DELETE ON rest_menu_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_menu_items', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_offers_ins AFTER INSERT ON rest_offers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_offers', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_offers_upd AFTER UPDATE ON rest_offers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_offers', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_offers_del AFTER DELETE ON rest_offers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_offers', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_order_items_ins AFTER INSERT ON rest_order_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_order_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_order_items_upd AFTER UPDATE ON rest_order_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_order_items', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_order_items_del AFTER DELETE ON rest_order_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_order_items', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_orders_ins AFTER INSERT ON rest_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_orders', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_orders_upd AFTER UPDATE ON rest_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_orders', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_orders_del AFTER DELETE ON rest_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_orders', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_pra_submissions_ins AFTER INSERT ON rest_pra_submissions BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_pra_submissions', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_pra_submissions_upd AFTER UPDATE ON rest_pra_submissions BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_pra_submissions', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_pra_submissions_del AFTER DELETE ON rest_pra_submissions BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_pra_submissions', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_recipe_lines_ins AFTER INSERT ON rest_recipe_lines BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_recipe_lines', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_recipe_lines_upd AFTER UPDATE ON rest_recipe_lines BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_recipe_lines', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_recipe_lines_del AFTER DELETE ON rest_recipe_lines BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_recipe_lines', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_stock_moves_ins AFTER INSERT ON rest_stock_moves BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_stock_moves', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_stock_moves_upd AFTER UPDATE ON rest_stock_moves BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_stock_moves', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_stock_moves_del AFTER DELETE ON rest_stock_moves BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_stock_moves', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_tables_ins AFTER INSERT ON rest_tables BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_tables', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_tables_upd AFTER UPDATE ON rest_tables BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_tables', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_rest_tables_del AFTER DELETE ON rest_tables BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('rest_tables', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_revenue_categories_ins AFTER INSERT ON revenue_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('revenue_categories', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_revenue_categories_upd AFTER UPDATE ON revenue_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('revenue_categories', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_revenue_categories_del AFTER DELETE ON revenue_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('revenue_categories', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_revenues_ins AFTER INSERT ON revenues BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('revenues', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_revenues_upd AFTER UPDATE ON revenues BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('revenues', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_revenues_del AFTER DELETE ON revenues BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('revenues', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_salaries_ins AFTER INSERT ON salaries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('salaries', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_salaries_upd AFTER UPDATE ON salaries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('salaries', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_salaries_del AFTER DELETE ON salaries BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('salaries', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_salesmen_ins AFTER INSERT ON salesmen BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('salesmen', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_salesmen_upd AFTER UPDATE ON salesmen BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('salesmen', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_salesmen_del AFTER DELETE ON salesmen BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('salesmen', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_settings_ins AFTER INSERT ON settings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('settings', NEW.key, substr(NEW.key, 1, instr(NEW.key, '::') - 1), NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_settings_upd AFTER UPDATE ON settings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('settings', NEW.key, substr(NEW.key, 1, instr(NEW.key, '::') - 1), NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_settings_del AFTER DELETE ON settings BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('settings', OLD.key, substr(OLD.key, 1, instr(OLD.key, '::') - 1), NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_staff_ins AFTER INSERT ON staff BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('staff', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_staff_upd AFTER UPDATE ON staff BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('staff', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_staff_del AFTER DELETE ON staff BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('staff', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_sub_categories_ins AFTER INSERT ON sub_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('sub_categories', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_sub_categories_upd AFTER UPDATE ON sub_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('sub_categories', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_sub_categories_del AFTER DELETE ON sub_categories BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('sub_categories', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_suppliers_ins AFTER INSERT ON suppliers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('suppliers', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_suppliers_upd AFTER UPDATE ON suppliers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('suppliers', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_suppliers_del AFTER DELETE ON suppliers BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('suppliers', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_tasks_ins AFTER INSERT ON tasks BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('tasks', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_tasks_upd AFTER UPDATE ON tasks BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('tasks', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_tasks_del AFTER DELETE ON tasks BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('tasks', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_tenants_ins AFTER INSERT ON tenants BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('tenants', NEW.id, NEW.id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_tenants_upd AFTER UPDATE ON tenants BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('tenants', NEW.id, NEW.id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_tenants_del AFTER DELETE ON tenants BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('tenants', OLD.id, OLD.id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_uoms_ins AFTER INSERT ON uoms BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('uoms', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_uoms_upd AFTER UPDATE ON uoms BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('uoms', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_uoms_del AFTER DELETE ON uoms BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('uoms', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_users_ins AFTER INSERT ON users BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('users', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_users_upd AFTER UPDATE ON users BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('users', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_users_del AFTER DELETE ON users BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('users', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_web_order_events_ins AFTER INSERT ON web_order_events BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('web_order_events', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_web_order_events_upd AFTER UPDATE ON web_order_events BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('web_order_events', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_web_order_events_del AFTER DELETE ON web_order_events BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('web_order_events', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_web_order_items_ins AFTER INSERT ON web_order_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('web_order_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_web_order_items_upd AFTER UPDATE ON web_order_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('web_order_items', NEW.id, NEW.tenant_id, NULL, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_web_order_items_del AFTER DELETE ON web_order_items BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('web_order_items', OLD.id, OLD.tenant_id, NULL, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_web_orders_ins AFTER INSERT ON web_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('web_orders', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_web_orders_upd AFTER UPDATE ON web_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('web_orders', NEW.id, NEW.tenant_id, NEW.branch_id, 'u', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_dc_web_orders_del AFTER DELETE ON web_orders BEGIN
        INSERT INTO data_changes (tbl, row_id, tenant_id, branch_id, op, changed_at) VALUES ('web_orders', OLD.id, OLD.tenant_id, OLD.branch_id, 'd', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    "#
}

fn schema_sql_v87() -> &'static str {
    r#"
    -- Offline Tenants (Super Admin): installations of the standalone desktop
    -- editions (Mavin Pharmacy Offline) and every license issued to them.
    -- Server only (the browser's SQL never reaches offline_* tables).
    CREATE TABLE IF NOT EXISTS offline_tenants (
        id TEXT PRIMARY KEY,
        installation_id TEXT NOT NULL UNIQUE,
        category TEXT NOT NULL,
        name TEXT NOT NULL,
        owner_name TEXT,
        phone TEXT,
        email TEXT,
        city TEXT,
        address TEXT,
        notes TEXT,
        app_version TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS offline_licenses (
        id TEXT PRIMARY KEY,
        offline_tenant_id TEXT NOT NULL,
        installation_id TEXT NOT NULL,
        license_id TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        licensee TEXT NOT NULL,
        issued_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        license_text TEXT NOT NULL,
        request_code TEXT,
        issued_by TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_offline_licenses_tenant ON offline_licenses (offline_tenant_id, issued_at);
    "#
}

fn schema_sql_v86() -> &'static str {
    r#"
    -- FBR sandbox scenario testing (Super Admin > FBR Integration > Scenario Testing).
    -- Sandbox only, kept apart from real invoices, stock and accounts.
    -- A session: one round of testing for a business, with the Business Nature
    -- and Sector chosen as on the FBR portal (JSON arrays).
    CREATE TABLE IF NOT EXISTS fbr_test_sessions (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        initiated_by TEXT,
        business_natures TEXT NOT NULL,
        sectors TEXT NOT NULL,
        environment TEXT NOT NULL DEFAULT 'sandbox' CHECK (environment = 'sandbox'),
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        completed_at TEXT,
        updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_fbr_test_sessions_tenant ON fbr_test_sessions (tenant_id, started_at);
    -- One row per scenario in a session (SN001 ...), with its latest state.
    CREATE TABLE IF NOT EXISTS fbr_scenario_tests (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        scenario_code TEXT NOT NULL,
        verified INTEGER NOT NULL DEFAULT 0,
        product_id TEXT,
        buyer_json TEXT,
        status TEXT NOT NULL,
        validation_status TEXT,
        submission_status TEXT,
        fbr_invoice_no TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        last_attempt_at TEXT,
        portal_confirmed_at TEXT,
        portal_confirmed_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_fbr_scenario_tests_code ON fbr_scenario_tests (session_id, scenario_code);
    -- Every attempt, kept: the invoice JSON sent (never a token) and FBR's answers.
    -- state: running, local_failed, fbr_invalid, passed, rejected, uncertain,
    -- not_received (resolved: FBR does not have it), error (nothing was posted).
    CREATE TABLE IF NOT EXISTS fbr_scenario_attempts (
        id TEXT PRIMARY KEY,
        scenario_test_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        attempt_no INTEGER NOT NULL,
        route TEXT NOT NULL,
        stage TEXT NOT NULL,
        state TEXT NOT NULL,
        payload_json TEXT,
        payload_hash TEXT,
        validation_http INTEGER,
        validation_excerpt TEXT,
        submission_http INTEGER,
        response_excerpt TEXT,
        fbr_invoice_no TEXT,
        error TEXT,
        resolved_by TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    -- One attempt in flight (or unclear) per scenario: a second click cannot post it twice.
    CREATE UNIQUE INDEX IF NOT EXISTS ux_fbr_scenario_attempts_live ON fbr_scenario_attempts (scenario_test_id) WHERE state IN ('running', 'uncertain');
    -- One scenario of a business sent at a time (they run one after the other).
    CREATE UNIQUE INDEX IF NOT EXISTS ux_fbr_scenario_attempts_tenant_running ON fbr_scenario_attempts (tenant_id) WHERE state = 'running';
    CREATE INDEX IF NOT EXISTS idx_fbr_scenario_attempts_test ON fbr_scenario_attempts (scenario_test_id, attempt_no);
    "#
}

fn schema_sql_v85() -> &'static str {
    r#"
    -- FBR Digital Invoicing through MAVIN's server (and its FBR gateway).
    -- Tokens per business, encrypted by the server (never readable by browsers).
    CREATE TABLE IF NOT EXISTS fbr_credentials (
        tenant_id TEXT PRIMARY KEY,
        sandbox_token_enc TEXT,
        production_token_enc TEXT,
        sandbox_hint TEXT,
        production_hint TEXT,
        updated_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    -- One row per attempt to send a document to FBR, recorded BEFORE sending.
    -- status: pending (being sent), accepted, rejected (FBR said no: may be
    -- sent again), uncertain (no clear answer: FBR may have it; never sent
    -- again until a person resolves it), not_received (resolved: FBR does not
    -- have it, may be sent again).
    CREATE TABLE IF NOT EXISTS fbr_submissions (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        branch_id TEXT,
        doc_type TEXT NOT NULL,
        doc_id TEXT NOT NULL,
        environment TEXT NOT NULL,
        route TEXT NOT NULL,
        status TEXT NOT NULL,
        payload_hash TEXT,
        fbr_invoice_no TEXT,
        http_status INTEGER,
        error TEXT,
        response_excerpt TEXT,
        resolution TEXT,
        resolved_by TEXT,
        resolved_at TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    -- At most one live attempt (being sent, unclear, or accepted) per document and environment.
    CREATE UNIQUE INDEX IF NOT EXISTS ux_fbr_submissions_live ON fbr_submissions (tenant_id, doc_type, doc_id, environment) WHERE status IN ('pending', 'uncertain', 'accepted');
    CREATE INDEX IF NOT EXISTS idx_fbr_submissions_tenant ON fbr_submissions (tenant_id, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_fbr_submissions_doc ON fbr_submissions (tenant_id, doc_type, doc_id);
    "#
}

fn schema_sql_v84() -> &'static str {
    r#"
    -- Offline desktop: its copy of recent sales, purchases and cash asks
    -- "what changed since ...?" every few minutes. These indexes answer that
    -- from the changed rows only, not by reading the whole branch.
    CREATE INDEX IF NOT EXISTS idx_invoices_branch_updated ON invoices (tenant_id, branch_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_invoice_items_tenant_updated ON invoice_items (tenant_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_purchases_branch_updated ON purchases (tenant_id, branch_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_purchase_items_tenant_updated ON purchase_items (tenant_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_expenses_branch_updated ON expenses (tenant_id, branch_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_cash_register_entries_branch_updated ON cash_register_entries (tenant_id, branch_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_ledger_adjustments_branch_updated ON ledger_adjustments (tenant_id, branch_id, updated_at);
    "#
}

fn schema_sql_v83() -> &'static str {
    r#"
    -- Extra discount: switched on per customer by the owner (or staff allowed
    -- to); on the customer's invoice and quotation lines it comes off the
    -- already discounted price. Existing rows: off / 0.
    ALTER TABLE customers ADD COLUMN extra_discount INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE invoice_items ADD COLUMN extra_disc_pct REAL NOT NULL DEFAULT 0;
    "#
}

fn schema_sql_v82() -> &'static str {
    r#"
    -- Purchases: extra discount % per product line (on the supplier's rate,
    -- before sales tax and withholding tax). Existing lines: 0.
    ALTER TABLE purchase_items ADD COLUMN disc_pct REAL NOT NULL DEFAULT 0;
    "#
}

fn schema_sql_v81() -> &'static str {
    r#"
    -- Offline desktop (pilot): approved checkout devices, the operations they
    -- send (exactly once by op_id), stock exceptions to reconcile, and a
    -- server-side change sequence the devices pull from (no device clocks).
    CREATE TABLE IF NOT EXISTS offline_devices (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        name TEXT NOT NULL,
        device_code TEXT NOT NULL,
        secret_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        allowed_users TEXT NOT NULL DEFAULT '[]',
        modules TEXT NOT NULL DEFAULT '["sale.cash"]',
        max_offline_hours INTEGER NOT NULL DEFAULT 72,
        registered_by TEXT,
        registered_at TEXT NOT NULL,
        revoked_at TEXT,
        revoked_by TEXT,
        revoke_reason TEXT,
        last_seen_at TEXT,
        last_sync_at TEXT,
        last_pending INTEGER,
        last_failed INTEGER,
        app_version TEXT,
        protocol INTEGER,
        next_receipt_no INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_offline_devices_code ON offline_devices (tenant_id, device_code);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_offline_devices_branch_active ON offline_devices (tenant_id, branch_id) WHERE status = 'active';
    CREATE TABLE IF NOT EXISTS offline_ops (
        op_id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        user_id TEXT,
        kind TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        schema_version INTEGER NOT NULL,
        depends_on TEXT,
        payload TEXT NOT NULL,
        occurred_at TEXT,
        received_at TEXT NOT NULL,
        status TEXT NOT NULL,
        result TEXT,
        error TEXT,
        applied_seq INTEGER,
        decided_by TEXT,
        decided_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_offline_ops_device ON offline_ops (tenant_id, device_id, received_at);
    CREATE INDEX IF NOT EXISTS idx_offline_ops_status ON offline_ops (tenant_id, status);
    CREATE TABLE IF NOT EXISTS offline_exceptions (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        op_id TEXT NOT NULL,
        invoice_id TEXT,
        product_id TEXT,
        batch_id TEXT,
        kind TEXT NOT NULL,
        qty REAL,
        detail TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        resolution TEXT,
        resolved_by TEXT,
        resolved_at TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_offline_exceptions_tenant ON offline_exceptions (tenant_id, status);
    CREATE TABLE IF NOT EXISTS offline_changes (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        tbl TEXT NOT NULL,
        row_id TEXT NOT NULL,
        tenant_id TEXT,
        branch_id TEXT,
        changed_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_offline_changes_tenant ON offline_changes (tenant_id, seq);
    ALTER TABLE invoices ADD COLUMN offline_ref TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_invoices_offline_ref ON invoices (tenant_id, offline_ref) WHERE offline_ref IS NOT NULL;
    CREATE TRIGGER IF NOT EXISTS trg_offline_chg_batches_ins AFTER INSERT ON product_batches BEGIN
        INSERT INTO offline_changes (tbl, row_id, tenant_id, branch_id, changed_at) VALUES ('product_batches', NEW.id, NEW.tenant_id, NEW.branch_id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_offline_chg_batches_upd AFTER UPDATE ON product_batches BEGIN
        INSERT INTO offline_changes (tbl, row_id, tenant_id, branch_id, changed_at) VALUES ('product_batches', NEW.id, NEW.tenant_id, NEW.branch_id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_offline_chg_products_ins AFTER INSERT ON products BEGIN
        INSERT INTO offline_changes (tbl, row_id, tenant_id, branch_id, changed_at) VALUES ('products', NEW.id, NEW.tenant_id, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_offline_chg_products_upd AFTER UPDATE ON products BEGIN
        INSERT INTO offline_changes (tbl, row_id, tenant_id, branch_id, changed_at) VALUES ('products', NEW.id, NEW.tenant_id, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_offline_chg_prices_ins AFTER INSERT ON price_list BEGIN
        INSERT INTO offline_changes (tbl, row_id, tenant_id, branch_id, changed_at) VALUES ('price_list', NEW.id, NEW.tenant_id, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_offline_chg_prices_upd AFTER UPDATE ON price_list BEGIN
        INSERT INTO offline_changes (tbl, row_id, tenant_id, branch_id, changed_at) VALUES ('price_list', NEW.id, NEW.tenant_id, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    "#
}

/// Plans for the website's pricing page (business types, grace period, add-ons
/// such as website, online store and custom domain) and the Super Admin mail
/// section (mailboxes on mavin.pk and their messages). Additions only.
fn schema_sql_v77() -> &'static str {
    r#"
    ALTER TABLE subscription_plans ADD COLUMN business_types TEXT;
    ALTER TABLE subscription_plans ADD COLUMN grace_days INTEGER NOT NULL DEFAULT 7;
    ALTER TABLE subscription_plans ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE subscription_plans ADD COLUMN tagline TEXT;
    ALTER TABLE subscription_plans ADD COLUMN features TEXT;
    ALTER TABLE subscription_plans ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE IF NOT EXISTS plan_addons (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        feature TEXT NOT NULL DEFAULT 'other',
        price REAL NOT NULL DEFAULT 0,
        billing TEXT NOT NULL DEFAULT 'monthly' CHECK (billing IN ('one_time','monthly','yearly','per_term')),
        business_types TEXT,
        is_public INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE TABLE IF NOT EXISTS mail_mailboxes (
        id TEXT PRIMARY KEY,
        address TEXT NOT NULL UNIQUE,
        display_name TEXT,
        created_at TEXT NOT NULL,
        deleted_at TEXT
    );
    INSERT OR IGNORE INTO mail_mailboxes (id, address, display_name, created_at) VALUES ('mailbox-info', 'info@mavin.pk', 'MAVIN.pk', '2026-11-07T00:00:00.000Z');
    INSERT OR IGNORE INTO mail_mailboxes (id, address, display_name, created_at) VALUES ('mailbox-security', 'security@mavin.pk', 'MAVIN.pk Security', '2026-11-07T00:00:00.000Z');
    CREATE TABLE IF NOT EXISTS mail_messages (
        id TEXT PRIMARY KEY,
        mailbox_id TEXT NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('in','out')),
        provider_id TEXT,
        message_id TEXT,
        in_reply_to TEXT,
        from_addr TEXT NOT NULL,
        to_addrs TEXT,
        cc_addrs TEXT,
        subject TEXT,
        text_body TEXT,
        html_body TEXT,
        attachments TEXT,
        read_at TEXT,
        archived_at TEXT,
        sent_by TEXT,
        created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_mail_messages_provider ON mail_messages(mailbox_id, provider_id) WHERE provider_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_mail_messages_box ON mail_messages(mailbox_id, created_at);
    "#
}

/// Website Builder and Online Store: per business website settings, pages
/// (draft and published), revisions, online listings of existing products,
/// domains, web orders (stock reserved, then billed through the POS invoice),
/// private prescription files, media, form requests and an audit log.
/// Additions only; existing tables are not changed except two plan limits.
fn schema_sql_v76() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS web_sites (
        tenant_id TEXT PRIMARY KEY,
        website_enabled INTEGER NOT NULL DEFAULT 0,
        store_enabled INTEGER NOT NULL DEFAULT 0,
        public_suspended INTEGER NOT NULL DEFAULT 0,
        builder_allowed INTEGER NOT NULL DEFAULT 1,
        custom_domain_allowed INTEGER NOT NULL DEFAULT 0,
        template TEXT,
        subdomain TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        published_at TEXT,
        settings TEXT,
        draft_settings TEXT,
        store_settings TEXT,
        max_pages INTEGER,
        max_storage_mb INTEGER,
        max_custom_domains INTEGER,
        storage_bytes INTEGER NOT NULL DEFAULT 0,
        provisioned_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_web_sites_subdomain ON web_sites(subdomain) WHERE subdomain IS NOT NULL;
    CREATE TABLE IF NOT EXISTS web_pages (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'page',
        draft TEXT NOT NULL,
        published TEXT,
        seo_title TEXT,
        seo_description TEXT,
        in_nav INTEGER NOT NULL DEFAULT 1,
        sort INTEGER NOT NULL DEFAULT 0,
        draft_updated_at TEXT,
        published_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_web_pages_slug ON web_pages(tenant_id, slug) WHERE deleted_at IS NULL;
    CREATE TABLE IF NOT EXISTS web_revisions (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        snapshot TEXT NOT NULL,
        note TEXT,
        published_by TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_web_revisions_tenant ON web_revisions(tenant_id, created_at);
    CREATE TABLE IF NOT EXISTS web_products (
        tenant_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        show_online INTEGER NOT NULL DEFAULT 0,
        allow_order INTEGER NOT NULL DEFAULT 0,
        title TEXT,
        description TEXT,
        images TEXT,
        online_price REAL,
        featured INTEGER NOT NULL DEFAULT 0,
        online_category TEXT,
        rx_required INTEGER NOT NULL DEFAULT 0,
        stock_visibility TEXT NOT NULL DEFAULT 'status',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, product_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_web_products_slug ON web_products(tenant_id, slug);
    CREATE TABLE IF NOT EXISTS web_domains (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        host TEXT NOT NULL,
        target TEXT NOT NULL CHECK (target IN ('website','store','portal')),
        is_primary INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending_verification',
        verification TEXT,
        error TEXT,
        last_checked_at TEXT,
        activated_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_web_domains_host ON web_domains(host);
    CREATE TABLE IF NOT EXISTS web_orders (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        order_no INTEGER NOT NULL,
        public_token TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        payment_method TEXT NOT NULL,
        payment_status TEXT NOT NULL DEFAULT 'unpaid',
        fulfillment TEXT NOT NULL,
        zone TEXT,
        customer_name TEXT NOT NULL,
        phone TEXT NOT NULL,
        email TEXT,
        address TEXT,
        notes TEXT,
        subtotal REAL NOT NULL,
        delivery_charge REAL NOT NULL DEFAULT 0,
        total REAL NOT NULL,
        rx_required INTEGER NOT NULL DEFAULT 0,
        rx_status TEXT,
        reserved_until TEXT,
        invoice_id TEXT,
        ip TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_web_orders_token ON web_orders(public_token);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_web_orders_idem ON web_orders(tenant_id, idempotency_key);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_web_orders_no ON web_orders(tenant_id, order_no);
    CREATE INDEX IF NOT EXISTS idx_web_orders_status ON web_orders(tenant_id, status, created_at);
    CREATE TABLE IF NOT EXISTS web_order_items (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        name TEXT NOT NULL,
        qty REAL NOT NULL,
        unit_price REAL NOT NULL,
        line_total REAL NOT NULL,
        rx_required INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_web_order_items_order ON web_order_items(order_id);
    CREATE INDEX IF NOT EXISTS idx_web_order_items_product ON web_order_items(tenant_id, product_id);
    CREATE TABLE IF NOT EXISTS web_order_events (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        note TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_web_order_events_order ON web_order_events(order_id, created_at);
    CREATE TABLE IF NOT EXISTS web_files (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        order_id TEXT,
        kind TEXT NOT NULL,
        name TEXT,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        data TEXT NOT NULL,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_web_files_order ON web_files(order_id);
    CREATE TABLE IF NOT EXISTS web_media (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        url TEXT NOT NULL,
        alt TEXT,
        bytes INTEGER NOT NULL DEFAULT 0,
        width INTEGER,
        height INTEGER,
        created_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_web_media_tenant ON web_media(tenant_id, created_at);
    CREATE TABLE IF NOT EXISTS web_requests (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        phone TEXT,
        email TEXT,
        message TEXT,
        data TEXT,
        status TEXT NOT NULL DEFAULT 'new',
        ip TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_web_requests_tenant ON web_requests(tenant_id, created_at);
    CREATE TABLE IF NOT EXISTS web_audit (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        detail TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_web_audit_tenant ON web_audit(tenant_id, created_at);
    CREATE TABLE IF NOT EXISTS web_guard (x INTEGER CHECK (x = 0));
    ALTER TABLE subscription_plans ADD COLUMN web_max_pages INTEGER;
    ALTER TABLE subscription_plans ADD COLUMN web_max_storage_mb INTEGER;
    ALTER TABLE subscription_plans ADD COLUMN web_max_custom_domains INTEGER;
    "#
}

/// Password recovery: each login can have an email and a mobile number; a
/// forgotten password is reset with a one-time code sent to the email.
/// password_changed_at ends sessions started before a reset. Only additions.
fn schema_sql_v75() -> &'static str {
    r#"
    ALTER TABLE users ADD COLUMN email TEXT;
    ALTER TABLE users ADD COLUMN mobile TEXT;
    ALTER TABLE users ADD COLUMN password_changed_at TEXT;
    CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
    CREATE INDEX IF NOT EXISTS idx_users_mobile ON users(mobile);
    CREATE TABLE IF NOT EXISTS password_resets (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        channel TEXT NOT NULL,
        code_hash TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        ip TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        used_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_password_resets_ip ON password_resets(ip, created_at);
    "#
}

/// SEO Manager phase 3: daily website visits by channel from Google
/// Analytics 4 (organic search among them). Platform table, no business data.
fn schema_sql_v74() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS seo_analytics_daily (
        id TEXT PRIMARY KEY,
        day TEXT NOT NULL,
        channel TEXT NOT NULL,
        sessions INTEGER NOT NULL DEFAULT 0,
        engaged_sessions INTEGER NOT NULL DEFAULT 0,
        key_events REAL NOT NULL DEFAULT 0,
        source TEXT NOT NULL,
        fetched_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_seo_analytics ON seo_analytics_daily(day, source, channel);
    CREATE INDEX IF NOT EXISTS idx_seo_metrics_source_day ON seo_metrics_daily(source, day);
    "#
}

/// Mavin SEO Manager (Super Admin > SEO). Platform tables only: they never
/// reference or change business (tenant) data. Jobs are read-only audits and
/// drafts; anything that changes the site waits for approval (a pull request).
fn schema_sql_v73() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS seo_settings (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_by TEXT,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS seo_jobs (
        id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 1,
        cadence TEXT NOT NULL CHECK (cadence IN ('daily','weekly','monthly')),
        lock_until TEXT,
        last_run_at TEXT,
        last_success_at TEXT,
        last_status TEXT,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS seo_job_runs (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        trigger TEXT NOT NULL CHECK (trigger IN ('schedule','manual')),
        triggered_by TEXT,
        status TEXT NOT NULL CHECK (status IN ('running','succeeded','failed','blocked','skipped')),
        attempts INTEGER NOT NULL DEFAULT 0,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        summary TEXT,
        error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_seo_job_runs_job ON seo_job_runs(job_id, started_at);
    CREATE TABLE IF NOT EXISTS seo_activity_log (
        id TEXT PRIMARY KEY,
        run_id TEXT,
        actor TEXT NOT NULL,
        level TEXT NOT NULL CHECK (level IN ('info','warn','error')),
        action TEXT NOT NULL,
        detail TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_seo_activity_created ON seo_activity_log(created_at);
    CREATE TABLE IF NOT EXISTS seo_metrics_daily (
        id TEXT PRIMARY KEY,
        day TEXT NOT NULL,
        page TEXT,
        query TEXT,
        clicks INTEGER NOT NULL DEFAULT 0,
        impressions INTEGER NOT NULL DEFAULT 0,
        ctr REAL,
        position REAL,
        source TEXT NOT NULL,
        fetched_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_seo_metrics ON seo_metrics_daily(day, source, COALESCE(page,''), COALESCE(query,''));
    CREATE TABLE IF NOT EXISTS seo_audit_findings (
        id TEXT PRIMARY KEY,
        check_id TEXT NOT NULL,
        url TEXT NOT NULL,
        severity TEXT NOT NULL CHECK (severity IN ('critical','warning','info')),
        message TEXT NOT NULL,
        evidence TEXT,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        resolved_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_seo_finding ON seo_audit_findings(check_id, url);
    CREATE TABLE IF NOT EXISTS seo_keywords (
        id TEXT PRIMARY KEY,
        keyword TEXT NOT NULL UNIQUE,
        product TEXT,
        intent TEXT,
        priority INTEGER NOT NULL DEFAULT 0,
        search_volume INTEGER,
        volume_source TEXT,
        competition TEXT,
        competition_source TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS seo_recommendations (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT,
        evidence TEXT,
        url TEXT,
        impact TEXT,
        status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','rejected','done')),
        decided_by TEXT,
        decided_at TEXT,
        decision_note TEXT,
        pr_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS seo_content_drafts (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('landing','article','meta')),
        title TEXT NOT NULL,
        target_keyword TEXT,
        target_path TEXT,
        body TEXT,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','approved','rejected','published')),
        checks TEXT,
        created_by TEXT,
        reviewed_by TEXT,
        reviewed_at TEXT,
        pr_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS seo_reports (
        id TEXT PRIMARY KEY,
        period TEXT NOT NULL UNIQUE,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
    );
    "#
}

/// Online lab reports for the diagnostic lab: each lab visit gets a random
/// token; the QR code on its receipt and report opens the verified results
/// (no login, the token is the key).
fn schema_sql_v72() -> &'static str {
    r#"
    ALTER TABLE lab_visits ADD COLUMN public_token TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_lab_visits_public_token ON lab_visits(public_token) WHERE public_token IS NOT NULL;
    "#
}

/// Queries: Contact Us and Book a Demo submissions from the public website,
/// read by the platform owner in Super Admin > Queries. submission_key is
/// unique, so a double-click or a retried request saves one query.
fn schema_sql_v71() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS site_queries (
        id TEXT PRIMARY KEY,
        submission_key TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL CHECK (kind IN ('contact','demo')),
        name TEXT NOT NULL,
        business_name TEXT,
        business_type TEXT,
        branches TEXT,
        phone TEXT,
        email TEXT,
        message TEXT,
        topic TEXT,
        status TEXT NOT NULL DEFAULT 'unread' CHECK (status IN ('unread','read')),
        read_at TEXT,
        read_by TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_site_queries_status ON site_queries(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_site_queries_created ON site_queries(created_at);
    "#
}

/// Sub Supers: software distributors who sell selected applications. A
/// distributor signs in with a users row marked platform_role = 'distributor'
/// (no business attached); customer setups wait in onboarding_requests and
/// only become a tenant, an owner login and a subscription when the platform
/// owner verifies payment and activates them. Password-setup links keep only
/// a hash of the token.
fn schema_sql_v70() -> &'static str {
    r#"
    ALTER TABLE users ADD COLUMN platform_role TEXT;
    CREATE TABLE IF NOT EXISTS sub_supers (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
        name TEXT NOT NULL,
        business_name TEXT,
        phone TEXT,
        email TEXT,
        city TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
        status_reason TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sub_super_apps (
        id TEXT PRIMARY KEY,
        sub_super_id TEXT NOT NULL REFERENCES sub_supers(id),
        app_id TEXT NOT NULL,
        granted_by TEXT,
        granted_at TEXT NOT NULL,
        revoked_by TEXT,
        revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sub_super_apps_super ON sub_super_apps(sub_super_id, app_id);
    CREATE TABLE IF NOT EXISTS onboarding_requests (
        id TEXT PRIMARY KEY,
        sub_super_id TEXT NOT NULL REFERENCES sub_supers(id),
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','under_review','returned','rejected','activated')),
        app_id TEXT,
        plan_id TEXT,
        business_name TEXT,
        owner_name TEXT,
        phone TEXT,
        email TEXT,
        city TEXT,
        address TEXT,
        ntn TEXT,
        proposed_username TEXT,
        notes TEXT,
        expected_amount REAL,
        claimed_amount REAL,
        payment_reference TEXT,
        payment_date TEXT,
        payment_status TEXT NOT NULL DEFAULT 'unverified' CHECK (payment_status IN ('unverified','verified')),
        verified_amount REAL,
        payment_verified_by TEXT,
        payment_verified_at TEXT,
        needs_owner_review INTEGER NOT NULL DEFAULT 0,
        owner_review_reason TEXT,
        return_reason TEXT,
        reject_reason TEXT,
        submitted_at TEXT,
        review_started_by TEXT,
        review_started_at TEXT,
        returned_by TEXT,
        returned_at TEXT,
        rejected_by TEXT,
        rejected_at TEXT,
        activation_key TEXT,
        activated_by TEXT,
        activated_at TEXT,
        tenant_id TEXT,
        owner_user_id TEXT,
        sale_amount REAL,
        invite_status TEXT,
        invite_issued_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_onboarding_super ON onboarding_requests(sub_super_id, status);
    CREATE INDEX IF NOT EXISTS idx_onboarding_activated ON onboarding_requests(activated_at);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_onboarding_tenant ON onboarding_requests(tenant_id) WHERE tenant_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS onboarding_events (
        id TEXT PRIMARY KEY,
        request_id TEXT,
        sub_super_id TEXT,
        actor_user_id TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        reason TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_onboarding_events_request ON onboarding_events(request_id, created_at);
    CREATE TABLE IF NOT EXISTS password_setup_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        used_at TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL
    );
    "#
}

/// Linking a clinic / hospital to a hospital pharmacy by token: the clinic
/// makes a one-time token (only its SHA-256 hash is kept), the pharmacy enters
/// it in its settings, and the verified link is then fixed (only the Super
/// Admin can undo it).
fn schema_sql_v66() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS business_link_tokens (
        id                 TEXT PRIMARY KEY,
        tenant_id          TEXT NOT NULL,
        token_hash         TEXT NOT NULL,
        status             TEXT NOT NULL DEFAULT 'pending',
        expires_at         TEXT NOT NULL,
        pharmacy_tenant_id TEXT,
        verified_at        TEXT,
        created_by         TEXT,
        created_at         TEXT NOT NULL,
        updated_at         TEXT NOT NULL,
        deleted_at         TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_business_link_token ON business_link_tokens (token_hash);
    CREATE INDEX IF NOT EXISTS ix_business_link_tokens_tenant ON business_link_tokens (tenant_id, status);
    ALTER TABLE clinic_pharmacy_link ADD COLUMN verified_at TEXT;
    ALTER TABLE clinic_pharmacy_link ADD COLUMN verified_by TEXT;
    ALTER TABLE clinic_pharmacy_link ADD COLUMN clinic_name TEXT;
    "#
}

/// Clinic lab panels: the parameters of a panel test (CBC, LFT, RFT, lipid
/// profile, electrolytes, urine R/E), JSON LabComponent[], as in the hospital lab.
fn schema_sql_v64() -> &'static str {
    r#"
    ALTER TABLE clinic_orders ADD COLUMN components TEXT;
    "#
}

/// Clinic services, lab and radiology: the clinic's own services with fees
/// (consultation, lab tests, radiology, procedures, room, nursing, medicine),
/// and what a consultation orders from them: lab tests with results,
/// radiology with reports, other services; each a line of the visit's bill.
fn schema_sql_v63() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS clinic_services (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, code TEXT, name TEXT NOT NULL, category TEXT NOT NULL,
        rate REAL NOT NULL DEFAULT 0, billing_unit TEXT, sample_type TEXT, unit TEXT, ref_range TEXT, section TEXT, modality TEXT,
        is_active INTEGER NOT NULL DEFAULT 1, notes TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_clinic_services ON clinic_services (tenant_id, category, name);
    CREATE TABLE IF NOT EXISTS clinic_orders (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, order_no TEXT NOT NULL, patient_id TEXT NOT NULL, consultation_id TEXT,
        doctor_id TEXT, service_id TEXT, kind TEXT NOT NULL, name TEXT NOT NULL, qty REAL NOT NULL DEFAULT 1, rate REAL NOT NULL DEFAULT 0,
        amount REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'ordered', priority TEXT NOT NULL DEFAULT 'routine',
        result_value TEXT, unit TEXT, ref_range TEXT, flag TEXT, findings TEXT, impression TEXT,
        reported_by TEXT, reported_at TEXT, ordered_by TEXT, ordered_at TEXT NOT NULL, notes TEXT, invoice_id TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_clinic_orders_consult ON clinic_orders (tenant_id, consultation_id);
    CREATE INDEX IF NOT EXISTS idx_clinic_orders_work ON clinic_orders (tenant_id, kind, status, ordered_at);
    CREATE INDEX IF NOT EXISTS idx_clinic_orders_invoice ON clinic_orders (tenant_id, invoice_id);
    "#
}

/// Salesman login and target: the login a salesman uses (their invoices are
/// put on them) and a monthly sales target for their progress.
fn schema_sql_v62() -> &'static str {
    r#"
    ALTER TABLE salesmen ADD COLUMN user_id TEXT;
    ALTER TABLE salesmen ADD COLUMN monthly_target REAL DEFAULT 0;
    "#
}

/// Purchase bonus: free units the supplier adds to a purchase line.
fn schema_sql_v61() -> &'static str {
    r#"
    ALTER TABLE purchase_items ADD COLUMN bonus_qty REAL DEFAULT 0;
    "#
}

/// Expiry corrections: a batch's expiry date entered by mistake can be
/// corrected a limited number of times; each correction is kept (old and new
/// date, who, when, why).
fn schema_sql_v60() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS product_batch_expiry_changes (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, batch_id TEXT NOT NULL, product_id TEXT,
        old_expiry TEXT, new_expiry TEXT NOT NULL, reason TEXT NOT NULL, changed_by TEXT, changed_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_batch_expiry_changes ON product_batch_expiry_changes (tenant_id, batch_id);
    "#
}

/// Radiology portal: modalities, machines (with the DICOM API key's hash),
/// report templates, the PACS (Orthanc) link, and the machine messages log;
/// on each imaging order the machine, the technologist's examination and the
/// images the PACS received.
fn schema_sql_v59() -> &'static str {
    r#"
    ALTER TABLE hospital_imaging_orders ADD COLUMN modality_code TEXT;
    ALTER TABLE hospital_imaging_orders ADD COLUMN clinical_history TEXT;
    ALTER TABLE hospital_imaging_orders ADD COLUMN machine_id TEXT;
    ALTER TABLE hospital_imaging_orders ADD COLUMN exam_started_at TEXT;
    ALTER TABLE hospital_imaging_orders ADD COLUMN exam_started_by_name TEXT;
    ALTER TABLE hospital_imaging_orders ADD COLUMN performed_at TEXT;
    ALTER TABLE hospital_imaging_orders ADD COLUMN performed_by_name TEXT;
    ALTER TABLE hospital_imaging_orders ADD COLUMN exam_data TEXT;
    ALTER TABLE hospital_imaging_orders ADD COLUMN acquisition_status TEXT;
    ALTER TABLE hospital_imaging_orders ADD COLUMN study_uid TEXT;
    ALTER TABLE hospital_imaging_orders ADD COLUMN series_count INTEGER;
    ALTER TABLE hospital_imaging_orders ADD COLUMN images_count INTEGER;
    ALTER TABLE hospital_imaging_orders ADD COLUMN images_received_at TEXT;
    CREATE INDEX IF NOT EXISTS idx_hosp_img_machine ON hospital_imaging_orders (tenant_id, machine_id, status);
    CREATE INDEX IF NOT EXISTS idx_hosp_img_order_no ON hospital_imaging_orders (tenant_id, order_no);
    CREATE TABLE IF NOT EXISTS radiology_modalities (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, dicom_code TEXT, universal_name TEXT,
        outsourced INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1, notes TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_radiology_modalities ON radiology_modalities (tenant_id, code);
    CREATE TABLE IF NOT EXISTS radiology_machines (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, machine_code TEXT NOT NULL, name TEXT NOT NULL, modality_code TEXT NOT NULL,
        manufacturer TEXT, model TEXT, serial_no TEXT, location TEXT, status TEXT NOT NULL DEFAULT 'active', ae_title TEXT,
        assigned_user_id TEXT, assigned_user_name TEXT, api_key_hash TEXT, api_key_hint TEXT, last_seen_at TEXT, notes TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_radiology_machines ON radiology_machines (tenant_id, modality_code);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_radiology_machine_key ON radiology_machines (api_key_hash);
    CREATE TABLE IF NOT EXISTS radiology_templates (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, modality_code TEXT, service_id TEXT,
        findings TEXT, impression TEXT, is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_radiology_templates ON radiology_templates (tenant_id, modality_code);
    CREATE TABLE IF NOT EXISTS radiology_pacs (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, orthanc_url TEXT, viewer_url TEXT, ae_title TEXT,
        dicom_host TEXT, dicom_port INTEGER, is_active INTEGER NOT NULL DEFAULT 1, notes TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_radiology_pacs ON radiology_pacs (tenant_id);
    CREATE TABLE IF NOT EXISTS radiology_dicom_events (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, machine_id TEXT, order_id TEXT, kind TEXT NOT NULL, detail TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_radiology_dicom_events ON radiology_dicom_events (tenant_id, machine_id, created_at);
    "#
}

fn schema_sql_v58() -> &'static str {
    r#"
    ALTER TABLE hospital_payments ADD COLUMN received_by TEXT;
    ALTER TABLE hospital_payments ADD COLUMN received_by_name TEXT;
    ALTER TABLE hospital_payments ADD COLUMN closing_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_hosp_payment_receiver ON hospital_payments (tenant_id, received_by, closing_id);
    CREATE TABLE IF NOT EXISTS hospital_cash_closings (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, closing_no TEXT NOT NULL, user_id TEXT NOT NULL, user_name TEXT NOT NULL,
        desk TEXT, from_at TEXT, to_at TEXT NOT NULL, payments_count INTEGER NOT NULL DEFAULT 0,
        cash REAL NOT NULL DEFAULT 0, card REAL NOT NULL DEFAULT 0, online REAL NOT NULL DEFAULT 0, bank REAL NOT NULL DEFAULT 0,
        refunds REAL NOT NULL DEFAULT 0, net_total REAL NOT NULL DEFAULT 0, counted_cash REAL NOT NULL DEFAULT 0, difference REAL NOT NULL DEFAULT 0,
        handed_to TEXT, note TEXT, status TEXT NOT NULL DEFAULT 'submitted', verified_by_name TEXT, verified_at TEXT, verify_note TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_cash_closing_no ON hospital_cash_closings (tenant_id, closing_no);
    CREATE INDEX IF NOT EXISTS idx_cash_closings ON hospital_cash_closings (tenant_id, user_id, to_at);
    CREATE INDEX IF NOT EXISTS idx_cash_closings_status ON hospital_cash_closings (tenant_id, status, to_at);
    "#
}

fn schema_sql_v57() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS hospital_record_releases (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, release_no TEXT NOT NULL, patient_id TEXT NOT NULL, episode_id TEXT,
        requested_at TEXT NOT NULL, requester_name TEXT NOT NULL, requester_type TEXT NOT NULL, relation TEXT, requester_id_no TEXT,
        purpose TEXT NOT NULL, records_requested TEXT NOT NULL, authority TEXT NOT NULL, authority_ref TEXT, received_by_name TEXT,
        status TEXT NOT NULL DEFAULT 'requested', decided_by_name TEXT, decided_at TEXT, decision_note TEXT,
        released_at TEXT, released_by_name TEXT, records_released TEXT, copies INTEGER, id_checked INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_release_no ON hospital_record_releases (tenant_id, release_no);
    CREATE INDEX IF NOT EXISTS idx_releases ON hospital_record_releases (tenant_id, status, requested_at);
    CREATE INDEX IF NOT EXISTS idx_releases_patient ON hospital_record_releases (tenant_id, patient_id);
    "#
}

fn schema_sql_v56() -> &'static str {
    r#"
    ALTER TABLE hospital_rx_items ADD COLUMN abx_class TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN abx_indication TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN abx_culture_sent INTEGER;
    ALTER TABLE hospital_rx_items ADD COLUMN abx_approved_by_name TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN abx_approved_at TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN abx_reviewed_by_name TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN abx_reviewed_at TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN abx_review_outcome TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN non_formulary_reason TEXT;
    CREATE TABLE IF NOT EXISTS hospital_formulary (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, generic_name TEXT NOT NULL, strength_form TEXT, category TEXT, restricted INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active', approval_ref TEXT, notes TEXT, added_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_formulary ON hospital_formulary (tenant_id, status, generic_name);
    CREATE TABLE IF NOT EXISTS hospital_adr_reports (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, report_no TEXT NOT NULL, patient_id TEXT NOT NULL, episode_id TEXT, suspected_drug TEXT NOT NULL,
        other_drugs TEXT, started_on TEXT, onset_at TEXT NOT NULL, reaction TEXT NOT NULL, serious INTEGER NOT NULL DEFAULT 0, seriousness TEXT,
        action_taken TEXT, outcome TEXT, dechallenge TEXT, rechallenge TEXT, reporter_name TEXT, causality TEXT, assessment TEXT,
        assessed_by_name TEXT, assessed_at TEXT, drap_reported_on TEXT, drap_ref TEXT, status TEXT NOT NULL DEFAULT 'reported',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_adr_no ON hospital_adr_reports (tenant_id, report_no);
    CREATE INDEX IF NOT EXISTS idx_adr_status ON hospital_adr_reports (tenant_id, status, onset_at);
    CREATE TABLE IF NOT EXISTS hospital_cd_register (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, location TEXT NOT NULL, drug TEXT NOT NULL, entry_type TEXT NOT NULL, qty REAL NOT NULL,
        balance_after REAL NOT NULL, counted_qty REAL, patient_id TEXT, episode_id TEXT, order_id TEXT, entry_at TEXT NOT NULL, by_name TEXT,
        witness_staff_id TEXT, witness_name TEXT, reference TEXT, note TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_cd_register ON hospital_cd_register (tenant_id, location, drug, entry_at);
    CREATE TABLE IF NOT EXISTS hospital_fridge_logs (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, fridge TEXT NOT NULL, reading_at TEXT NOT NULL, temp_c REAL NOT NULL, min_c REAL, max_c REAL,
        in_range INTEGER NOT NULL, action_taken TEXT, by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_fridge_logs ON hospital_fridge_logs (tenant_id, fridge, reading_at);
    "#
}

fn schema_sql_v55() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS hospital_equipment (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, asset_no TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, make TEXT, model TEXT,
        serial_no TEXT, department TEXT, location TEXT, supplier TEXT, purchased_on TEXT, cost REAL, warranty_until TEXT, amc_vendor TEXT,
        amc_until TEXT, is_critical INTEGER NOT NULL DEFAULT 0, ppm_interval_days INTEGER, calibration_interval_days INTEGER,
        status TEXT NOT NULL DEFAULT 'in_service', condemned_on TEXT, condemned_reason TEXT, notes TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_equipment_asset ON hospital_equipment (tenant_id, asset_no);
    CREATE INDEX IF NOT EXISTS idx_equipment_status ON hospital_equipment (tenant_id, status, department);
    CREATE TABLE IF NOT EXISTS hospital_equipment_logs (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, equipment_id TEXT NOT NULL, kind TEXT NOT NULL, performed_on TEXT NOT NULL,
        performed_by TEXT, result TEXT, certificate_ref TEXT, description TEXT, restored_on TEXT, recorded_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_equipment_logs ON hospital_equipment_logs (tenant_id, equipment_id, kind, performed_on);
    CREATE TABLE IF NOT EXISTS hospital_licences (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, kind TEXT NOT NULL, number TEXT, issued_by TEXT, issued_on TEXT, expires_on TEXT,
        responsible TEXT, document_ref TEXT, notes TEXT, superseded_by TEXT, recorded_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_licences ON hospital_licences (tenant_id, kind, expires_on);
    CREATE TABLE IF NOT EXISTS hospital_drills (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, kind TEXT NOT NULL, held_on TEXT NOT NULL, shift TEXT, location TEXT NOT NULL,
        scenario TEXT, participants INTEGER, response_min INTEGER, observations TEXT, gaps TEXT, conducted_by TEXT, recorded_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_drills ON hospital_drills (tenant_id, kind, held_on);
    CREATE TABLE IF NOT EXISTS hospital_staff_training (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, staff_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT, held_on TEXT NOT NULL,
        valid_until TEXT, hours REAL, provider TEXT, certificate_ref TEXT, recorded_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_staff_training ON hospital_staff_training (tenant_id, staff_id, kind);
    CREATE TABLE IF NOT EXISTS hospital_staff_credentials (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, staff_id TEXT NOT NULL, kind TEXT NOT NULL, number TEXT, issued_by TEXT,
        valid_until TEXT, verified_on TEXT, verified_by_name TEXT, verification_method TEXT, document_ref TEXT, notes TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_staff_credentials ON hospital_staff_credentials (tenant_id, staff_id);
    CREATE TABLE IF NOT EXISTS hospital_appraisals (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, staff_id TEXT NOT NULL, period_from TEXT NOT NULL, period_to TEXT NOT NULL,
        appraiser_name TEXT, ratings TEXT, overall REAL, strengths TEXT, improvements TEXT, goals TEXT, status TEXT NOT NULL DEFAULT 'draft',
        finalized_at TEXT, staff_comments TEXT, acknowledged_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_appraisals ON hospital_appraisals (tenant_id, staff_id, period_to);
    CREATE TABLE IF NOT EXISTS hospital_duty_roster (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, staff_id TEXT NOT NULL, duty_date TEXT NOT NULL, shift TEXT NOT NULL, department TEXT,
        notes TEXT, created_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_duty_roster ON hospital_duty_roster (tenant_id, duty_date, department);
    CREATE INDEX IF NOT EXISTS idx_duty_roster_staff ON hospital_duty_roster (tenant_id, staff_id, duty_date);
    CREATE TABLE IF NOT EXISTS hospital_documents (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, doc_no TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, department TEXT,
        standard_key TEXT, designation_key TEXT, version INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'draft', body TEXT, file_ref TEXT,
        change_note TEXT, author_name TEXT, approved_by_name TEXT, approved_at TEXT, effective_on TEXT, review_due_on TEXT, supersedes_id TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_documents_no ON hospital_documents (tenant_id, doc_no, version);
    CREATE INDEX IF NOT EXISTS idx_documents_status ON hospital_documents (tenant_id, status, review_due_on);
    "#
}

fn schema_sql_v54() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS hospital_er_triage (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, episode_id TEXT NOT NULL, patient_id TEXT NOT NULL, triaged_at TEXT NOT NULL,
        triaged_by_name TEXT, chief_complaint TEXT NOT NULL, pulse INTEGER, sbp INTEGER, dbp INTEGER, rr INTEGER, spo2 INTEGER,
        temp_c REAL, gcs INTEGER, pain INTEGER, suggested_level INTEGER NOT NULL, level INTEGER NOT NULL, override_reason TEXT,
        seen_at TEXT, seen_by_name TEXT, disposition TEXT, disposition_at TEXT, disposition_by_name TEXT, notes TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_er_triage_episode ON hospital_er_triage (tenant_id, episode_id, triaged_at);
    CREATE INDEX IF NOT EXISTS idx_er_triage_at ON hospital_er_triage (tenant_id, triaged_at);
    CREATE TABLE IF NOT EXISTS hospital_mlc_cases (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, mlc_no TEXT NOT NULL, episode_id TEXT NOT NULL, patient_id TEXT NOT NULL,
        arrived_at TEXT NOT NULL, brought_by TEXT, nature TEXT NOT NULL, history TEXT, registered_by_name TEXT,
        police_station TEXT, police_informed_at TEXT, police_informed_by_name TEXT, police_officer TEXT, police_ref TEXT,
        examined_at TEXT, examined_by_name TEXT, injuries TEXT, opinion TEXT, samples TEXT, samples_handed_to TEXT,
        status TEXT NOT NULL DEFAULT 'open', report_issued_at TEXT, report_issued_to TEXT, report_issued_by_name TEXT, notes TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_mlc_no ON hospital_mlc_cases (tenant_id, mlc_no);
    CREATE INDEX IF NOT EXISTS idx_mlc_episode ON hospital_mlc_cases (tenant_id, episode_id);
    CREATE TABLE IF NOT EXISTS hospital_critical_alerts (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, source TEXT NOT NULL, order_id TEXT, patient_id TEXT NOT NULL, episode_id TEXT,
        test_name TEXT NOT NULL, value TEXT NOT NULL, detected_at TEXT NOT NULL, detected_by_name TEXT, status TEXT NOT NULL DEFAULT 'pending',
        notified_to TEXT, notified_at TEXT, notified_by_name TEXT, method TEXT, read_back INTEGER NOT NULL DEFAULT 0, action_taken TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_critical_status ON hospital_critical_alerts (tenant_id, status, detected_at);
    CREATE INDEX IF NOT EXISTS idx_critical_order ON hospital_critical_alerts (tenant_id, source, order_id);
    CREATE INDEX IF NOT EXISTS idx_critical_episode ON hospital_critical_alerts (tenant_id, episode_id);
    CREATE TABLE IF NOT EXISTS hospital_complaints (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, complaint_no TEXT NOT NULL, received_at TEXT NOT NULL, channel TEXT NOT NULL,
        complainant_name TEXT NOT NULL, complainant_phone TEXT, relation TEXT, patient_id TEXT, episode_id TEXT, department TEXT,
        category TEXT NOT NULL, description TEXT NOT NULL, severity TEXT NOT NULL, received_by_name TEXT, assigned_to TEXT,
        acknowledged_at TEXT, acknowledged_by_name TEXT, investigation TEXT, resolution TEXT, resolved_at TEXT, resolved_by_name TEXT,
        complainant_informed INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open', closed_at TEXT, closed_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_complaint_no ON hospital_complaints (tenant_id, complaint_no);
    CREATE INDEX IF NOT EXISTS idx_complaints_status ON hospital_complaints (tenant_id, status, received_at);
    CREATE TABLE IF NOT EXISTS hospital_incidents (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, incident_no TEXT NOT NULL, occurred_at TEXT NOT NULL, reported_at TEXT NOT NULL,
        reporter_name TEXT, location TEXT NOT NULL, department TEXT, patient_id TEXT, episode_id TEXT, incident_type TEXT NOT NULL,
        outcome_class TEXT NOT NULL, harm TEXT NOT NULL, description TEXT NOT NULL, immediate_action TEXT,
        status TEXT NOT NULL DEFAULT 'reported', reviewed_by_name TEXT, reviewed_at TEXT, review_notes TEXT,
        rca_due_on TEXT, rca_team TEXT, root_causes TEXT, rca_summary TEXT, rca_completed_at TEXT, closed_by_name TEXT, closed_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_incident_no ON hospital_incidents (tenant_id, incident_no);
    CREATE INDEX IF NOT EXISTS idx_incidents_status ON hospital_incidents (tenant_id, status, occurred_at);
    CREATE TABLE IF NOT EXISTS hospital_capa (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, capa_no TEXT NOT NULL, source TEXT NOT NULL, source_id TEXT, problem TEXT NOT NULL,
        action_type TEXT NOT NULL, action TEXT NOT NULL, owner_name TEXT NOT NULL, due_on TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
        raised_by_name TEXT, done_at TEXT, done_by_name TEXT, done_note TEXT, verified_at TEXT, verified_by_name TEXT, effectiveness TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_capa_no ON hospital_capa (tenant_id, capa_no);
    CREATE INDEX IF NOT EXISTS idx_capa_status ON hospital_capa (tenant_id, status, due_on);
    CREATE INDEX IF NOT EXISTS idx_capa_source ON hospital_capa (tenant_id, source, source_id);
    "#
}

fn schema_sql_v53() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS hospital_bb_donors (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, donor_no TEXT NOT NULL, name TEXT NOT NULL, cnic TEXT, phone TEXT, gender TEXT,
        dob TEXT, abo TEXT, rh TEXT, notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_bb_donor_no ON hospital_bb_donors (tenant_id, donor_no);
    CREATE TABLE IF NOT EXISTS hospital_bb_donations (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, donor_id TEXT NOT NULL, donated_at TEXT NOT NULL, donation_type TEXT NOT NULL,
        hb REAL, weight_kg REAL, bp TEXT, pulse INTEGER, temperature_c REAL, questionnaire_ok INTEGER NOT NULL DEFAULT 0,
        eligible INTEGER NOT NULL DEFAULT 0, deferral_reason TEXT, consent_signed INTEGER NOT NULL DEFAULT 0, for_patient_id TEXT,
        screened_by_name TEXT, unit_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_bb_donations_donor ON hospital_bb_donations (tenant_id, donor_id);
    CREATE TABLE IF NOT EXISTS hospital_bb_units (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, unit_no TEXT NOT NULL, source TEXT NOT NULL, donation_id TEXT,
        supplier_name TEXT, supplier_unit_no TEXT, supplier_licence TEXT, component TEXT NOT NULL, abo TEXT, rh TEXT, volume_ml INTEGER,
        collected_on TEXT NOT NULL, expires_on TEXT NOT NULL, tti_hbv TEXT, tti_hcv TEXT, tti_hiv TEXT, tti_syphilis TEXT, tti_malaria TEXT,
        screened_by_name TEXT, storage TEXT, status TEXT NOT NULL DEFAULT 'quarantine', released_by_name TEXT, released_at TEXT,
        discard_reason TEXT, discarded_at TEXT, discarded_by_name TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_bb_unit_no ON hospital_bb_units (tenant_id, unit_no);
    CREATE INDEX IF NOT EXISTS idx_bb_units_status ON hospital_bb_units (tenant_id, status, component, expires_on);
    CREATE TABLE IF NOT EXISTS hospital_bb_requests (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, patient_id TEXT NOT NULL, episode_id TEXT NOT NULL, component TEXT NOT NULL,
        units_requested INTEGER NOT NULL, urgency TEXT NOT NULL, indication TEXT NOT NULL, patient_abo TEXT, patient_rh TEXT,
        requested_by TEXT, requested_by_name TEXT, requested_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', closed_at TEXT, notes TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_bb_requests ON hospital_bb_requests (tenant_id, status, requested_at);
    CREATE INDEX IF NOT EXISTS idx_bb_requests_episode ON hospital_bb_requests (tenant_id, episode_id);
    CREATE TABLE IF NOT EXISTS hospital_bb_crossmatches (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, request_id TEXT NOT NULL, unit_id TEXT NOT NULL, result TEXT NOT NULL, method TEXT,
        tested_by_name TEXT, tested_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_bb_xm_request ON hospital_bb_crossmatches (tenant_id, request_id);
    CREATE TABLE IF NOT EXISTS hospital_bb_issues (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, request_id TEXT NOT NULL, unit_id TEXT NOT NULL, patient_id TEXT NOT NULL, episode_id TEXT NOT NULL,
        emergency_release INTEGER NOT NULL DEFAULT 0, authorized_by TEXT, issued_at TEXT NOT NULL, issued_by_name TEXT, received_by TEXT,
        started_at TEXT, check_by_1 TEXT, check_by_2 TEXT, vitals_pre TEXT, vitals_15min TEXT, vitals_end TEXT, ended_at TEXT,
        volume_ml INTEGER, outcome TEXT, returned_at TEXT, return_reason TEXT, recorded_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_bb_issue_unit ON hospital_bb_issues (tenant_id, unit_id) WHERE returned_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_bb_issues_episode ON hospital_bb_issues (tenant_id, episode_id);
    CREATE TABLE IF NOT EXISTS hospital_bb_reactions (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, issue_id TEXT NOT NULL, patient_id TEXT NOT NULL, episode_id TEXT NOT NULL,
        onset_at TEXT NOT NULL, reaction_type TEXT NOT NULL, severity TEXT NOT NULL, symptoms TEXT NOT NULL, actions TEXT NOT NULL,
        investigation TEXT, analysis TEXT, outcome TEXT, reported_to_authority INTEGER NOT NULL DEFAULT 0, authority_reported_at TEXT,
        authority_ref TEXT, recorded_by_name TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_bb_reactions ON hospital_bb_reactions (tenant_id, onset_at)
    "#
}

fn schema_sql_v52() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS hospital_hh_sessions (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, department TEXT, area TEXT NOT NULL, session_date TEXT NOT NULL,
        observer_id TEXT, observer_name TEXT, observer_role TEXT, status TEXT NOT NULL DEFAULT 'open', notes TEXT, closed_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hh_sessions ON hospital_hh_sessions (tenant_id, session_date);
    CREATE TABLE IF NOT EXISTS hospital_hh_observations (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, session_id TEXT NOT NULL, profession TEXT NOT NULL, moment INTEGER NOT NULL,
        action TEXT NOT NULL, gloves_misuse INTEGER NOT NULL DEFAULT 0, observed_at TEXT NOT NULL, recorded_by_name TEXT,
        voided_at TEXT, void_reason TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hh_obs_session ON hospital_hh_observations (tenant_id, session_id);
    CREATE TABLE IF NOT EXISTS hospital_steril_equipment (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, location TEXT,
        is_active INTEGER NOT NULL DEFAULT 1, notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_steril_equipment_code ON hospital_steril_equipment (tenant_id, code);
    CREATE TABLE IF NOT EXISTS hospital_steril_cycles (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, equipment_id TEXT NOT NULL, cycle_no TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT,
        operator_id TEXT, operator_name TEXT, program TEXT, temperature_c REAL, pressure_kpa REAL, exposure_min REAL,
        load_description TEXT, implant_load INTEGER NOT NULL DEFAULT 0,
        physical_result TEXT, chemical_result TEXT, biological_result TEXT,
        status TEXT NOT NULL DEFAULT 'awaiting_release', sterilized_on TEXT, expires_on TEXT,
        released_by_id TEXT, released_by_name TEXT, released_at TEXT,
        failure_reason TEXT, corrective_action TEXT, failed_by_name TEXT, failed_at TEXT,
        recall_reason TEXT, recalled_by_name TEXT, recalled_at TEXT, reprocessed_in_cycle_id TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_steril_cycle_no ON hospital_steril_cycles (tenant_id, equipment_id, cycle_no);
    CREATE INDEX IF NOT EXISTS idx_steril_cycles_status ON hospital_steril_cycles (tenant_id, status, started_at);
    CREATE TABLE IF NOT EXISTS hospital_steril_items (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, cycle_id TEXT NOT NULL, set_code TEXT, set_name TEXT NOT NULL, quantity INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_steril_items_cycle ON hospital_steril_items (tenant_id, cycle_id);
    CREATE TABLE IF NOT EXISTS hospital_steril_usage (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, item_id TEXT NOT NULL, cycle_id TEXT NOT NULL, booking_id TEXT NOT NULL,
        patient_id TEXT NOT NULL, episode_id TEXT NOT NULL, used_at TEXT NOT NULL, recorded_by_name TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_steril_usage ON hospital_steril_usage (tenant_id, item_id, booking_id);
    CREATE INDEX IF NOT EXISTS idx_steril_usage_cycle ON hospital_steril_usage (tenant_id, cycle_id)
    "#
}

fn schema_sql_v51() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS server_audit_log (
        id TEXT PRIMARY KEY, user_id TEXT, tenant_id TEXT, role TEXT, verb TEXT NOT NULL, tables TEXT,
        statement TEXT, ip TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_server_audit_tenant ON server_audit_log (tenant_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_server_audit_user ON server_audit_log (user_id, created_at)
    "#
}

fn schema_sql_v50() -> &'static str {
    r#"
    ALTER TABLE hospital_form_records ADD COLUMN subject_id TEXT;
    ALTER TABLE hospital_checklist_entries ADD COLUMN subject_id TEXT;
    ALTER TABLE hospital_vitals ADD COLUMN phase TEXT;
    ALTER TABLE hospital_vitals ADD COLUMN subject_id TEXT;
    ALTER TABLE hospital_vitals ADD COLUMN rhythm TEXT;
    ALTER TABLE hospital_vitals ADD COLUMN airway TEXT;
    CREATE INDEX IF NOT EXISTS idx_hosp_forms_subject ON hospital_form_records (tenant_id, subject_id) WHERE subject_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_hosp_checklist_subject ON hospital_checklist_entries (tenant_id, subject_id) WHERE subject_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_hosp_vitals_subject ON hospital_vitals (tenant_id, subject_id, recorded_at) WHERE subject_id IS NOT NULL
    "#
}

fn schema_sql_v49() -> &'static str {
    r#"
    ALTER TABLE hospital_rx_items ADD COLUMN order_type TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN ordered_by TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN ordered_by_name TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN ordered_at TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN order_status TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN stopped_at TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN stopped_by_name TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN stop_reason TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN high_risk INTEGER;
    ALTER TABLE hospital_rx_items ADD COLUMN order_source TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN received_by_name TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN countersigned_by_name TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN countersigned_at TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN verified_by_name TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN verified_at TEXT;
    ALTER TABLE hospital_rx_items ADD COLUMN own_supply INTEGER;
    CREATE INDEX IF NOT EXISTS idx_hosp_rx_inpatient ON hospital_rx_items (tenant_id, episode_id, order_status) WHERE order_type = 'inpatient';
    CREATE TABLE IF NOT EXISTS hospital_mar_entries (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, patient_id TEXT NOT NULL, episode_id TEXT NOT NULL, order_id TEXT NOT NULL,
        status TEXT NOT NULL, given_at TEXT NOT NULL, dose_given TEXT, route_given TEXT,
        identifier_1 TEXT, identifier_2 TEXT, checked_medicine INTEGER NOT NULL DEFAULT 0, checked_dose INTEGER NOT NULL DEFAULT 0,
        checked_route INTEGER NOT NULL DEFAULT 0, checked_time INTEGER NOT NULL DEFAULT 0,
        second_checker_id TEXT, second_checker_name TEXT, reason TEXT, notes TEXT,
        given_by TEXT, given_by_name TEXT, voided_at TEXT, voided_by_name TEXT, void_reason TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hosp_mar_episode ON hospital_mar_entries (tenant_id, episode_id, given_at);
    CREATE INDEX IF NOT EXISTS idx_hosp_mar_order ON hospital_mar_entries (tenant_id, order_id, given_at)
    "#
}

fn schema_sql_v48() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS hospital_form_records (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL,
        form_key TEXT NOT NULL, form_version INTEGER NOT NULL, scope TEXT NOT NULL,
        patient_id TEXT, episode_id TEXT, department TEXT,
        status TEXT NOT NULL DEFAULT 'draft', data TEXT NOT NULL, summary TEXT,
        unique_key TEXT,
        created_by TEXT, created_by_name TEXT, updated_by TEXT, updated_by_name TEXT,
        finalized_by TEXT, finalized_by_name TEXT, finalized_at TEXT, revision_no INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hosp_forms_patient ON hospital_form_records (tenant_id, patient_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_hosp_forms_episode ON hospital_form_records (tenant_id, episode_id, form_key);
    CREATE INDEX IF NOT EXISTS idx_hosp_forms_register ON hospital_form_records (tenant_id, form_key, status, created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hosp_forms_unique ON hospital_form_records (tenant_id, unique_key) WHERE unique_key IS NOT NULL;
    CREATE TABLE IF NOT EXISTS hospital_form_revisions (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, record_id TEXT NOT NULL, revision_no INTEGER NOT NULL,
        action TEXT NOT NULL, status_before TEXT, data_before TEXT, reason TEXT,
        user_id TEXT, user_name TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hosp_form_revision ON hospital_form_revisions (tenant_id, record_id, revision_no);
    CREATE TABLE IF NOT EXISTS hospital_checklist_entries (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, session_id TEXT NOT NULL, checklist_key TEXT NOT NULL, item_key TEXT NOT NULL,
        kind TEXT NOT NULL, status TEXT NOT NULL, reason TEXT,
        patient_id TEXT, episode_id TEXT, record_id TEXT, department TEXT,
        user_id TEXT, user_name TEXT, user_role TEXT, recorded_at TEXT NOT NULL,
        superseded_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hosp_checklist_episode ON hospital_checklist_entries (tenant_id, episode_id, checklist_key);
    CREATE INDEX IF NOT EXISTS idx_hosp_checklist_kind ON hospital_checklist_entries (tenant_id, kind, item_key, recorded_at);
    CREATE TABLE IF NOT EXISTS hospital_vitals (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, patient_id TEXT NOT NULL, episode_id TEXT NOT NULL,
        recorded_at TEXT NOT NULL, bp_systolic INTEGER, bp_diastolic INTEGER, pulse INTEGER, resp_rate INTEGER,
        temperature_c REAL, spo2 INTEGER, pain_score INTEGER, consciousness TEXT, blood_sugar REAL, weight_kg REAL, notes TEXT,
        recorded_by TEXT, recorded_by_name TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hosp_vitals_episode ON hospital_vitals (tenant_id, episode_id, recorded_at)
    "#
}

fn schema_sql_v47() -> &'static str {
    r#"
    ALTER TABLE hospital_episodes ADD COLUMN admission_status TEXT;
    ALTER TABLE hospital_episodes ADD COLUMN admission_confirmed_by TEXT;
    ALTER TABLE hospital_episodes ADD COLUMN admission_confirmed_at TEXT;
    CREATE INDEX IF NOT EXISTS idx_hosp_episodes_admission ON hospital_episodes (tenant_id, admission_status) WHERE admission_status IS NOT NULL
    "#
}

fn schema_sql_v46() -> &'static str {
    r#"
    CREATE INDEX IF NOT EXISTS idx_hosp_episodes_from ON hospital_episodes (tenant_id, from_episode_id) WHERE from_episode_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_price_list_product ON price_list (product_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices (customer_id);
    CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchases (supplier_id);
    CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase ON purchase_items (purchase_id);
    CREATE INDEX IF NOT EXISTS idx_ledger_party ON ledger_adjustments (party_type, party_id)
    "#
}

fn schema_sql_v45() -> &'static str {
    r#"
    ALTER TABLE hospital_services ADD COLUMN fee_breakdown TEXT;
    ALTER TABLE hospital_surgery_bookings ADD COLUMN fee_breakdown TEXT;
    ALTER TABLE hospital_surgery_bookings ADD COLUMN invoice_id TEXT;
    ALTER TABLE invoices ADD COLUMN hospital_episode_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_invoices_hospital_episode ON invoices (tenant_id, hospital_episode_id) WHERE hospital_episode_id IS NOT NULL
    "#
}

fn schema_sql_v43() -> &'static str {
    r#"
    ALTER TABLE hospital_episodes ADD COLUMN from_episode_id TEXT;
    CREATE TABLE IF NOT EXISTS hospital_surgery_bookings (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        episode_id TEXT NOT NULL,
        patient_id TEXT NOT NULL,
        service_id TEXT NOT NULL,
        surgery_name TEXT NOT NULL,
        fee REAL NOT NULL DEFAULT 0,
        charge_id TEXT,
        surgeon_id TEXT,
        planned_date TEXT,
        status TEXT NOT NULL DEFAULT 'planned',
        notes TEXT,
        performed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hosp_surgery_episode ON hospital_surgery_bookings (tenant_id, episode_id);
    CREATE INDEX IF NOT EXISTS idx_hosp_surgery_date ON hospital_surgery_bookings (tenant_id, status, planned_date)
    "#
}

/// Central lab reports (additive, existing rows kept):
/// - hospital_collection_centers: locations of the same hospital that register tests.
/// - hospital_lab_requests: one patient order of one or more tests, with a Unique
///   Lab Number and a Lab Invoice Number (both unique per hospital), where it was
///   registered, and the sample dates. Every existing lab order gets its own request.
/// - hospital_lab_orders: link to the request, result entry and verification
///   (who released the result, with credentials). Results released before this
///   version are marked as released before verification was required.
/// - hospital_lab_report_log: who viewed / printed / reprinted which report.
/// - staff.collection_center_id: where a staff member works.
fn schema_sql_v42() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS hospital_collection_centers (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        address TEXT,
        phone TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hosp_cc_code ON hospital_collection_centers (tenant_id, code);
    CREATE TABLE IF NOT EXISTS hospital_lab_requests (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        lab_no TEXT NOT NULL,
        invoice_no TEXT NOT NULL,
        episode_id TEXT,
        patient_id TEXT NOT NULL,
        referring_doctor TEXT,
        registration_location TEXT NOT NULL DEFAULT 'hospital_lab',
        collection_center_id TEXT,
        external_ref TEXT,
        registered_by TEXT,
        sample_collected_at TEXT,
        sample_received_at TEXT,
        print_count INTEGER NOT NULL DEFAULT 0,
        last_printed_at TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hosp_labreq_labno ON hospital_lab_requests (tenant_id, lab_no);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hosp_labreq_invoice ON hospital_lab_requests (tenant_id, invoice_no);
    CREATE INDEX IF NOT EXISTS idx_hosp_labreq_patient ON hospital_lab_requests (tenant_id, patient_id);
    CREATE INDEX IF NOT EXISTS idx_hosp_labreq_extref ON hospital_lab_requests (tenant_id, external_ref);
    ALTER TABLE hospital_lab_orders ADD COLUMN request_id TEXT;
    ALTER TABLE hospital_lab_orders ADD COLUMN sample_type TEXT;
    ALTER TABLE hospital_lab_orders ADD COLUMN result_entered_by TEXT;
    ALTER TABLE hospital_lab_orders ADD COLUMN result_entered_at TEXT;
    ALTER TABLE hospital_lab_orders ADD COLUMN verified_by TEXT;
    ALTER TABLE hospital_lab_orders ADD COLUMN verified_by_name TEXT;
    ALTER TABLE hospital_lab_orders ADD COLUMN verified_by_license TEXT;
    ALTER TABLE hospital_lab_orders ADD COLUMN verified_at TEXT;
    CREATE INDEX IF NOT EXISTS idx_hosp_lab_request ON hospital_lab_orders (request_id);
    CREATE TABLE IF NOT EXISTS hospital_lab_report_log (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        action TEXT NOT NULL,
        user_id TEXT,
        user_name TEXT,
        location_id TEXT,
        details TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hosp_labrep_log ON hospital_lab_report_log (tenant_id, request_id, created_at);
    ALTER TABLE staff ADD COLUMN collection_center_id TEXT;
    INSERT INTO hospital_lab_requests (id, tenant_id, lab_no, invoice_no, episode_id, patient_id, referring_doctor, registration_location, created_at, updated_at)
        SELECT 'lr-' || o.id, o.tenant_id, 'LN-' || o.order_no, 'LI-' || o.order_no, o.episode_id, o.patient_id, o.ordered_by, 'hospital_lab', o.created_at, o.updated_at
        FROM hospital_lab_orders o
        WHERE o.request_id IS NULL AND NOT EXISTS (SELECT 1 FROM hospital_lab_requests r WHERE r.id = 'lr-' || o.id);
    UPDATE hospital_lab_orders SET request_id = 'lr-' || id WHERE request_id IS NULL;
    UPDATE hospital_lab_orders SET verified_at = COALESCE(reported_at, updated_at), verified_by_name = 'Released before verification was required' WHERE status = 'reported' AND verified_at IS NULL
    "#
}

/// The lab's "Performing Tests": a lab service also records its sample type,
/// result unit, normal range and turnaround time (additive).
fn schema_sql_v41() -> &'static str {
    r#"
    ALTER TABLE hospital_services ADD COLUMN sample_type TEXT;
    ALTER TABLE hospital_services ADD COLUMN unit TEXT;
    ALTER TABLE hospital_services ADD COLUMN ref_range TEXT;
    ALTER TABLE hospital_services ADD COLUMN turnaround_hours REAL
    "#
}

/// Hospital HR, OPD reception and the doctor's desk (all additive):
/// - staff: designation category, automatic employee id (MO-01...), PMDC / PNC /
///   licence number, department, specialization, consultation fee, linked login.
/// - hospital_episodes: OPD token and the consultation notes.
/// - lab / radiology orders: the fee and whether it is paid (unpaid orders with a
///   fee cannot be processed).
/// - hospital_rx_items: medicines a hospital doctor prescribes in an episode.
fn schema_sql_v40() -> &'static str {
    r#"
    ALTER TABLE staff ADD COLUMN employee_id TEXT;
    ALTER TABLE staff ADD COLUMN staff_category TEXT;
    ALTER TABLE staff ADD COLUMN license_type TEXT;
    ALTER TABLE staff ADD COLUMN license_no TEXT;
    ALTER TABLE staff ADD COLUMN department TEXT;
    ALTER TABLE staff ADD COLUMN specialization TEXT;
    ALTER TABLE staff ADD COLUMN consultation_fee REAL DEFAULT 0;
    ALTER TABLE staff ADD COLUMN user_id TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_staff_employee_id ON staff (tenant_id, employee_id) WHERE employee_id IS NOT NULL;
    ALTER TABLE hospital_episodes ADD COLUMN token_no INTEGER;
    ALTER TABLE hospital_episodes ADD COLUMN consult_status TEXT DEFAULT 'waiting';
    ALTER TABLE hospital_episodes ADD COLUMN complaint TEXT;
    ALTER TABLE hospital_episodes ADD COLUMN vitals TEXT;
    ALTER TABLE hospital_episodes ADD COLUMN findings TEXT;
    ALTER TABLE hospital_episodes ADD COLUMN advice TEXT;
    ALTER TABLE hospital_episodes ADD COLUMN followup_date TEXT;
    CREATE INDEX IF NOT EXISTS idx_hosp_episode_doctor ON hospital_episodes (tenant_id, doctor_id, date);
    ALTER TABLE hospital_lab_orders ADD COLUMN service_id TEXT;
    ALTER TABLE hospital_lab_orders ADD COLUMN charge_id TEXT;
    ALTER TABLE hospital_lab_orders ADD COLUMN fee REAL DEFAULT 0;
    ALTER TABLE hospital_lab_orders ADD COLUMN paid INTEGER DEFAULT 0;
    ALTER TABLE hospital_imaging_orders ADD COLUMN service_id TEXT;
    ALTER TABLE hospital_imaging_orders ADD COLUMN charge_id TEXT;
    ALTER TABLE hospital_imaging_orders ADD COLUMN fee REAL DEFAULT 0;
    ALTER TABLE hospital_imaging_orders ADD COLUMN paid INTEGER DEFAULT 0;
    CREATE TABLE IF NOT EXISTS hospital_rx_items (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        episode_id TEXT NOT NULL,
        product_id TEXT,
        product_name TEXT NOT NULL,
        generic_name TEXT,
        dose TEXT,
        route TEXT,
        frequency TEXT,
        duration TEXT,
        qty REAL NOT NULL DEFAULT 1,
        instructions TEXT,
        sent_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hosp_rx_episode ON hospital_rx_items (tenant_id, episode_id)
    "#
}

/// Owner columns so prescription lines can sync like every other tenant row:
/// clinic_rx_items gets tenant_id (filled from its prescription), and the
/// pharmacy's copy gets the sending clinic and a soft-delete column.
fn schema_sql_v39() -> &'static str {
    r#"
    ALTER TABLE clinic_rx_items ADD COLUMN tenant_id TEXT;
    UPDATE clinic_rx_items SET tenant_id = (SELECT p.tenant_id FROM clinic_prescriptions p WHERE p.id = clinic_rx_items.prescription_id) WHERE tenant_id IS NULL;
    CREATE INDEX IF NOT EXISTS idx_crxi_tenant ON clinic_rx_items (tenant_id);
    ALTER TABLE pharmacy_rx_items ADD COLUMN clinic_tenant_id TEXT;
    ALTER TABLE pharmacy_rx_items ADD COLUMN deleted_at TEXT;
    UPDATE pharmacy_rx_items SET clinic_tenant_id = (SELECT n.clinic_tenant_id FROM pharmacy_rx_notifications n WHERE n.prescription_id = pharmacy_rx_items.prescription_id AND n.pharmacy_tenant_id = pharmacy_rx_items.pharmacy_tenant_id) WHERE clinic_tenant_id IS NULL
    "#
}

/// The prescription mailbox between a clinic and a pharmacy. A clinic and a
/// pharmacy live in different databases, so the pharmacy gets its own copy of
/// the prescription lines when one is sent (it can no longer read the clinic's).
fn schema_sql_v38() -> &'static str {
    r#"
    ALTER TABLE pharmacy_rx_notifications ADD COLUMN rx_notes TEXT;
    CREATE TABLE IF NOT EXISTS pharmacy_rx_items (
        id                 TEXT PRIMARY KEY,
        pharmacy_tenant_id TEXT NOT NULL,
        prescription_id    TEXT NOT NULL,
        product_id         TEXT,
        product_name       TEXT NOT NULL,
        strength           TEXT,
        dosage_form        TEXT,
        dose               TEXT,
        route              TEXT,
        frequency          TEXT,
        duration           TEXT,
        qty                REAL NOT NULL DEFAULT 1,
        instructions       TEXT,
        created_at         TEXT NOT NULL,
        updated_at         TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pharm_rx_items ON pharmacy_rx_items (pharmacy_tenant_id, prescription_id)
    "#
}

/// Walk-in appointments have no doctor yet: doctor_id must be nullable.
fn schema_sql_v37() -> &'static str {
    r#"
    CREATE TABLE clinic_appointments_new (
        id          TEXT PRIMARY KEY,
        tenant_id   TEXT NOT NULL,
        patient_id  TEXT NOT NULL,
        doctor_id   TEXT,
        date        TEXT NOT NULL,
        time        TEXT,
        status      TEXT NOT NULL DEFAULT 'scheduled',
        type        TEXT NOT NULL DEFAULT 'routine',
        reason      TEXT,
        notes       TEXT,
        token_no    INTEGER,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL,
        deleted_at  TEXT
    );
    INSERT INTO clinic_appointments_new SELECT id, tenant_id, patient_id, doctor_id, date, time, status, type, reason, notes, token_no, created_at, updated_at, deleted_at FROM clinic_appointments;
    DROP TABLE clinic_appointments;
    ALTER TABLE clinic_appointments_new RENAME TO clinic_appointments;
    CREATE INDEX IF NOT EXISTS idx_ca_tenant_date ON clinic_appointments (tenant_id, date, status);
    CREATE INDEX IF NOT EXISTS idx_ca_doctor_date ON clinic_appointments (doctor_id, date);
    CREATE INDEX IF NOT EXISTS idx_ca_patient     ON clinic_appointments (patient_id)
    "#
}

fn schema_sql_v36() -> &'static str {
    r#"
    CREATE TABLE clinic_consultations_new (
        id             TEXT PRIMARY KEY,
        tenant_id      TEXT NOT NULL,
        appointment_id TEXT,
        patient_id     TEXT NOT NULL,
        doctor_id      TEXT,
        date           TEXT NOT NULL,
        complaint      TEXT,
        history        TEXT,
        vitals         TEXT,
        findings       TEXT,
        diagnosis      TEXT,
        advice         TEXT,
        followup_date  TEXT,
        followup_notes TEXT,
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL,
        deleted_at     TEXT
    );
    INSERT INTO clinic_consultations_new SELECT id, tenant_id, appointment_id, patient_id, doctor_id, date, complaint, history, vitals, findings, diagnosis, advice, followup_date, followup_notes, created_at, updated_at, deleted_at FROM clinic_consultations;
    DROP TABLE clinic_consultations;
    ALTER TABLE clinic_consultations_new RENAME TO clinic_consultations;
    CREATE INDEX IF NOT EXISTS idx_cc_appointment ON clinic_consultations (appointment_id);
    CREATE INDEX IF NOT EXISTS idx_cc_patient ON clinic_consultations (patient_id);

    CREATE TABLE clinic_prescriptions_new (
        id                 TEXT PRIMARY KEY,
        tenant_id          TEXT NOT NULL,
        consultation_id    TEXT,
        patient_id         TEXT NOT NULL,
        doctor_id          TEXT,
        date               TEXT NOT NULL,
        status             TEXT NOT NULL DEFAULT 'draft',
        pharmacy_tenant_id TEXT,
        sent_at            TEXT,
        acknowledged_at    TEXT,
        dispensed_at       TEXT,
        notes              TEXT,
        created_at         TEXT NOT NULL,
        updated_at         TEXT NOT NULL,
        deleted_at         TEXT
    );
    INSERT INTO clinic_prescriptions_new SELECT id, tenant_id, consultation_id, patient_id, doctor_id, date, status, pharmacy_tenant_id, sent_at, acknowledged_at, dispensed_at, notes, created_at, updated_at, deleted_at FROM clinic_prescriptions;
    DROP TABLE clinic_prescriptions;
    ALTER TABLE clinic_prescriptions_new RENAME TO clinic_prescriptions;
    CREATE INDEX IF NOT EXISTS idx_crx_tenant ON clinic_prescriptions (tenant_id, date);
    CREATE INDEX IF NOT EXISTS idx_crx_patient ON clinic_prescriptions (patient_id);
    CREATE INDEX IF NOT EXISTS idx_crx_pharmacy ON clinic_prescriptions (pharmacy_tenant_id, status);

    CREATE TABLE IF NOT EXISTS hospital_departments (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        name TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'clinical',
        head TEXT,
        phone TEXT,
        notes TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hosp_dept_name ON hospital_departments (tenant_id, name);

    CREATE TABLE IF NOT EXISTS hospital_lab_orders (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        order_no TEXT NOT NULL,
        episode_id TEXT,
        patient_id TEXT NOT NULL,
        test_name TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'routine',
        status TEXT NOT NULL DEFAULT 'pending',
        result_value TEXT,
        unit TEXT,
        ref_range TEXT,
        flag TEXT,
        ordered_by TEXT,
        ordered_at TEXT NOT NULL,
        reported_at TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hosp_lab_tenant ON hospital_lab_orders (tenant_id, status, ordered_at);
    CREATE INDEX IF NOT EXISTS idx_hosp_lab_patient ON hospital_lab_orders (patient_id);

    CREATE TABLE IF NOT EXISTS hospital_imaging_orders (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        order_no TEXT NOT NULL,
        episode_id TEXT,
        patient_id TEXT NOT NULL,
        modality TEXT NOT NULL,
        body_part TEXT,
        priority TEXT NOT NULL DEFAULT 'routine',
        status TEXT NOT NULL DEFAULT 'pending',
        findings TEXT,
        impression TEXT,
        radiologist TEXT,
        ordered_by TEXT,
        ordered_at TEXT NOT NULL,
        reported_at TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hosp_img_tenant ON hospital_imaging_orders (tenant_id, status, ordered_at);
    CREATE INDEX IF NOT EXISTS idx_hosp_img_patient ON hospital_imaging_orders (patient_id)
    "#
}

fn schema_sql_v35() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS hospital_patients (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        mr_no TEXT NOT NULL,
        name TEXT NOT NULL,
        father_name TEXT,
        dob TEXT,
        age_years INTEGER,
        age_months INTEGER,
        gender TEXT NOT NULL DEFAULT 'Unknown',
        phone TEXT,
        address TEXT,
        city TEXT,
        cnic TEXT,
        blood_group TEXT,
        allergies TEXT,
        chronic_conditions TEXT,
        insurance_company TEXT,
        insurance_no TEXT,
        next_of_kin_name TEXT,
        next_of_kin_phone TEXT,
        next_of_kin_relation TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hosp_patient_mr ON hospital_patients (tenant_id, mr_no);
    CREATE INDEX IF NOT EXISTS idx_hosp_patient_tenant ON hospital_patients (tenant_id, name);

    CREATE TABLE IF NOT EXISTS hospital_services (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        department TEXT NOT NULL DEFAULT 'General',
        category TEXT NOT NULL DEFAULT 'misc',
        billing_unit TEXT NOT NULL DEFAULT 'visit',
        rate REAL NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hosp_svc_code ON hospital_services (tenant_id, code);
    CREATE INDEX IF NOT EXISTS idx_hosp_svc_dept ON hospital_services (tenant_id, department, category);

    CREATE TABLE IF NOT EXISTS hospital_episodes (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        episode_no TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'opd',
        patient_id TEXT NOT NULL,
        doctor_id TEXT,
        department TEXT,
        date TEXT NOT NULL,
        time TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        room_ward TEXT,
        bed_no TEXT,
        admission_date TEXT,
        discharge_date TEXT,
        diagnosis TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_hosp_episode_no ON hospital_episodes (tenant_id, episode_no);
    CREATE INDEX IF NOT EXISTS idx_hosp_episode_patient ON hospital_episodes (patient_id, date);
    CREATE INDEX IF NOT EXISTS idx_hosp_episode_status ON hospital_episodes (tenant_id, status, type);

    CREATE TABLE IF NOT EXISTS hospital_charges (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        episode_id TEXT NOT NULL,
        service_id TEXT,
        description TEXT NOT NULL,
        department TEXT,
        category TEXT,
        qty REAL NOT NULL DEFAULT 1,
        rate REAL NOT NULL DEFAULT 0,
        discount_pct REAL NOT NULL DEFAULT 0,
        amount REAL NOT NULL DEFAULT 0,
        doctor_id TEXT,
        performed_by TEXT,
        charge_date TEXT NOT NULL,
        notes TEXT,
        invoice_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hosp_charge_episode ON hospital_charges (episode_id);
    CREATE INDEX IF NOT EXISTS idx_hosp_charge_tenant ON hospital_charges (tenant_id, charge_date);

    CREATE TABLE IF NOT EXISTS hospital_payments (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        episode_id TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'payment',
        amount REAL NOT NULL DEFAULT 0,
        method TEXT NOT NULL DEFAULT 'cash',
        reference TEXT,
        notes TEXT,
        received_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_hosp_payment_episode ON hospital_payments (episode_id);
    CREATE INDEX IF NOT EXISTS idx_hosp_payment_tenant ON hospital_payments (tenant_id, received_at)
    "#
}

/// Extended customer / client fields for contractor and FBR compliance (v33).
/// Splits the combined cnic_ntn field into separate cnic_ntn (CNIC) and ntn
/// fields, adds strn, registration_type, business_name and fbr_active_status
/// so contractor tenants can store structured client identity and FBR data.
fn schema_sql_v33() -> &'static str {
    r#"
    ALTER TABLE customers ADD COLUMN ntn TEXT;
    ALTER TABLE customers ADD COLUMN strn TEXT;
    ALTER TABLE customers ADD COLUMN registration_type TEXT;
    ALTER TABLE customers ADD COLUMN business_name TEXT;
    ALTER TABLE customers ADD COLUMN fbr_active_status TEXT
    "#
}

/// Tenant ownership for the catalog that used to be shared by every tenant
/// (products, categories, sub categories, units, generic names). Additive
/// only: existing rows keep tenant_id NULL here, which no tenant query
/// returns (quarantine). Ownership of existing rows is assigned by the audited
/// catalog-ownership migration against Turso and arrives through sync.
/// Generic names become unique per tenant instead of globally.
fn schema_sql_v29() -> &'static str {
    r#"
    ALTER TABLE products ADD COLUMN tenant_id TEXT;
    ALTER TABLE categories ADD COLUMN tenant_id TEXT;
    ALTER TABLE sub_categories ADD COLUMN tenant_id TEXT;
    ALTER TABLE uoms ADD COLUMN tenant_id TEXT;
    ALTER TABLE generic_names ADD COLUMN tenant_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_products_tenant ON products (tenant_id, name);
    CREATE INDEX IF NOT EXISTS idx_products_tenant_barcode ON products (tenant_id, barcode);
    CREATE INDEX IF NOT EXISTS idx_categories_tenant ON categories (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_sub_categories_tenant ON sub_categories (tenant_id, category_id);
    CREATE INDEX IF NOT EXISTS idx_uoms_tenant ON uoms (tenant_id);
    DROP INDEX IF EXISTS ux_generic_names_name;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_generic_names_tenant_name ON generic_names (COALESCE(tenant_id, ''), UPPER(TRIM(name)));
    CREATE TABLE IF NOT EXISTS catalog_ownership_log (
        id TEXT PRIMARY KEY, run_id TEXT NOT NULL, table_name TEXT NOT NULL, row_id TEXT NOT NULL,
        action TEXT NOT NULL, tenant_id TEXT, source_id TEXT, column_name TEXT, old_value TEXT, new_value TEXT,
        reason TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_catalog_ownership_log_run ON catalog_ownership_log (run_id);
    "#
}

/// Wholesaler / Distributor module (Pharma or General mode per tenant):
/// own companies, categories, catalog and customers (with geotag, NTN/ATL and
/// CDSL fields), salesmen with targets and location sharing, bookings,
/// invoices / purchases / returns with withholding-tax snapshots, payments,
/// stock, per-user permissions and an audit log. Every row is tenant-owned;
/// codes and numbers are unique per tenant.
fn schema_sql_v30() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS dist_config (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, mode TEXT NOT NULL CHECK (mode IN ('pharma','general')),
        settings TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_config_tenant ON dist_config (tenant_id);

    CREATE TABLE IF NOT EXISTS dist_companies (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, logo TEXT,
        contact_person TEXT, phone TEXT, email TEXT, address TEXT, description TEXT, representative TEXT,
        supplier_id TEXT, is_active INTEGER NOT NULL DEFAULT 1, sort_order INTEGER DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_companies_code ON dist_companies (tenant_id, code) WHERE deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS dist_categories (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, sort_order INTEGER DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dist_categories_tenant ON dist_categories (tenant_id, sort_order);

    CREATE TABLE IF NOT EXISTS dist_products (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, company_id TEXT NOT NULL, category_id TEXT,
        code TEXT NOT NULL, barcode TEXT, name TEXT NOT NULL, unit TEXT NOT NULL DEFAULT 'pcs', pack_size REAL DEFAULT 1,
        generic_name TEXT, strength TEXT, dosage_form TEXT, drap_reg_no TEXT, brand TEXT, size TEXT,
        trade_price REAL NOT NULL DEFAULT 0, retail_price REAL, cost REAL NOT NULL DEFAULT 0, avg_cost REAL NOT NULL DEFAULT 0,
        min_price REAL, sales_tax_rate REAL NOT NULL DEFAULT 0, stock REAL NOT NULL DEFAULT 0, reorder_level REAL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_products_code ON dist_products (tenant_id, code) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_dist_products_company ON dist_products (tenant_id, company_id);
    CREATE INDEX IF NOT EXISTS idx_dist_products_barcode ON dist_products (tenant_id, barcode);

    CREATE TABLE IF NOT EXISTS dist_customers (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, code TEXT NOT NULL, business_name TEXT NOT NULL, owner_name TEXT,
        ntn TEXT, cnic TEXT, mobile TEXT, phone2 TEXT, email TEXT, address TEXT, territory TEXT, salesman_id TEXT,
        tax_class TEXT NOT NULL DEFAULT 'retailer', status TEXT NOT NULL DEFAULT 'active',
        lat REAL, lng REAL, location_accuracy REAL, located_at TEXT, location_source TEXT, located_by TEXT,
        cdsl_no TEXT, cdsl_expiry TEXT, cdsl_status TEXT, cdsl_verified_at TEXT, cdsl_verified_by TEXT,
        atl_status TEXT NOT NULL DEFAULT 'unverified', atl_checked_at TEXT, atl_source TEXT, atl_check_id TEXT,
        credit_limit REAL, opening_balance REAL DEFAULT 0, notes TEXT, created_by TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_customers_code ON dist_customers (tenant_id, code);
    CREATE INDEX IF NOT EXISTS idx_dist_customers_salesman ON dist_customers (tenant_id, salesman_id);

    CREATE TABLE IF NOT EXISTS dist_tax_checks (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, customer_id TEXT NOT NULL, identifier TEXT NOT NULL,
        result TEXT NOT NULL, source TEXT NOT NULL, reference TEXT, checked_by TEXT, checked_at TEXT NOT NULL, note TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dist_tax_checks_customer ON dist_tax_checks (tenant_id, customer_id, checked_at);

    CREATE TABLE IF NOT EXISTS dist_salesmen (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT, code TEXT NOT NULL, name TEXT NOT NULL, mobile TEXT,
        territory TEXT, company_ids TEXT, monthly_target REAL DEFAULT 0, employment TEXT, is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_salesmen_code ON dist_salesmen (tenant_id, code) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_salesmen_user ON dist_salesmen (tenant_id, user_id) WHERE user_id IS NOT NULL AND deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS dist_targets (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, salesman_id TEXT NOT NULL, month TEXT NOT NULL, amount REAL NOT NULL,
        set_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_targets ON dist_targets (tenant_id, salesman_id, month);

    CREATE TABLE IF NOT EXISTS dist_loc_sessions (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, salesman_id TEXT NOT NULL, status TEXT NOT NULL,
        started_at TEXT NOT NULL, stopped_at TEXT, stop_reason TEXT, last_point_at TEXT, user_agent TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dist_loc_sessions ON dist_loc_sessions (tenant_id, salesman_id, status);

    CREATE TABLE IF NOT EXISTS dist_loc_points (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, session_id TEXT NOT NULL, salesman_id TEXT NOT NULL,
        lat REAL NOT NULL, lng REAL NOT NULL, accuracy REAL, device_at TEXT, recorded_at TEXT NOT NULL, flag TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dist_loc_points ON dist_loc_points (tenant_id, salesman_id, recorded_at);

    CREATE TABLE IF NOT EXISTS dist_bookings (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, booking_no INTEGER NOT NULL, client_ref TEXT,
        salesman_id TEXT, customer_id TEXT NOT NULL, company_id TEXT, status TEXT NOT NULL, date TEXT NOT NULL,
        gross REAL NOT NULL DEFAULT 0, discount REAL NOT NULL DEFAULT 0, sales_tax REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0,
        notes TEXT, loc_point_id TEXT, loc_lat REAL, loc_lng REAL, loc_accuracy REAL, loc_recorded_at TEXT,
        submitted_at TEXT, decided_by TEXT, decided_at TEXT, decision_note TEXT, invoice_id TEXT, created_by TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_bookings_no ON dist_bookings (tenant_id, booking_no);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_bookings_ref ON dist_bookings (tenant_id, client_ref) WHERE client_ref IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_dist_bookings_salesman ON dist_bookings (tenant_id, salesman_id, date);

    CREATE TABLE IF NOT EXISTS dist_booking_items (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, booking_id TEXT NOT NULL, product_id TEXT NOT NULL,
        code TEXT, name TEXT NOT NULL, unit TEXT, qty REAL NOT NULL, price REAL NOT NULL, discount REAL NOT NULL DEFAULT 0,
        sales_tax_rate REAL NOT NULL DEFAULT 0, sales_tax REAL NOT NULL DEFAULT 0, line_total REAL NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dist_booking_items ON dist_booking_items (tenant_id, booking_id);

    CREATE TABLE IF NOT EXISTS dist_booking_events (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, booking_id TEXT NOT NULL, from_status TEXT, to_status TEXT NOT NULL,
        user_id TEXT, user_name TEXT, note TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dist_booking_events ON dist_booking_events (tenant_id, booking_id);

    CREATE TABLE IF NOT EXISTS dist_docs (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, doc_type TEXT NOT NULL, doc_no INTEGER NOT NULL, date TEXT NOT NULL,
        party_type TEXT NOT NULL, party_id TEXT NOT NULL, party_name TEXT, party_ntn TEXT, party_cnic TEXT, party_address TEXT,
        salesman_id TEXT, booking_id TEXT, ref_doc_id TEXT, supplier_invoice_no TEXT, description TEXT,
        gross REAL NOT NULL DEFAULT 0, discount REAL NOT NULL DEFAULT 0, sales_tax REAL NOT NULL DEFAULT 0,
        wht_section TEXT, wht_status TEXT, wht_rate REAL NOT NULL DEFAULT 0, wht_base REAL NOT NULL DEFAULT 0, wht_amount REAL NOT NULL DEFAULT 0,
        wht_overridden INTEGER NOT NULL DEFAULT 0, tax_snapshot TEXT,
        total REAL NOT NULL DEFAULT 0, paid REAL NOT NULL DEFAULT 0, balance REAL NOT NULL DEFAULT 0, cost_total REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'final', created_by TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_docs_no ON dist_docs (tenant_id, doc_type, doc_no);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_docs_booking ON dist_docs (tenant_id, booking_id) WHERE booking_id IS NOT NULL AND doc_type = 'sale';
    CREATE INDEX IF NOT EXISTS idx_dist_docs_party ON dist_docs (tenant_id, party_type, party_id);
    CREATE INDEX IF NOT EXISTS idx_dist_docs_date ON dist_docs (tenant_id, doc_type, date);

    CREATE TABLE IF NOT EXISTS dist_doc_items (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, doc_id TEXT NOT NULL, product_id TEXT NOT NULL, ref_item_id TEXT,
        code TEXT, name TEXT NOT NULL, unit TEXT, company_id TEXT, category_id TEXT, batch_no TEXT, expiry TEXT,
        qty REAL NOT NULL, price REAL NOT NULL, discount REAL NOT NULL DEFAULT 0, sales_tax_rate REAL NOT NULL DEFAULT 0,
        sales_tax REAL NOT NULL DEFAULT 0, line_total REAL NOT NULL, cost REAL NOT NULL DEFAULT 0, returned_qty REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dist_doc_items ON dist_doc_items (tenant_id, doc_id);

    CREATE TABLE IF NOT EXISTS dist_payments (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, party_type TEXT NOT NULL, party_id TEXT NOT NULL, doc_id TEXT,
        amount REAL NOT NULL, method TEXT NOT NULL, date TEXT NOT NULL, reference TEXT, note TEXT, created_by TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dist_payments_party ON dist_payments (tenant_id, party_type, party_id);

    CREATE TABLE IF NOT EXISTS dist_stock_moves (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, product_id TEXT NOT NULL, qty REAL NOT NULL, reason TEXT NOT NULL,
        doc_id TEXT, doc_item_id TEXT, unit_cost REAL, note TEXT, created_by TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_stock_moves_line ON dist_stock_moves (tenant_id, doc_item_id, reason) WHERE doc_item_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_dist_stock_moves_product ON dist_stock_moves (tenant_id, product_id);

    CREATE TABLE IF NOT EXISTS dist_user_perms (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, perms TEXT NOT NULL, editable_customer_fields TEXT,
        updated_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_dist_user_perms ON dist_user_perms (tenant_id, user_id);

    CREATE TABLE IF NOT EXISTS dist_audit (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT, user_name TEXT, action TEXT NOT NULL,
        record_type TEXT, record_id TEXT, field TEXT, old_value TEXT, new_value TEXT, reason TEXT, detail TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dist_audit ON dist_audit (tenant_id, created_at);
    "#
}

/// Per-line billed discount and tax (fixed at payment, used for refunds and
/// PRA line values) and the refunded flag.
fn schema_sql_v27() -> &'static str {
    r#"
    ALTER TABLE rest_order_items ADD COLUMN line_discount REAL DEFAULT 0;
    ALTER TABLE rest_order_items ADD COLUMN line_tax REAL DEFAULT 0;
    ALTER TABLE rest_order_items ADD COLUMN refunded INTEGER DEFAULT 0;
    "#
}

/// v20 only trimmed spaces, so names with line breaks or repeated spaces were
/// kept as separate entries. Re-key every name on its whitespace-normalized
/// form (same rule as normalizeGenericName in the app: any run of
/// whitespace -> one space) and drop the unnormalized copies. Idempotent.
fn schema_sql_v21() -> &'static str {
    r#"
    INSERT OR IGNORE INTO generic_names (id, name, created_at, updated_at)
    SELECT 'gn-' || lower(hex(UPPER(n))), n, '2026-10-23T00:00:00.000Z', '2026-10-23T00:00:00.000Z'
    FROM (
        SELECT TRIM(REPLACE(REPLACE(REPLACE(REPLACE(
                 REPLACE(REPLACE(REPLACE(REPLACE(name, char(13), ' '), char(10), ' '), char(9), ' '), char(160), ' '),
                 '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')) AS n
        FROM generic_names WHERE deleted_at IS NULL
    )
    WHERE n <> ''
    GROUP BY UPPER(n);
    DELETE FROM generic_names
    WHERE id <> 'gn-' || lower(hex(UPPER(TRIM(REPLACE(REPLACE(REPLACE(REPLACE(
                 REPLACE(REPLACE(REPLACE(REPLACE(name, char(13), ' '), char(10), ' '), char(9), ' '), char(160), ' '),
                 '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')))));
    "#
}

/// Multi-tenant support: a Super Admin creates pharmacy accounts ("tenants"),
/// each with a login and a subscription plan (which modules they can use, how
/// many staff logins, an expiry, a monthly invoice cap). `categories` /
/// `sub_categories` / `uoms` / `products` stay global/shared on purpose — the
/// medicine catalog is meant to be visible to every tenant. Every other
/// business table gets a `tenant_id` column so stock, pricing, and sales stay
/// private per tenant. Pre-existing data (from before this migration) is
/// backfilled onto a single "Legacy" tenant/plan so nothing is lost — the
/// app's first-run Setup screen then creates real login credentials for it.
fn schema_sql_v9() -> &'static str {
    r#"
    CREATE TABLE IF NOT EXISTS subscription_plans (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        price REAL NOT NULL DEFAULT 0,
        duration_days INTEGER NOT NULL DEFAULT 30,
        allowed_modules TEXT NOT NULL DEFAULT '[]',
        max_staff_logins INTEGER NOT NULL DEFAULT 1,
        max_invoices_per_month INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS tenants (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        owner_name TEXT,
        phone TEXT,
        email TEXT,
        address TEXT,
        subscription_plan_id TEXT REFERENCES subscription_plans(id),
        subscription_status TEXT NOT NULL DEFAULT 'active',
        subscription_started_at TEXT,
        subscription_expires_at TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        tenant_id TEXT REFERENCES tenants(id),
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('super_admin','owner','staff')),
        display_name TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_users_tenant ON users (tenant_id);

    ALTER TABLE product_batches ADD COLUMN tenant_id TEXT;
    ALTER TABLE price_list ADD COLUMN tenant_id TEXT;
    ALTER TABLE customers ADD COLUMN tenant_id TEXT;
    ALTER TABLE suppliers ADD COLUMN tenant_id TEXT;
    ALTER TABLE staff ADD COLUMN tenant_id TEXT;
    ALTER TABLE salesmen ADD COLUMN tenant_id TEXT;
    ALTER TABLE banks ADD COLUMN tenant_id TEXT;
    ALTER TABLE bank_ledger_entries ADD COLUMN tenant_id TEXT;
    ALTER TABLE cash_register_entries ADD COLUMN tenant_id TEXT;
    ALTER TABLE invoices ADD COLUMN tenant_id TEXT;
    ALTER TABLE invoice_items ADD COLUMN tenant_id TEXT;
    ALTER TABLE orders ADD COLUMN tenant_id TEXT;
    ALTER TABLE order_items ADD COLUMN tenant_id TEXT;
    ALTER TABLE purchases ADD COLUMN tenant_id TEXT;
    ALTER TABLE purchase_items ADD COLUMN tenant_id TEXT;
    ALTER TABLE expense_categories ADD COLUMN tenant_id TEXT;
    ALTER TABLE expenses ADD COLUMN tenant_id TEXT;
    ALTER TABLE revenue_categories ADD COLUMN tenant_id TEXT;
    ALTER TABLE revenues ADD COLUMN tenant_id TEXT;
    ALTER TABLE salaries ADD COLUMN tenant_id TEXT;
    ALTER TABLE ledger_adjustments ADD COLUMN tenant_id TEXT;
    ALTER TABLE tasks ADD COLUMN tenant_id TEXT;
    ALTER TABLE attendance ADD COLUMN tenant_id TEXT;
    ALTER TABLE audits ADD COLUMN tenant_id TEXT;
    ALTER TABLE audit_items ADD COLUMN tenant_id TEXT;
    ALTER TABLE product_suppliers ADD COLUMN tenant_id TEXT;
    ALTER TABLE financial_closings ADD COLUMN tenant_id TEXT;
    ALTER TABLE delete_history ADD COLUMN tenant_id TEXT;
    ALTER TABLE backups ADD COLUMN tenant_id TEXT;

    CREATE INDEX IF NOT EXISTS idx_invoices_tenant ON invoices (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_customers_tenant ON customers (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_suppliers_tenant ON suppliers (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_purchases_tenant ON purchases (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_product_batches_tenant ON product_batches (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_price_list_tenant ON price_list (tenant_id);

    INSERT OR IGNORE INTO subscription_plans
        (id, name, description, price, duration_days, allowed_modules, max_staff_logins, max_invoices_per_month, created_at, updated_at)
    VALUES
        ('plan-legacy-default', 'Legacy (Unlimited)', 'Auto-created for data that existed before multi-tenant support was added.', 0, 36500,
         '["dashboard","invoices","quotation","order","purchase","products","stock","customers","suppliers","staff","cash_register","banks","expenses","other_revenue","tasks","salesman","reports","utilities","settings"]',
         50, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');

    INSERT OR IGNORE INTO tenants
        (id, name, owner_name, subscription_plan_id, subscription_status, subscription_started_at, subscription_expires_at, is_active, created_at, updated_at)
    VALUES
        ('tenant-default', 'My Pharmacy', NULL, 'plan-legacy-default', 'active', '2026-01-01T00:00:00.000Z', '2126-01-01T00:00:00.000Z', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');

    UPDATE product_batches SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE price_list SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE customers SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE suppliers SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE staff SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE salesmen SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE banks SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE bank_ledger_entries SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE cash_register_entries SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE invoices SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE invoice_items SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE orders SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE order_items SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE purchases SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE purchase_items SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE expense_categories SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE expenses SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE revenue_categories SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE revenues SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE salaries SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE ledger_adjustments SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE tasks SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE attendance SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE audits SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE audit_items SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE product_suppliers SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE financial_closings SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE delete_history SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    UPDATE backups SET tenant_id = 'tenant-default' WHERE tenant_id IS NULL;
    "#
}

/// The full schema of the single database shared by Pharmacy POS, Hospital and
/// Clinic. scripts/migrate-turso.cjs applies the same versions to Turso.
fn all_migrations() -> Vec<Migration> {
    vec![
        Migration {
            version: 1,
            description: "initial_schema",
            sql: schema_sql(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "product_suppliers",
            sql: schema_sql_v2(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "invoice_original_invoice_id",
            sql: schema_sql_v3(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "invoice_quotation_fields",
            sql: schema_sql_v4(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "purchase_original_purchase_id",
            sql: schema_sql_v5(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "sub_category_flat_discount_pct",
            sql: schema_sql_v6(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "financial_closings",
            sql: schema_sql_v7(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 8,
            description: "sub_category_default_secondary_unit",
            sql: schema_sql_v8(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "multi_tenant_auth_and_subscriptions",
            sql: schema_sql_v9(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "tenant_mrp_discount_pct",
            sql: schema_sql_v10(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 11,
            description: "tenant_source_tenant_id",
            sql: schema_sql_v11(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 12,
            description: "user_permissions",
            sql: schema_sql_v12(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 13,
            description: "invoice_fbr_invoice_no",
            sql: schema_sql_v13(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 14,
            description: "product_fbr_fields",
            sql: schema_sql_v14(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 15,
            description: "invoice_buyer_fields",
            sql: schema_sql_v15(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 16,
            description: "product_is_narcotic",
            sql: schema_sql_v16(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 17,
            description: "product_fbr_data_corrections",
            sql: schema_sql_v17(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 18,
            description: "product_exempt_sro_serial_81",
            sql: schema_sql_v18(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 19,
            description: "product_drap_fields",
            sql: schema_sql_v19(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 20,
            description: "generic_names",
            sql: schema_sql_v20(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 21,
            description: "generic_names_whitespace_normalize",
            sql: schema_sql_v21(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 22,
            description: "product_fbr_qty_factor_and_non_medicine_fixes",
            sql: schema_sql_v22(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 23,
            description: "user_denied_actions",
            sql: schema_sql_v23(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 24,
            description: "purchase_drafts",
            sql: schema_sql_v24(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 25,
            description: "tenant_controls",
            sql: schema_sql_v25(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 26,
            description: "restaurant_module",
            sql: schema_sql_v26(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 27,
            description: "restaurant_line_amounts",
            sql: schema_sql_v27(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 28,
            description: "electric_store_module",
            sql: schema_sql_v28(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 29,
            description: "catalog_tenant_ownership",
            sql: schema_sql_v29(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 30,
            description: "distributor_module",
            sql: schema_sql_v30(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 31,
            description: "shared_catalog_groups",
            sql: schema_sql_v31(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 32,
            description: "backfill_catalog_group",
            sql: schema_sql_v32(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 33,
            description: "customer_contractor_fields",
            sql: schema_sql_v33(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 34,
            description: "clinic_module",
            sql: schema_sql_v34(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 35,
            description: "hospital_module",
            sql: schema_sql_v35(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 36,
            description: "hospital_departments_lab_radiology_and_nullable_clinic_fks",
            sql: schema_sql_v36(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 37,
            description: "clinic_appointments_nullable_doctor",
            sql: schema_sql_v37(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 38,
            description: "pharmacy_rx_items_mailbox",
            sql: schema_sql_v38(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 39,
            description: "rx_items_owner_columns_for_sync",
            sql: schema_sql_v39(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 40,
            description: "hospital_hr_opd_doctor_desk",
            sql: schema_sql_v40(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 41,
            description: "lab_performing_tests",
            sql: schema_sql_v41(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 42,
            description: "lab_requests_reports_collection_centers",
            sql: schema_sql_v42(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 43,
            description: "admissions_and_surgery_bookings",
            sql: schema_sql_v43(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 44,
            description: "cbc_panel_report_qr_radiology_studies",
            sql: schema_sql_v44(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 45,
            description: "surgery_invoices",
            sql: schema_sql_v45(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 46,
            description: "admission_source_index_and_shared_db_indexes",
            sql: schema_sql_v46(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 47,
            description: "admission_confirmation_by_head_nurse",
            sql: schema_sql_v47(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 48,
            description: "msds_forms_checklists_vitals",
            sql: schema_sql_v48(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 49,
            description: "inpatient_medication_orders_and_mar",
            sql: schema_sql_v49(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 50,
            description: "theatre_anaesthesia_records",
            sql: schema_sql_v50(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 51,
            description: "server_audit_log",
            sql: schema_sql_v51(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 52,
            description: "ipc_hand_hygiene_and_sterilization",
            sql: schema_sql_v52(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 53,
            description: "hospital_blood_bank",
            sql: schema_sql_v53(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 54,
            description: "hospital_emergency_quality",
            sql: schema_sql_v54(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 55,
            description: "hospital_facility_hr_documents",
            sql: schema_sql_v55(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 56,
            description: "hospital_medication_management",
            sql: schema_sql_v56(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 57,
            description: "hospital_record_releases",
            sql: schema_sql_v57(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 58,
            description: "hospital_cash_closings",
            sql: schema_sql_v58(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 59,
            description: "radiology_portal",
            sql: schema_sql_v59(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 60,
            description: "product_batch_expiry_changes",
            sql: schema_sql_v60(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 61,
            description: "purchase_items_bonus_qty",
            sql: schema_sql_v61(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 62,
            description: "salesmen_user_target",
            sql: schema_sql_v62(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 63,
            description: "clinic_services_orders",
            sql: schema_sql_v63(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 64,
            description: "clinic_orders_components",
            sql: schema_sql_v64(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 65,
            description: "clinic_admission_advice",
            sql: schema_sql_v65(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 66,
            description: "pharmacy_link_tokens",
            sql: schema_sql_v66(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 67,
            description: "lab_banquet_mobile_cloth",
            sql: schema_sql_v67(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 68,
            description: "products_fbr_article_name",
            sql: schema_sql_v68(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 69,
            description: "contractor_medicine_invoices",
            sql: schema_sql_v69(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 70,
            description: "sub_supers",
            sql: schema_sql_v70(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 71,
            description: "site_queries",
            sql: schema_sql_v71(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 72,
            description: "lab_visit_public_token",
            sql: schema_sql_v72(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 73,
            description: "seo_manager",
            sql: schema_sql_v73(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 74,
            description: "seo_analytics",
            sql: schema_sql_v74(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 75,
            description: "password_recovery",
            sql: schema_sql_v75(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 76,
            description: "website_store",
            sql: schema_sql_v76(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 77,
            description: "plans_addons_mail",
            sql: schema_sql_v77(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 78,
            description: "plan_annual_style_fbr_addon",
            sql: schema_sql_v78(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 79,
            description: "multi_branch",
            sql: schema_sql_v79(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 80,
            description: "online_payments",
            sql: schema_sql_v80(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 81,
            description: "offline_desktop",
            sql: schema_sql_v81(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 82,
            description: "purchase_line_discount",
            sql: schema_sql_v82(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 83,
            description: "customer_extra_discount",
            sql: schema_sql_v83(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 84,
            description: "offline_history_indexes",
            sql: schema_sql_v84(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 85,
            description: "fbr_gateway_credentials_submissions",
            sql: schema_sql_v85(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 86,
            description: "fbr_sandbox_scenario_testing",
            sql: schema_sql_v86(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 87,
            description: "offline_tenants_licenses",
            sql: schema_sql_v87(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 88,
            description: "data_changes_log",
            sql: schema_sql_v88(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 89,
            description: "distribution_upgrade",
            sql: schema_sql_v89(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 90,
            description: "distribution_schemes_delivery",
            sql: schema_sql_v90(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 91,
            description: "pra_eims_server",
            sql: schema_sql_v91(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 92,
            description: "pra_findings",
            sql: schema_sql_v92(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 93,
            description: "ultrasound_structured_reports",
            sql: schema_sql_v93(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 94,
            description: "pharmacy_doctor_flat_discount_audits",
            sql: schema_sql_v94(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 95,
            description: "pharmacy_pre_invoices",
            sql: schema_sql_v95(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 96,
            description: "pharmacy_insurance",
            sql: schema_sql_v96(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 97,
            description: "hospital_mr_number_and_shares",
            sql: schema_sql_v97(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 98,
            description: "hospital_brand_selections",
            sql: schema_sql_v98(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 99,
            description: "hospital_surgery_shares",
            sql: schema_sql_v99(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 100,
            description: "hospital_vendors_service_bills",
            sql: schema_sql_v100(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 101,
            description: "hospital_multi_role_ordering_share",
            sql: schema_sql_v101(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 102,
            description: "staff_qualification",
            sql: schema_sql_v102(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 103,
            description: "hospital_stores",
            sql: schema_sql_v103(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 104,
            description: "hospital_store_indents",
            sql: schema_sql_v104(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 105,
            description: "hospital_staff_work_schedule",
            sql: schema_sql_v105(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 106,
            description: "hospital_indent_receiver",
            sql: schema_sql_v106(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 107,
            description: "hospital_payroll_records",
            sql: schema_sql_v107(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 108,
            description: "hospital_salary_payment_history",
            sql: schema_sql_v108(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 109,
            description: "hospital_purchase_orders_vendor_portal",
            sql: schema_sql_v109(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 110,
            description: "eprocurement_shared_vendors_items",
            sql: schema_sql_v110(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 111,
            description: "eprocurement_vendor_registration",
            sql: schema_sql_v111(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 112,
            description: "duplicate_products_merge",
            sql: schema_sql_v112(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 113,
            description: "offline_device_data_path",
            sql: schema_sql_v113(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 114,
            description: "shared_catalog_prices",
            sql: schema_sql_v114(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 115,
            description: "large_catalogue_indexes",
            sql: schema_sql_v115(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 116,
            description: "platform_billing",
            sql: schema_sql_v116(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 117,
            description: "business_first_indexes",
            sql: schema_sql_v117(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 118,
            description: "supplier_directory_links",
            sql: schema_sql_v118(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 119,
            description: "supplier_directory",
            sql: schema_sql_v119(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 120,
            description: "dist_stay_state",
            sql: schema_sql_v120(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 121,
            description: "invoice delivery challan date",
            sql: schema_sql_v121(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 122,
            description: "contractor invoice product warranties",
            sql: schema_sql_v122(),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 123,
            description: "Contractor invoice print date option",
            sql: schema_sql_v123(),
            kind: MigrationKind::Up,
        },
    ]
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:pharmacy.db", all_migrations())
                .build(),
        )
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![print::print_silent, print::print_to_pdf])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
