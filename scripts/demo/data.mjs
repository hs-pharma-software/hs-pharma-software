/**
 * The demo database: the app's real tables (every migration in
 * src-tauri/src/lib.rs), one made-up business of each type, an owner and a
 * limited staff login for each, and a little sample activity.
 * Everything in it is invented.
 */
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { BUSINESS_TYPES } from "../../src/config/businessTypes.ts";

/** Short login names, and what the limited staff login of each type may open. */
const LOGINS = {
  retail_pharmacy: ["pharmacy", ["dashboard", "customers", "invoices"]],
  medical_store: ["medstore", ["dashboard", "customers", "invoices"]],
  hospital_pharmacy: ["hosp-pharmacy", ["dashboard", "customers", "invoices"]],
  general_store: ["general", ["dashboard", "customers", "invoices"]],
  contractor: ["contractor", ["dashboard", "customers", "invoices"]],
  restaurant: ["restaurant", ["dashboard", "restaurant_pos", "customers"]],
  electronics_solar: ["electric", ["dashboard", "es_sales", "es_parties"]],
  distributor: ["distributor", ["dashboard", "dist_sales", "dist_customers"]],
  hospital: ["hospital", ["hospital_dashboard", "hospital_reception", "invoices"]],
  clinic: ["clinic", ["clinic_dashboard", "clinic_patients", "invoices"]],
  mobile_shop: ["mobile", ["dashboard", "customers", "invoices"]],
  cloth_store: ["cloth", ["dashboard", "customers", "invoices"]],
  lab: ["lab", ["lab_dashboard", "lab_reception", "lab_bills"]],
  radiology_center: ["radiology", ["hospital_radiology_orders", "hospital_patients"]],
  banquet_hall: ["marquee", ["banquet_dashboard", "banquet_bookings"]],
};

export function buildDemoDatabase(file, root, password) {
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
  const source = readFileSync(new URL("src-tauri/src/lib.rs", root), "utf8");
  let version = 0;
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, label TEXT, source TEXT NOT NULL, applied_at TEXT NOT NULL, verified_at TEXT)`);
  for (let v = 1; ; v++) {
    const name = v === 1 ? "schema_sql" : `schema_sql_v${v}`;
    const m = new RegExp(`fn ${name}\\(\\)[^{]*\\{\\s*r#"([\\s\\S]*?)"#`).exec(source);
    if (!m) break;
    db.exec(m[1]);
    version = v;
  }
  const now = new Date().toISOString();
  db.prepare(`INSERT OR REPLACE INTO schema_migrations (version, label, source, applied_at, verified_at) VALUES (?, 'demo', 'demo', ?, ?)`).run(version, now, now);

  const day = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const tables = new Map();
  /** Inserts a row, leaving out columns the table lacks and filling required ones. */
  function insert(table, row) {
    if (!tables.has(table)) tables.set(table, db.prepare(`SELECT name, type, "notnull" AS required, dflt_value AS fallback FROM pragma_table_info('${table}')`).all());
    const columns = tables.get(table);
    if (!columns.length) throw new Error(`No table ${table}`);
    const full = { created_at: now, updated_at: now, ...row };
    for (const c of columns) {
      if (c.required && c.fallback === null && full[c.name] === undefined) full[c.name] = /INT|REAL|NUM/i.test(c.type) ? 0 : "";
    }
    const keys = columns.map((c) => c.name).filter((k) => full[k] !== undefined);
    db.prepare(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).run(...keys.map((k) => full[k]));
  }

  function user(id, tenantId, username, role, displayName, permissions) {
    const salt = randomBytes(16).toString("hex");
    insert("users", {
      id, tenant_id: tenantId, username, role, display_name: displayName, is_active: 1,
      password_salt: salt, password_hash: createHash("sha256").update(`${salt}:${password}`).digest("hex"),
      permissions: permissions ? JSON.stringify(permissions) : null, denied_actions: permissions ? "[]" : null,
    });
  }

  const logins = [{ business: "MAVIN.pk (Super Admin)", owner: "admin", staff: null }];
  user("demo-admin", null, "admin", "super_admin", "Demo Admin", null);

  for (const type of BUSINESS_TYPES) {
    const [short, staffMay] = LOGINS[type.id] ?? [type.id, ["dashboard"]];
    const t = `demo-${short}`;
    const name = `Demo ${type.label.split(/[/—(]/)[0].trim()}`;
    insert("tenants", {
      id: t, name, owner_name: "Demo Owner", business_type: type.id, subscription_status: "active", subscription_expires_at: "2099-12-31",
      allowed_modules: JSON.stringify(type.defaultModules), phone: "0300-0000000", address: "Sample address",
    });
    user(`${t}-owner`, t, short, "owner", "Demo Owner", null);
    user(`${t}-staff`, t, `${short}-staff`, "staff", "Demo Staff", staffMay);
    logins.push({ business: name, owner: short, staff: `${short}-staff` });
    sample(type.id, t, insert, day);
  }
  billingDemo(db);
  db.close();
  return { version, logins };
}

