import type { LucideIcon } from "lucide-react";
import { LayoutDashboard, Building2, Layers, Users, Pill, Shapes, Sparkles, Handshake, Inbox, TrendingUp, Mail, CreditCard, Receipt, KeyRound, Landmark, Scale, ClipboardCheck, Copy, Truck, Tag, FileText, BarChart3, Settings } from "lucide-react";

export interface AdminNavItem {
  label: string;
  href: string;
  icon: LucideIcon;
}

export const ADMIN_NAV: AdminNavItem[] = [
  { label: "Overview", href: "/admin", icon: LayoutDashboard },
  { label: "Tenants", href: "/admin/tenants", icon: Building2 },
  { label: "Types", href: "/admin/types", icon: Shapes },
  { label: "Subscription Plans", href: "/admin/plans", icon: Layers },
  { label: "Invoices", href: "/admin/billing", icon: FileText },
  { label: "Reports", href: "/admin/reports", icon: BarChart3 },
  { label: "Users", href: "/admin/users", icon: Users },
  { label: "Catalog Review", href: "/admin/products", icon: Pill },
  { label: "Duplicate Products", href: "/admin/duplicates", icon: Copy },
  { label: "Supplier Directory", href: "/admin/suppliers", icon: Truck },
  { label: "Price & Packing Reviews", href: "/admin/price-reviews", icon: Tag },
  { label: "Billori", href: "/admin/billori", icon: Sparkles },
  { label: "Sub Supers", href: "/admin/sub-supers", icon: Handshake },
  { label: "Payments", href: "/admin/payments", icon: CreditCard },
  { label: "FBR Integration", href: "/admin/fbr", icon: Receipt },
  { label: "PRA Integration", href: "/admin/pra", icon: Landmark },
  { label: "PRA Tax Suggestions", href: "/admin/pra/rules", icon: Scale },
  { label: "Offline Tenants", href: "/admin/offline-tenants", icon: KeyRound },
  { label: "eProcurement", href: "/admin/eprocurement", icon: ClipboardCheck },
  { label: "Queries", href: "/admin/queries", icon: Inbox },
  { label: "Mail", href: "/admin/mail", icon: Mail },
  { label: "SEO", href: "/admin/seo", icon: TrendingUp },
  { label: "Settings", href: "/admin/settings", icon: Settings },
];
