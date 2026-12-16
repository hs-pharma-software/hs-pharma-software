import { STANDALONE } from "../lib/edition.ts";
import { SHARED_REMINDER_TYPES, SHOP_TYPES } from "@/lib/haseena/features";
import type { LucideIcon } from "lucide-react";
import {
  KeyRound,
  PillBottle,
  Pill,
  ShieldAlert,
  Droplets,
  LayoutDashboard,
  FileText,
  FileCheck2,
  ClipboardList,
  ShoppingCart,
  Package,
  Boxes,
  Users,
  Truck,
  UserCog,
  Wallet,
  Landmark,
  Receipt,
  HandCoins,
  ListTodo,
  UserRound,
  BarChart3,
  Wrench,
  Settings,
  Zap,
  ShoppingBag,
  Warehouse,
  ContactRound,
  FileBarChart,
  Cog,
  UtensilsCrossed,
  ChefHat,
  BookOpen,
  Carrot,
  LineChart,
  SlidersHorizontal,
  Building2,
  MapPin,
  Navigation,
  ShieldCheck,
  Stethoscope,
  UserRoundPlus,
  CalendarDays,
  FileHeart,
  Bell,
  Hospital,
  FlaskConical,
  ScanLine,
  Activity,
  Scissors,
  Smartphone,
  Ruler,
  TestTube,
  Microscope,
  Gauge,
  PartyPopper,
  CalendarRange,
  Soup,
  DoorOpen,
} from "lucide-react";

/** Integrations and special services a menu entry can require: PRA, and eProcurement (switched on per business by the Super Admin). */
export type Integration = "pra" | "eprocurement";

export interface NavChild {
  label: string;
  href: string;
  /** Only shown to these business types. */
  onlyFor?: string[];
  /** i18n key (lib/i18n/dict.ts) for translated menus. */
  labelKey?: string;
  /** Section this child belongs to for plans and per-user permissions, when it
   * is another section's page shown under a group (e.g. Products under
   * Purchase Cell). A user with the group's own key sees all its children. */
  moduleKey?: string;
  /** Third level: the pages inside this child. The child then only expands. */
  children?: NavChild[];
  /** Only shown when the business has this integration (config/navFilter.ts). */
  requires?: Integration;
}

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** Vocabulary used by `subscription_plans.allowed_modules` \u2014 see
   * src/lib/moduleAccess.ts and src/components/layout/Sidebar.tsx. */
  moduleKey: string;
  children?: NavChild[];
  /** Only shown to these business types (config/businessTypes.ts ids). */
  onlyFor?: string[];
  /** i18n key (lib/i18n/dict.ts) for translated menus. */
  labelKey?: string;
  /** Only shown when the business has this integration (config/navFilter.ts). */
  requires?: Integration;
}