/** Super Admin billing: packages, a few of them ending or ended, MAVIN's
 * invented account details and invoices at every stage. */
export function billingDemo(db) {
  const now = new Date().toISOString();
  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const plan = db.prepare(`INSERT OR REPLACE INTO subscription_plans (id, name, price, duration_days, allowed_modules, created_at, updated_at) VALUES (?, ?, ?, ?, '[]', ?, ?)`);
  plan.run("demo-plan-basic", "Basic", 2000, 30, now, now);
  plan.run("demo-plan-standard", "Standard", 3500, 30, now, now);
  const set = db.prepare(`UPDATE tenants SET subscription_plan_id = ?, subscription_expires_at = ?, phone = ? WHERE id = ?`);
  db.prepare(`SELECT id FROM tenants WHERE id LIKE 'demo-%' ORDER BY id`).all().forEach((t, n) => set.run(n % 2 ? "demo-plan-basic" : "demo-plan-standard", day(60 + n * 9), `0300-${String(1000000 + n * 137).slice(-7)}`, t.id));
  for (const [id, ends] of [["demo-pharmacy", 5], ["demo-medstore", 12], ["demo-general", 2], ["demo-mobile", -4], ["demo-marquee", -35]]) {
    db.prepare(`UPDATE tenants SET subscription_expires_at = ? WHERE id = ?`).run(`${day(ends)}T12:00:00.000Z`, id);
  }
  db.prepare(`INSERT OR REPLACE INTO platform_settings (key, value, updated_at) VALUES ('billing', ?, ?)`).run(JSON.stringify({
    company: { name: "MAVIN.pk", address: "Sample office address", city: "Lahore", phone: "0300-0000000" },
    bank: { bankName: "Sample Bank", accountTitle: "MAVIN (demo)", accountNo: "0000-0000000", jazzcash: "0300-0000000" },
  }), now);
  db.exec(`DELETE FROM platform_invoices; DELETE FROM platform_payments; DELETE FROM platform_reminders;`);
  const invoice = db.prepare(`INSERT INTO platform_invoices (id, invoice_no, number, tenant_id, tenant_name, tenant_owner, tenant_phone, issue_date, due_date, plan_id, plan_name, renew_days, lines, subtotal, total, paid, status, paid_at, created_at, updated_at)
    SELECT ?, ?, ?, t.id, t.name, t.owner_name, t.phone, ?, ?, p.id, p.name, 30, json_array(json_object('description', p.name || ' package — 30 days', 'qty', 1, 'rate', p.price)), p.price, p.price, ?, ?, ?, ?, ?
    FROM tenants t JOIN subscription_plans p ON p.id = t.subscription_plan_id WHERE t.id = ?`);
  const payment = db.prepare(`INSERT INTO platform_payments (id, invoice_id, tenant_id, amount, method, paid_on, created_at) SELECT ?, id, tenant_id, ?, ?, ?, ? FROM platform_invoices WHERE id = ?`);
  [["demo-restaurant", -200], ["demo-electric", -150], ["demo-pharmacy", -95], ["demo-lab", -62], ["demo-clinic", -33], ["demo-hospital", -3],
    ["demo-mobile", -20], ["demo-medstore", -2], ["demo-marquee", -50]].forEach(([tenant, at], n) => {
    const id = `demo-inv-${n + 1}`, paid = n < 6;
    const price = db.prepare(`SELECT p.price FROM tenants t JOIN subscription_plans p ON p.id = t.subscription_plan_id WHERE t.id = ?`).get(tenant)?.price;
    if (!price) return;
    invoice.run(id, n + 1, `MVN-${String(n + 1).padStart(4, "0")}`, day(at), day(at + 7), paid ? price : 0, paid ? "paid" : "pending", paid ? `${day(at)}T10:00:00.000Z` : null, now, now, tenant);
    if (paid) payment.run(`demo-pay-${n + 1}`, price, n % 2 ? "JazzCash" : "Bank transfer", day(at), now, id);
  });
}