const BASE_NAV: NavItem[] = [
  { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard, moduleKey: "dashboard", labelKey: "nav.dashboard" },
  // ── Radiology Centre: the hospital's radiology department as a business of its own (same screens, same login roles) ──
  { label: "Reception", href: "/hospital/radiology", icon: ClipboardList, moduleKey: "hospital_radiology_orders", onlyFor: ["radiology_center"] },
  { label: "Technologist", href: "/hospital/radiology/technologist", icon: ScanLine, moduleKey: "hospital_radiology_tech", onlyFor: ["radiology_center"] },
  { label: "Reporting", href: "/hospital/radiology/reporting", icon: FileHeart, moduleKey: "hospital_radiology_reporting", onlyFor: ["radiology_center"] },
  { label: "Radiology Reports", href: "/hospital/radiology/reports", icon: FileCheck2, moduleKey: "hospital_radiology_reports", onlyFor: ["radiology_center"] },
  {
    label: "Radiology Setup",
    href: "/hospital/radiology/studies",
    icon: Cog,
    moduleKey: "hospital_radiology",
    onlyFor: ["radiology_center"],
    children: [
      { label: "Performing Images (Tests)", href: "/hospital/radiology/studies" },
      { label: "Templates", href: "/hospital/radiology/templates" },
      { label: "Modalities", href: "/hospital/radiology/modalities" },
      { label: "Machines", href: "/hospital/radiology/machines" },
      { label: "PACS / Orthanc", href: "/hospital/radiology/pacs" },
      { label: "Centre Profile", href: "/hospital/profile", moduleKey: "hospital_profile" },
    ],
  },
  {
    label: "Invoices",
    href: "/invoices",
    icon: FileText,
    moduleKey: "invoices",
    children: [
      { label: "Invoices Details", href: "/invoices" },
      { label: "Invoice Return Details", href: "/invoices/returns" },
      { label: "Sale Item Return", href: "/invoices/item-return" },
      { label: "Memorized Invoice Detail", href: "/invoices/memorized" },
      { label: "Pre Invoices", href: "/invoices/pre", onlyFor: ["retail_pharmacy", "medical_store", "hospital_pharmacy"] },
    ],
  },
  { label: "Quotation", href: "/quotations", icon: FileCheck2, moduleKey: "quotation" },
  { label: "Order", href: "/orders", icon: ClipboardList, moduleKey: "order" },
  {
    label: "Purchase",
    href: "/purchases",
    icon: ShoppingCart,
    moduleKey: "purchase",
    children: [
      { label: "Purchase Details", href: "/purchases" },
      { label: "Purchase Return Details", href: "/purchases/returns" },
      { label: "Purchase Item Return", href: "/purchases/item-return" },
      { label: "Smart Reorder", href: "/purchases/reorder" },
    ],
  },
  {
    label: "Products",
    href: "/products",
    icon: Package,
    moduleKey: "products",
    children: [
      { label: "Product Detail", href: "/products" },
      { label: "Services", href: "/products/services", onlyFor: ["contractor"], requires: "pra" },
      { label: "Price List", href: "/products/price-list" },
      { label: "UOM Details", href: "/products/uom" },
      { label: "Categories Details", href: "/products/categories" },
      { label: "Product Types", href: "/products/types", moduleKey: "products", onlyFor: ["cloth_store"] },
      { label: "Companies", href: "/products/companies" },
      { label: "Assign To Supplier", href: "/products/assign-supplier" },
      { label: "Flat Discounts", href: "/products/flat-discounts" },
    ],
  },
  { label: "Stock", href: "/stock", icon: Boxes, moduleKey: "stock" },
  { label: "PRA e-Invoicing", href: "/pra", icon: ShieldCheck, moduleKey: "contractor_pra", onlyFor: ["contractor"], requires: "pra" },
  {
    label: "Customers",
    href: "/customers",
    icon: Users,
    moduleKey: "customers",
    children: [
      { label: "Customer Detail", href: "/customers" },
      { label: "Accounts Receivable", href: "/customers/receivable" },
      { label: "Payment Reminders", href: "/customers/reminders", onlyFor: SHARED_REMINDER_TYPES },
      { label: "Loyalty Points", href: "/customers/loyalty", onlyFor: SHOP_TYPES },
      { label: "Outstanding", href: "/customers/outstanding" },
      { label: "Narcotics", href: "/customers/narcotics", onlyFor: ["retail_pharmacy", "medical_store", "hospital_pharmacy", "distributor"] },
      { label: "Insured", href: "/customers/insured", onlyFor: ["retail_pharmacy", "medical_store", "hospital_pharmacy"] },
    ],
  },
  {
    label: "Suppliers",
    href: "/suppliers",
    icon: Truck,
    moduleKey: "suppliers",
    children: [
      { label: "Supplier Details", href: "/suppliers" },
      { label: "Accounts Payable", href: "/suppliers/payable" },
      { label: "Outstanding", href: "/suppliers/outstanding" },
    ],
  },
  {
    label: "Staff",
    labelKey: "nav.staff",
    href: "/staff",
    icon: UserCog,
    moduleKey: "staff",
    children: [
      { label: "Staff Details", href: "/staff" },
      { label: "Employee Ledger", href: "/staff/ledger" },
      { label: "Attendance Detail", href: "/staff/attendance" },
    ],
  },
  { label: "Cash Register", href: "/cash-register", icon: Wallet, moduleKey: "cash_register", labelKey: "nav.cash" },
  {
    label: "Banks",
    labelKey: "nav.banks",
    href: "/banks",
    icon: Landmark,
    moduleKey: "banks",
    children: [
      { label: "Bank Details", href: "/banks" },
      { label: "Bank Statement", href: "/banks/statement" },
      { label: "Bank Summary", href: "/banks/summary" },
    ],
  },
  {
    label: "Expenses",
    labelKey: "nav.expenses",
    href: "/expenses",
    icon: Receipt,
    moduleKey: "expenses",
    children: [
      { label: "Expenses Details", href: "/expenses" },
      { label: "Expense Category Details", href: "/expenses/categories" },
      { label: "Salary Details", href: "/expenses/salary" },
    ],
  },
  {
    label: "Other Revenue",
    labelKey: "nav.otherRevenue",
    href: "/other-revenue",
    icon: HandCoins,
    moduleKey: "other_revenue",
    children: [
      { label: "Revenue Details", href: "/other-revenue" },
      { label: "Revenue Category Details", href: "/other-revenue/categories" },
    ],
  },
  { label: "Tasks", href: "/tasks", icon: ListTodo, moduleKey: "tasks" },
  { label: "Salesman", href: "/salesman", icon: UserRound, moduleKey: "salesman" },
  {
    label: "Reports",
    href: "/reports",
    icon: BarChart3,
    moduleKey: "reports",
    children: [
      { label: "Business Wise Profit/Loss", href: "/reports/business-profit-loss" },
      { label: "Product Wise Profit/Loss", href: "/reports/product-profit-loss" },
      { label: "Company Wise Profit/Loss", href: "/reports/company-profit-loss" },
      { label: "Category Wise Profit/Loss", href: "/reports/category-profit-loss" },
      { label: "Sub Category Wise Profit/Loss", href: "/reports/sub-category-profit-loss" },
      { label: "Customer Wise Profit/Loss", href: "/reports/customer-profit-loss" },
      { label: "Tax Reports", href: "/reports/tax" },
      { label: "Bonus Claim And Discount Report", href: "/reports/bonus-discount" },
      { label: "Product Wise Sales Report", href: "/reports/product-sales" },
      { label: "Category Wise Sales", href: "/reports/category-sales" },
      { label: "Stock in Hand", href: "/reports/stock-in-hand" },
      { label: "Stock Register", href: "/reports/stock-register" },
      { label: "Dead Stock", href: "/reports/dead-stock" },
      { label: "Insurance", href: "/reports/insurance", onlyFor: ["retail_pharmacy", "medical_store", "hospital_pharmacy"] },
      { label: "Trial Balance Report", href: "/reports/trial-balance" },
      { label: "Balance Sheet", href: "/reports/balance-sheet" },
    ],
  },
  {
    label: "Utilities",
    labelKey: "nav.utilities",
    href: "/utilities",
    icon: Wrench,
    moduleKey: "utilities",
    children: [
      { label: "Delete History", href: "/utilities/delete-history" },
      { label: "System Shortcuts", href: "/utilities/shortcuts" },
      { label: "Generate Barcode", href: "/utilities/barcode" },
      { label: "Financial Closing", href: "/utilities/financial-closing" },
      { label: "View Financial Closing", href: "/utilities/financial-closing/history" },
      { label: "Audit Detail", href: "/utilities/audit" },
    ],
  },
  // ── Wholesaler / Distributor (shown only to that type) ──
  { label: "Companies", href: "/dist/companies", icon: Building2, moduleKey: "dist_companies", onlyFor: ["distributor"] },
  {
    label: "Products",
    href: "/dist/catalog",
    icon: Boxes,
    moduleKey: "dist_catalog",
    onlyFor: ["distributor"],
    children: [
      { label: "Products", href: "/dist/catalog" },
      { label: "Categories", href: "/dist/categories" },
    ],
  },
  {
    label: "Customers",
    href: "/dist/customers",
    icon: Users,
    moduleKey: "dist_customers",
    onlyFor: ["distributor"],
    children: [
      { label: "Customers", href: "/dist/customers" },
      { label: "Customer Map", href: "/dist/customer-map" },
      { label: "Payment Reminders", href: "/dist/reminders" },
      { label: "Loyalty Points", href: "/dist/loyalty" },
    ],
  },
  {
    label: "Salesmen",
    href: "/dist/salesmen",
    icon: MapPin,
    moduleKey: "dist_salesmen",
    onlyFor: ["distributor"],
    children: [
      { label: "Salesmen & Targets", href: "/dist/salesmen" },
      { label: "Salaries", href: "/dist/salaries" },
      { label: "Live Salesman Map", href: "/dist/live-map" },
    ],
  },
  { label: "Bookings", href: "/dist/bookings", icon: ClipboardList, moduleKey: "dist_bookings", onlyFor: ["distributor"] },
  {
    label: "Sales",
    href: "/dist/invoices",
    icon: Receipt,
    moduleKey: "dist_sales",
    onlyFor: ["distributor"],
    children: [
      { label: "Invoices & Returns", href: "/dist/invoices" },
      { label: "Receivables & Payables", href: "/dist/ledger" },
    ],
  },
  {
    label: "Purchases",
    href: "/dist/purchases",
    icon: Truck,
    moduleKey: "dist_purchases",
    onlyFor: ["distributor"],
    children: [
      { label: "Purchases", href: "/dist/purchases" },
      { label: "Smart Reorder", href: "/dist/reorder" },
    ],
  },
  { label: "Reports", href: "/dist/reports", icon: FileBarChart, moduleKey: "dist_reports", onlyFor: ["distributor"] },
  { label: "Field Panel", href: "/dist/field", icon: Navigation, moduleKey: "dist_field", onlyFor: ["distributor"] },
  {
    label: "Distributor Settings",
    href: "/dist/settings",
    icon: ShieldCheck,
    moduleKey: "dist_settings",
    onlyFor: ["distributor"],
    children: [
      { label: "Type, Tax & Rules", href: "/dist/settings" },
      { label: "User Permissions", href: "/dist/permissions" },
      { label: "Audit Log", href: "/dist/audit" },
    ],
  },
  // ── Electric / Electronics / Solar store (shown only to that type) ──
  {
    label: "Products",
    labelKey: "nav.products",
    href: "/electric/products",
    icon: Zap,
    moduleKey: "es_products",
    onlyFor: ["electronics_solar"],
    children: [
      { label: "Product List", labelKey: "nav.productList", href: "/electric/products" },
      { label: "Product Categories", labelKey: "nav.categories", href: "/electric/categories" },
    ],
  },
  {
    label: "Sales",
    labelKey: "nav.sales",
    href: "/electric/sales",
    icon: ShoppingBag,
    moduleKey: "es_sales",
    onlyFor: ["electronics_solar"],
    children: [
      { label: "New Sales Invoice", labelKey: "nav.newSale", href: "/electric/sales/new" },
      { label: "Sales Invoices", labelKey: "nav.salesList", href: "/electric/sales" },
      { label: "Quotations", labelKey: "nav.quotations", href: "/electric/quotations" },
      { label: "Returns", labelKey: "nav.returns", href: "/electric/returns" },
    ],
  },
  {
    label: "Purchases",
    labelKey: "nav.purchases",
    href: "/electric/purchases",
    icon: ShoppingCart,
    moduleKey: "es_purchases",
    onlyFor: ["electronics_solar"],
    children: [
      { label: "New Purchase", labelKey: "nav.newPurchase", href: "/electric/purchases/new" },
      { label: "Purchase Invoices", labelKey: "nav.purchaseList", href: "/electric/purchases" },
      { label: "Smart Reorder", labelKey: "nav.reorder", href: "/electric/reorder" },
    ],
  },
  {
    label: "Inventory",
    labelKey: "nav.inventory",
    href: "/electric/stock",
    icon: Warehouse,
    moduleKey: "es_inventory",
    onlyFor: ["electronics_solar"],
    children: [
      { label: "Stock & Movements", labelKey: "nav.stock", href: "/electric/stock" },
      { label: "Serial Numbers & Warranty", labelKey: "nav.warranty", href: "/electric/warranty" },
    ],
  },
  {
    label: "Customers & Suppliers",
    labelKey: "nav.parties",
    href: "/electric/parties",
    icon: ContactRound,
    moduleKey: "es_parties",
    onlyFor: ["electronics_solar"],
    children: [
      { label: "Customers & Suppliers", labelKey: "nav.parties", href: "/electric/parties" },
      { label: "Payment Reminders", labelKey: "nav.reminders", href: "/electric/reminders" },
      { label: "Loyalty Points", labelKey: "nav.loyalty", href: "/electric/loyalty" },
    ],
  },
  { label: "Reports", labelKey: "nav.reports", href: "/electric/reports", icon: FileBarChart, moduleKey: "es_reports", onlyFor: ["electronics_solar"] },
  { label: "Store Settings", labelKey: "nav.settings", href: "/electric/settings", icon: Cog, moduleKey: "es_settings", onlyFor: ["electronics_solar"] },
  // ── Restaurant (shown only to Restaurant tenants) ──
  {
    label: "Restaurant POS",
    href: "/restaurant",
    icon: UtensilsCrossed,
    moduleKey: "restaurant_pos",
    onlyFor: ["restaurant"],
    children: [
      { label: "Tables & Orders", href: "/restaurant" },
      { label: "Invoices & Refunds", href: "/restaurant/orders" },
      { label: "Payment Reminders", href: "/restaurant/reminders" },
      { label: "Loyalty Points", href: "/restaurant/loyalty" },
      { label: "Table Setup", href: "/restaurant/tables" },
    ],
  },
  { label: "Kitchen", href: "/restaurant/kitchen", icon: ChefHat, moduleKey: "restaurant_kitchen", onlyFor: ["restaurant"] },
  {
    label: "Menu",
    href: "/restaurant/menu",
    icon: BookOpen,
    moduleKey: "restaurant_menu",
    onlyFor: ["restaurant"],
    children: [
      { label: "Categories & Dishes", href: "/restaurant/menu" },
      { label: "Deals & Combos", href: "/restaurant/deals" },
      { label: "Offers & Promotions", href: "/restaurant/offers" },
    ],
  },
  {
    label: "Ingredients",
    href: "/restaurant/inventory",
    icon: Carrot,
    moduleKey: "restaurant_inventory",
    onlyFor: ["restaurant"],
    children: [
      { label: "Ingredients", href: "/restaurant/inventory" },
      { label: "Smart Reorder", href: "/restaurant/reorder" },
    ],
  },
  {
    label: "Restaurant Reports",
    href: "/restaurant/reports",
    icon: LineChart,
    moduleKey: "restaurant_reports",
    onlyFor: ["restaurant"],
    children: [
      { label: "Sales Reports", href: "/restaurant/reports" },
      { label: "Audit Log", href: "/restaurant/audit" },
    ],
  },
  {
    label: "Restaurant Settings",
    href: "/restaurant/settings",
    icon: SlidersHorizontal,
    moduleKey: "restaurant_settings",
    onlyFor: ["restaurant"],
    children: [
      { label: "Billing & Tax", href: "/restaurant/settings" },
      // The offline edition has no internet, so no PRA reporting.
      ...(STANDALONE ? [] : [{ label: "PRA e-Invoicing", href: "/restaurant/pra" }]),
    ],
  },
  // ── Clinic (shown only to clinic tenants) ──────────────────────────────
  {
    label: "Clinic",
    href: "/clinic",
    icon: Stethoscope,
    moduleKey: "clinic_dashboard",
    onlyFor: ["clinic"],
    children: [
      { label: "Clinic Dashboard", href: "/clinic" },
      { label: "Today's Queue", href: "/clinic/appointments" },
      { label: "Payment Reminders", href: "/clinic/reminders" },
    ],
  },
  {
    label: "Patients",
    href: "/clinic/patients",
    icon: UserRoundPlus,
    moduleKey: "clinic_patients",
    onlyFor: ["clinic"],
  },
  {
    label: "Doctors",
    href: "/clinic/doctors",
    icon: UserCog,
    moduleKey: "clinic_doctors",
    onlyFor: ["clinic"],
  },
  {
    label: "Appointments",
    href: "/clinic/appointments",
    icon: CalendarDays,
    moduleKey: "clinic_appointments",
    onlyFor: ["clinic"],
  },
  {
    label: "Consultation",
    href: "/clinic/consultations",
    icon: FileHeart,
    moduleKey: "clinic_consultations",
    onlyFor: ["clinic"],
    children: [
      { label: "Consultation List", href: "/clinic/consultations" },
      { label: "New Consultation", href: "/clinic/consultations/new" },
    ],
  },
  { label: "Lab", href: "/clinic/lab", icon: FlaskConical, moduleKey: "clinic_lab", onlyFor: ["clinic"] },
  { label: "Radiology", href: "/clinic/radiology", icon: ScanLine, moduleKey: "clinic_radiology", onlyFor: ["clinic"] },
  { label: "Services", href: "/clinic/services", icon: ClipboardList, moduleKey: "clinic_services", onlyFor: ["clinic"] },
  {
    label: "Settings",
    href: "/clinic/settings/profile",
    icon: Settings,
    moduleKey: "clinic_settings",
    onlyFor: ["clinic"],
    children: [
      { label: "Clinic Profile", href: "/clinic/settings/profile" },
      { label: "Users", href: "/clinic/settings/users" },
    ],
  },
  // ── Mobile shop / cloth store (own extras; the rest is the store system) ──
  { label: "IMEI Register", href: "/mobile/imei", icon: Smartphone, moduleKey: "mobile_imei", onlyFor: ["mobile_shop"] },
  { label: "Measurements", href: "/cloth/measurements", icon: Ruler, moduleKey: "cloth_measurements", onlyFor: ["cloth_store"] },
  // ── Diagnostic lab (shown only to lab tenants) ─────────────────────────
  { label: "Lab Dashboard", href: "/lab", icon: Gauge, moduleKey: "lab_dashboard", onlyFor: ["lab"] },
  { label: "Reception", href: "/lab/reception", icon: ClipboardList, moduleKey: "lab_reception", onlyFor: ["lab"] },
  { label: "Patients", href: "/lab/patients", icon: UserRoundPlus, moduleKey: "lab_patients", onlyFor: ["lab"] },
  { label: "Samples & Results", href: "/lab/samples", icon: TestTube, moduleKey: "lab_samples", onlyFor: ["lab"] },
  { label: "Pathologist", href: "/lab/verify", icon: Microscope, moduleKey: "lab_verify", onlyFor: ["lab"] },
  { label: "Reports", href: "/lab/reports", icon: FileCheck2, moduleKey: "lab_reports", onlyFor: ["lab"] },
  {
    label: "Bills",
    href: "/lab/bills",
    icon: Receipt,
    moduleKey: "lab_bills",
    onlyFor: ["lab"],
    children: [
      { label: "Bills", href: "/lab/bills" },
      { label: "Payment Reminders", href: "/lab/reminders" },
    ],
  },
  { label: "Tests & Rates", href: "/lab/tests", icon: FlaskConical, moduleKey: "lab_tests", onlyFor: ["lab"] },
  { label: "Lab Profile", href: "/lab/profile", icon: Building2, moduleKey: "lab_profile", onlyFor: ["lab"] },
  // ── Marquee / banquet hall (shown only to banquet tenants) ─────────────
  { label: "Banquet Dashboard", href: "/banquet", icon: PartyPopper, moduleKey: "banquet_dashboard", onlyFor: ["banquet_hall"] },
  {
    label: "Bookings",
    href: "/banquet/bookings",
    icon: CalendarDays,
    moduleKey: "banquet_bookings",
    onlyFor: ["banquet_hall"],
    children: [
      { label: "Booking List", href: "/banquet/bookings" },
      { label: "New Booking", href: "/banquet/bookings/new" },
      { label: "Payment Reminders", href: "/banquet/reminders" },
    ],
  },
  { label: "Calendar", href: "/banquet/calendar", icon: CalendarRange, moduleKey: "banquet_calendar", onlyFor: ["banquet_hall"] },
  { label: "Menu & Packages", href: "/banquet/menu", icon: Soup, moduleKey: "banquet_menu", onlyFor: ["banquet_hall"] },
  { label: "Halls", href: "/banquet/halls", icon: DoorOpen, moduleKey: "banquet_halls", onlyFor: ["banquet_hall"] },
  { label: "Banquet Reports", href: "/banquet/reports", icon: LineChart, moduleKey: "banquet_reports", onlyFor: ["banquet_hall"] },
  // ── Pharmacy Rx Inbox (hospital_pharmacy only) ──────────────────────────
  {
    label: "Rx Inbox",
    href: "/clinic/rx-inbox",
    icon: Bell,
    moduleKey: "rx_inbox",
    onlyFor: ["hospital_pharmacy"],
  },
  {
    label: "Settings",
    labelKey: "nav.appSettings",
    href: "/settings",
    icon: Settings,
    moduleKey: "settings",
    children: [
      { label: "General Settings", href: "/settings" },
      { label: "Website", href: "/settings/website" },
      { label: "Online Payments", href: "/settings/payments" },
      { label: "Offline Desktop", href: "/settings/offline-desktop" },
      { label: "Backup", href: "/settings/backup" },
      { label: "Restore", href: "/settings/restore" },
      { label: "User Logins", href: "/settings/logins" },
    ],
  },
];