/** A lab's work: tests, and visits at every stage over the last weeks. */
function labWork(row, id) {
  const tests = [["t0", "Complete Blood Count (CBC)", 800, "Blood (EDTA)"], ["t1", "Blood Sugar (Fasting)", 300, "Blood (fluoride)"], ["t2", "Urine R/E", 250, "Urine"], ["t3", "Lipid Profile", 1500, "Serum"]];
  tests.forEach(([k, name, rate, sample]) => row("clinic_services", k, { name, category: "lab", rate, sample_type: sample, billing_unit: "per test", is_active: 1 }));
  const pad = (n) => String(n).padStart(2, "0");
  const ago = (hours) => new Date(Date.now() - hours * 3_600_000);
  const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  let order = 0;
  // [hours ago, priority, patient, [[test, stage, hours to sample, hours to release]]]
  const visits = [
    [2.5, "stat", 0, [[0, "ordered"], [1, "ordered"]]],
    [5, "routine", 1, [[0, "collected", 0.5], [2, "ordered"]]],
    [8, "urgent", 2, [[3, "performed", 1], [1, "performed", 1]]],
    [27, "routine", 0, [[0, "reported", 0.4, 5], [1, "reported", 0.4, 3]]],
    [75, "routine", 1, [[3, "reported", 1.5, 26], [2, "reported", 0.3, 2]]],
    [150, "urgent", 2, [[0, "reported", 0.2, 2.5], [3, "reported", 0.5, 8]]],
    [320, "routine", 0, [[1, "reported", 0.6, 4], [0, "reported", 0.7, 7]]],
  ];
  visits.forEach(([hours, priority, patient, lines], v) => {
    const at = ago(hours);
    const no = `LV-${local(at).slice(0, 10).replace(/-/g, "")}-${String(v + 1).padStart(3, "0")}`;
    row("lab_visits", `lv${v}`, { visit_no: no, patient_id: id(`pt${patient}`), priority, status: "registered", referred_by: "Sample Doctor", created_at: at.toISOString(), updated_at: at.toISOString() });
    for (const [t, status, toSample, toRelease] of lines) {
      const [, name, rate] = tests[t];
      const collected = status === "ordered" ? null : local(ago(hours - (toSample ?? 0)));
      const verified = status === "reported" ? local(ago(hours - toSample - toRelease)) : null;
      row("clinic_orders", `lo${order}`, {
        order_no: `L-${++order}`, patient_id: id(`pt${patient}`), service_id: id(`t${t}`), kind: "lab", name, qty: 1, rate, amount: rate, status, priority,
        ordered_at: local(at), ordered_by: "Demo Staff", lab_visit_id: id(`lv${v}`), collected_at: collected, collected_by: collected ? "Sample Technologist" : null,
        verified_at: verified, verified_by: verified ? "Sample Pathologist" : null, reported_at: verified, reported_by: verified ? "Sample Pathologist" : null,
        result_value: status === "ordered" || status === "collected" ? null : "12", created_at: at.toISOString(), updated_at: at.toISOString(),
      });
    }
  });
}

const PEOPLE = [["Sample Customer A", "03000000001"], ["Sample Customer B", "03000000002"], ["Sample Customer C", ""]];

function sample(type, t, insert, day) {
  const id = (name) => `${t}-${name}`;
  const row = (table, name, data) => insert(table, { id: id(name), tenant_id: t, ...data });
  row("expenses", "e1", { date: day(-1), amount: 850, description: "Sample electricity bill", payment_method: "cash" });

  const shop = () => {
    const goods = type === "cloth_store" ? ["Sample Lawn Suit", "Sample Cotton Kurta", "Sample Shawl", "Sample Dupatta"]
      : type === "mobile_shop" ? ["Sample Phone Charger", "Sample Handsfree", "Sample Phone Cover", "Sample Power Bank"]
      : type === "general_store" ? ["Sample Rice 1kg", "Sample Cooking Oil 1L", "Sample Soap", "Sample Tea 500g"]
      : type === "contractor" ? ["Sample Cement Bag", "Sample Steel Bar", "Sample Paint 4L", "Sample Pipe"]
      : ["Sample Pain Tablet 500mg", "Sample Antibiotic 625mg", "Sample Cough Syrup", "Sample Antacid 20mg"];
    row("suppliers", "s1", { name: "Sample Supplier", phone: "03000000009", opening_balance: 5000, balance_type: "payable" });
    PEOPLE.forEach(([name, phone], i) => row("customers", `c${i}`, { name, phone, opening_balance: i * 700, balance_type: "receivable" }));
    row("purchases", "pu1", { purchase_no: 1, date: day(-20), supplier_id: id("s1"), payable: 6000, paid_amount: 6000, balance: 0, is_return: 0 });
    goods.forEach((name, i) => {
      const price = 20 + i * 35;
      row("products", `p${i}`, { name, company_name: "Sample Company", packing: 1, max_stock_qty: 100, barcode: `200000000000${i}` });
      row("product_batches", `b${i}`, { product_id: id(`p${i}`), batch_no: `S${i + 1}`, qty: [140, 8, 0, 60][i], expiry_date: day([400, 40, 200, 700][i]), purchase_price: price * 0.8 });
      row("price_list", `pl${i}`, { product_id: id(`p${i}`), sale_price: price, wholesale_price: price * 0.95, mrp: price });
      row("purchase_items", `pi${i}`, { purchase_id: id("pu1"), product_id: id(`p${i}`), purchase_price: price * 0.8, received_qty: 100, booked_qty: 100 });
    });
    for (let d = -14; d <= 0; d++) {
      const bill = `i${d + 14}`;
      const lines = [[0, 4 + (d + 20) % 4], [1, 3], [2 + ((d + 20) % 2), 2]];
      const total = lines.reduce((s, [p, q]) => s + (20 + p * 35) * q, 0);
      const credit = d % 5 === 0;
      row("invoices", bill, { invoice_no: d + 15, date: day(d), customer_id: credit ? id("c0") : null, total, payable: total, paid: credit ? 0 : total, balance: credit ? total : 0, is_return: 0, is_memorized: 0, is_quotation: 0, invoice_type: "General" });
      lines.forEach(([p, q], n) => row("invoice_items", `${bill}-${n}`, { invoice_id: id(bill), product_id: id(`p${p}`), qty: q, sale_price: 20 + p * 35, purchase_price: (20 + p * 35) * 0.8, total: (20 + p * 35) * q }));
    }
  };

  switch (type) {
    case "restaurant": {
      row("rest_categories", "cat", { name: "Sample Mains" });
      [["Sample Biryani", 450], ["Sample Karahi", 1200], ["Sample Naan", 40]].forEach(([name, price], i) => row("rest_menu_items", `m${i}`, { category_id: id("cat"), name, price, is_available: 1, code: `M${i + 1}` }));
      row("rest_ingredients", "g0", { name: "Sample Rice", unit: "kg", stock: 4, reorder_level: 10, cost: 300, is_active: 1 });
      for (let i = 1; i <= 4; i++) row("rest_tables", `t${i}`, { name: `T${i}`, status: "available", seats: 4 });
      for (let d = -6; d <= 0; d++) row("rest_orders", `o${d + 6}`, { order_no: d + 7, invoice_no: d + 7, order_type: "dine_in", status: "paid", payment_status: "paid", total: 1690, paid: 1690, gross: 1690, opened_at: `${day(d)}T13:00:00`, invoiced_at: `${day(d)}T14:00:00` });
      break;
    }
    case "electronics_solar":
      row("customers", "c0", { name: "Sample Customer A", phone: "03000000001", opening_balance: 4000, balance_type: "receivable" });
      row("es_products", "p0", { name: "Sample Solar Panel 550W", brand: "Sample", sku: "SP-550", barcode: "3000000000001", stock: 3, reorder_level: 5, price: 22000, cost: 19000, unit: "pcs", is_active: 1 });
      row("es_docs", "d0", { doc_type: "sale", doc_no: 1, date: day(0), party_type: "customer", party_id: id("c0"), party_name: "Sample Customer A", total: 22000, balance: 7000, paid: 15000, status: "final" });
      row("es_doc_items", "i0", { doc_id: id("d0"), product_id: id("p0"), name: "Sample Solar Panel 550W", qty: 1, base_qty: 1, price: 22000, line_total: 22000, cost: 19000 });
      break;
    case "distributor":
      row("dist_companies", "co", { name: "Sample Principal", code: "SP" });
      row("dist_customers", "c0", { business_name: "Sample Retailer", mobile: "03000000001", opening_balance: 9000 });
      row("dist_products", "p0", { company_id: id("co"), name: "Sample Syrup 120ml", code: "SY-1", stock: 6, reorder_level: 20, trade_price: 100, cost: 85, unit: "pcs", is_active: 1 });
      row("dist_docs", "d0", { doc_type: "sale", doc_no: 1, date: day(0), party_type: "customer", party_id: id("c0"), party_name: "Sample Retailer", total: 1000, balance: 1000, status: "final" });
      row("dist_doc_items", "i0", { doc_id: id("d0"), product_id: id("p0"), name: "Sample Syrup 120ml", qty: 10, price: 100, line_total: 1000, cost: 85 });
      break;
    case "hospital":
    case "radiology_center":
      PEOPLE.forEach(([name, phone], i) => row("hospital_patients", `pt${i}`, { name: name.replace("Customer", "Patient"), mr_no: `MR-${i + 1}`, phone, gender: "Female" }));
      if (type === "hospital") {
        row("hospital_episodes", "ep0", { episode_no: "OPD-1", type: "opd", patient_id: id("pt0"), date: day(0), status: "open" });
        row("hospital_episodes", "ep1", { episode_no: "IPD-1", type: "ipd", patient_id: id("pt1"), date: day(-2), status: "open", admission_date: day(-2), bed_no: "B-4" });
        row("invoices", "i0", { invoice_no: 1, date: day(-2), hospital_episode_id: id("ep0"), total: 2500, payable: 2500, balance: 1500, paid: 1000, is_return: 0, is_memorized: 0, is_quotation: 0 });
      } else {
        row("hospital_imaging_orders", "x0", { order_no: "RAD-1", patient_id: id("pt0"), modality: "X-Ray", body_part: "Chest", priority: "routine", status: "pending", ordered_at: new Date().toISOString() });
      }
      break;
    case "clinic":
    case "lab":
      PEOPLE.forEach(([name, phone], i) => row("clinic_patients", `pt${i}`, { name: name.replace("Customer", "Patient"), mrn: `M-${i + 1}`, phone }));
      row("invoices", "i0", { invoice_no: 1, date: day(-1), customer_name: "Sample Patient A", customer_phone: "03000000001", total: 1800, payable: 1800, balance: 800, paid: 1000, is_return: 0, is_memorized: 0, is_quotation: 0 });
      if (type === "clinic") {
        row("clinic_doctors", "dr", { name: "Sample Doctor", is_active: 1 });
        row("clinic_appointments", "a0", { patient_id: id("pt0"), doctor_id: id("dr"), date: day(0), time: "11:00", status: "scheduled", token_no: 1 });
      }
      if (type === "lab") labWork(row, id);
      break;
    case "banquet_hall":
      row("banquet_halls", "h0", { name: "Sample Hall", capacity: 300, is_active: 1 });
      row("banquet_bookings", "b0", { booking_no: 1, customer_name: "Sample Customer A", mobile: "03000000001", event_type: "Walima", event_date: day(3), slot: "dinner", hall_id: id("h0"), guests: 200, total: 350000, paid: 100000, status: "confirmed" });
      row("banquet_payments", "bp0", { booking_id: id("b0"), date: day(-1), amount: 100000, method: "cash" });
      break;
    default:
      shop();
  }
}