/** A shared section's page list, reused as a group's sub-pages. */
function pagesOf(moduleKey: string): NavChild[] {
  const item = BASE_NAV.find((i) => i.moduleKey === moduleKey);
  if (!item?.children) throw new Error(`nav: no section "${moduleKey}"`);
  return item.children.map(({ label, href, labelKey, onlyFor }) => (onlyFor ? { label, href, labelKey, onlyFor } : { label, href, labelKey }));
}

/** A shared section shown as one sub-tab of a group: it expands to its own pages. */
function shared(label: string, moduleKey: string): NavChild {
  const item = BASE_NAV.find((i) => i.moduleKey === moduleKey);
  if (!item) throw new Error(`nav: no section "${moduleKey}"`);
  return item.children
    ? { label, href: item.href, moduleKey, children: pagesOf(moduleKey) }
    : { label, href: item.href, moduleKey };
}

/** Hospital Management sidebar, in this order (see config/navFilter.ts). */
const HOSPITAL_NAV: NavItem[] = [
  { label: "Dashboard", href: "/hospital", icon: LayoutDashboard, moduleKey: "hospital_dashboard", onlyFor: ["hospital"] },
  { label: "Reception", href: "/hospital/reception", icon: Bell, moduleKey: "hospital_reception", onlyFor: ["hospital"] },
  { label: "My Cash", href: "/hospital/my-cash", icon: Wallet, moduleKey: "hospital_my_cash", onlyFor: ["hospital"] },
  { label: "Doctor Desk", href: "/hospital/doctor", icon: Stethoscope, moduleKey: "hospital_doctor_desk", onlyFor: ["hospital"] },
  {
    label: "Hospital",
    href: "/hospital/profile",
    icon: Hospital,
    moduleKey: "hospital_profile",
    onlyFor: ["hospital"],
    children: [
      { label: "Hospital Profile", href: "/hospital/profile" },
      { label: "OPD Queue", href: "/hospital/opd", moduleKey: "hospital_episodes" },
      { label: "Inpatients (IPD)", href: "/hospital/ipd", moduleKey: "hospital_episodes" },
      { label: "Emergency", href: "/hospital/emergency", moduleKey: "hospital_episodes" },
      { label: "ER Board", href: "/hospital/emergency/board", moduleKey: "hospital_episodes" },
      { label: "MLC Register", href: "/hospital/emergency/mlc", moduleKey: "hospital_episodes" },
      { label: "Admission Requests", href: "/hospital/admissions", moduleKey: "hospital_admissions" },
    ],
  },
  { label: "Patient", href: "/hospital/patients", icon: UserRoundPlus, moduleKey: "hospital_patients", onlyFor: ["hospital", "radiology_center"] },
  { label: "Episodes", href: "/hospital/episodes", icon: ClipboardList, moduleKey: "hospital_episodes", onlyFor: ["hospital"] },
  {
    label: "Billing",
    href: "/hospital/billing",
    icon: Receipt,
    moduleKey: "invoices",
    onlyFor: ["hospital"],
    children: [
      { label: "Episode Bills", href: "/hospital/billing" },
      { label: "Invoices", href: "/invoices" },
    ],
  },
  { label: "Departments", href: "/hospital/departments", icon: Building2, moduleKey: "hospital_departments", onlyFor: ["hospital"] },
  {
    label: "Labs",
    href: "/hospital/lab",
    icon: FlaskConical,
    moduleKey: "hospital_lab",
    onlyFor: ["hospital"],
    children: [
      { label: "Lab Orders", href: "/hospital/lab", moduleKey: "hospital_lab_orders" },
      { label: "Lab Reports", href: "/hospital/lab/reports", moduleKey: "hospital_lab_reports" },
      { label: "Performing Tests", href: "/hospital/lab/tests" },
      { label: "Collection Centers", href: "/hospital/lab/centers" },
      { label: "Critical Results", href: "/hospital/lab/critical" },
    ],
  },
  { label: "Blood Bank", href: "/hospital/blood-bank", icon: Droplets, moduleKey: "hospital_blood_bank", onlyFor: ["hospital"] },
  {
    label: "Radiology",
    href: "/hospital/radiology",
    icon: ScanLine,
    moduleKey: "hospital_radiology",
    onlyFor: ["hospital"],
    children: [
      { label: "Dashboard", href: "/hospital/radiology/dashboard" },
      { label: "Reception", href: "/hospital/radiology", moduleKey: "hospital_radiology_orders" },
      { label: "Technologist", href: "/hospital/radiology/technologist", moduleKey: "hospital_radiology_tech" },
      { label: "Reporting", href: "/hospital/radiology/reporting", moduleKey: "hospital_radiology_reporting" },
      { label: "Radiology Reports", href: "/hospital/radiology/reports", moduleKey: "hospital_radiology_reports" },
      // Set up once: kept out of the way of the daily work above.
      {
        label: "Radiology Setup",
        href: "/hospital/radiology/studies",
        children: [
          { label: "Performing Images (Tests)", href: "/hospital/radiology/studies" },
          { label: "Templates", href: "/hospital/radiology/templates" },
          { label: "Modalities", href: "/hospital/radiology/modalities" },
          { label: "Machines", href: "/hospital/radiology/machines" },
          { label: "PACS / Orthanc", href: "/hospital/radiology/pacs" },
        ],
      },
    ],
  },
  { label: "Surgery", href: "/hospital/surgery", icon: Scissors, moduleKey: "hospital_surgery", onlyFor: ["hospital"] },
  { label: "Medicines", href: "/hospital/medicines", icon: PillBottle, moduleKey: "hospital_medicines", onlyFor: ["hospital"] },
  {
    label: "Pharmacy Department",
    href: "/hospital/pharmacy",
    icon: Pill,
    moduleKey: "hospital_pharmacy_dept",
    onlyFor: ["hospital"],
    children: [
      { label: "Linked Pharmacy", href: "/hospital/pharmacy" },
      { label: "Selected Brands", href: "/hospital/pharmacy/brands" },
    ],
  },
  {
    label: "Infection Control",
    href: "/hospital/ipc",
    icon: ShieldCheck,
    moduleKey: "hospital_infection",
    onlyFor: ["hospital"],
    children: [
      { label: "Hand Hygiene", href: "/hospital/ipc", moduleKey: "hospital_ipc" },
      { label: "IPC Registers", href: "/hospital/ipc/registers", moduleKey: "hospital_ipc" },
      { label: "Sterilization (CSSD)", href: "/hospital/cssd", moduleKey: "hospital_cssd" },
    ],
  },
  {
    label: "Quality & Safety",
    href: "/hospital/quality",
    icon: ShieldAlert,
    moduleKey: "hospital_quality",
    onlyFor: ["hospital"],
    children: [
      { label: "Incidents & Complaints", href: "/hospital/quality" },
      { label: "Documents", href: "/hospital/quality/documents" },
      { label: "Medical Records", href: "/hospital/records", moduleKey: "hospital_records" },
      { label: "MSDS Self-assessment", href: "/hospital/quality/compliance" },
    ],
  },
  { label: "Facility", href: "/hospital/facility", icon: Wrench, moduleKey: "hospital_facility", onlyFor: ["hospital"] },
  { label: "Service Master", href: "/hospital/services", icon: Activity, moduleKey: "hospital_services", onlyFor: ["hospital"] },
  {
    label: "Finance",
    href: "/hospital/finance",
    icon: Landmark,
    moduleKey: "hospital_finance",
    onlyFor: ["hospital", "radiology_center"],
    children: [
      // Overview and Reports are given to a login on their own (User Logins), or with Finance.
      { label: "Overview", href: "/hospital/finance", moduleKey: "hospital_finance_overview" },
      { label: "Reports", href: "/hospital/finance/reports", moduleKey: "hospital_finance_reports" },
      { label: "Collections", href: "/hospital/finance/collections" },
      { label: "Payment Reminders", href: "/hospital/finance/reminders" },
      { label: "Day Closings", href: "/hospital/finance/closings" },
      { label: "Salaries (Estimate)", href: "/hospital/finance/salaries", onlyFor: ["hospital"] },
      { label: "Doctors Payments (Estimate)", href: "/hospital/finance/doctors-payments", onlyFor: ["hospital"] },
      { label: "Vendor Payments", href: "/hospital/finance/vendor-payments", onlyFor: ["hospital"] },
      { label: "Pharmacy Payments", href: "/hospital/finance/pharmacy-payments", onlyFor: ["hospital"] },
      { label: "Insurance Payments", href: "/hospital/finance/insurance", onlyFor: ["hospital"] },
    ],
  },
  {
    label: "Purchase Cell",
    href: "/hospital/purchase-cell",
    icon: ShoppingCart,
    moduleKey: "hospital_purchase_cell",
    onlyFor: ["hospital"],
    children: [
      { label: "Dashboard", href: "/hospital/purchase-cell" },
      // The purchase officer's store purchases: each item's store; verified by the store keepers.
      { label: "Purchase", href: "/hospital/purchase-cell/purchases" },
      // eProcurement, a special service the Super Admin switches on per hospital:
      // requests for rates (petty purchase / quotation), rate comparison, purchase
      // orders, and the vendors' logins to the vendor portal.
      {
        label: "eProcurement",
        href: "/hospital/purchase-cell/eprocurement",
        requires: "eprocurement",
        children: [
          { label: "Quotations & Orders", href: "/hospital/purchase-cell/eprocurement" },
          { label: "Vendors", href: "/hospital/purchase-cell/eprocurement/vendor-logins" },
        ],
      },
      { label: "Indent Books", href: "/hospital/purchase-cell/indent-books" },
      shared("Products", "products"),
      shared("Supplier & Vendors", "suppliers"),
      {
        label: "Vendor Services",
        href: "/hospital/purchase-cell/services",
        children: [
          { label: "Service Bills", href: "/hospital/purchase-cell/services" },
          { label: "Types", href: "/hospital/purchase-cell/service-types" },
        ],
      },
      shared("Cash Register", "cash_register"),
      shared("Banks", "banks"),
      shared("Expenses", "expenses"),
      shared("Other Revenue", "other_revenue"),
      shared("Tasks", "tasks"),
      shared("Utilities", "utilities"),
    ],
  },
  // A head nurse / department in-charge with an issued indent book (the key is added when the book is issued).
  { label: "Indent Book", href: "/hospital/indent", icon: ClipboardList, moduleKey: "hospital_indent", onlyFor: ["hospital"] },
  {
    label: "Store",
    href: "/hospital/store/general",
    icon: Warehouse,
    moduleKey: "hospital_store",
    onlyFor: ["hospital"],
    // Each store has its own key: a store keeper's login opens only their stores.
    children: [
      { label: "Stationery & Printing Store", href: "/hospital/store/stationery", moduleKey: "hospital_store_stationery" },
      { label: "General Store", href: "/hospital/store/general", moduleKey: "hospital_store_general" },
      { label: "Lab Store", href: "/hospital/store/lab", moduleKey: "hospital_store_lab" },
      { label: "Radiology Store", href: "/hospital/store/radiology", moduleKey: "hospital_store_radiology" },
      { label: "Medicine Store", href: "/hospital/store/medicine", moduleKey: "hospital_store_medicine" },
      { label: "Smart Reorder", href: "/hospital/reorder" },
    ],
  },
  {
    label: "HR Department",
    href: "/staff",
    icon: UserCog,
    moduleKey: "hospital_hr",
    onlyFor: ["hospital"],
    children: [
      shared("Staff", "staff"),
      { label: "Staff Records", href: "/hospital/hr" },
      { label: "Salaries (Estimate)", href: "/hospital/hr/salaries" },
      { label: "Doctors Payments (Estimate)", href: "/hospital/hr/doctors-payments" },
      { label: "Duty Roster", href: "/hospital/hr/roster", moduleKey: "hospital_hr_roster" },
      { label: "Trainees", href: "/hospital/hr/trainees", moduleKey: "hospital_hr_trainees" },
    ],
  },
  { label: "User Logins", href: "/hospital/logins", icon: KeyRound, moduleKey: "hospital_logins", onlyFor: ["hospital"] },
];

export const NAV: NavItem[] = [...BASE_NAV, ...HOSPITAL_NAV];

export const ALL_MODULE_KEYS = [...new Set(NAV.map((item) => item.moduleKey))];

/** One entry per section, for lists across business types (two types may share a section's key). */
export const uniqueNavItems = (items: NavItem[]): NavItem[] => items.filter((n, i) => items.findIndex((x) => x.moduleKey === n.moduleKey) === i);
