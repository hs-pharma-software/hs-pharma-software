"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { usePublicPage } from "@/components/auth/usePublicPage";
import { useAuthStore } from "@/store/authStore";
import { AppShell } from "./AppShell";
import { SuperAdminShell } from "./SuperAdminShell";
import { SubSuperShell } from "./SubSuperShell";
import { VendorShell } from "./VendorShell";
import { AppManifestLinks } from "./AppManifestLinks";
import { DarkModeSync } from "@/components/haseena/DarkMode";

/** Picks which chrome wraps the current page based on who's logged in — the
 * Super Admin never sees pharmacy business screens (or any tenant's private
 * data), so `/admin/*` and every other route are two separate worlds. A Sub
 * Super (distributor) sees only their workspace at /sub-super, and a
 * hospital's vendor only the vendor portal at /vendor; the server refuses
 * them everything else in any case. */
export function RoleShell({ children }: { children: React.ReactNode }) {
  const role = useAuthStore((s) => s.currentUser?.role);
  const distributor = useAuthStore((s) => s.currentUser?.platformRole === "distributor");
  const vendor = useAuthStore((s) => s.currentUser?.platformRole === "vendor");
  const pathname = usePathname();
  const publicPage = usePublicPage();
  const router = useRouter();
  const isAdminRoute = pathname === "/admin" || pathname.startsWith("/admin/");
  const isSubSuperRoute = pathname === "/sub-super" || pathname.startsWith("/sub-super/");
  const isVendorRoute = pathname === "/vendor" || pathname.startsWith("/vendor/");
  const isSuperAdmin = role === "super_admin";

  useEffect(() => {
    if (publicPage || !role) return;
    if (distributor) {
      if (!isSubSuperRoute) router.replace("/sub-super");
      return;
    }
    if (vendor) {
      if (!isVendorRoute) router.replace("/vendor");
      return;
    }
    if (isSubSuperRoute || isVendorRoute) router.replace(isSuperAdmin ? (isSubSuperRoute ? "/admin/sub-supers" : "/admin") : "/dashboard");
    else if (isSuperAdmin && !isAdminRoute) router.replace("/admin");
    else if (!isSuperAdmin && isAdminRoute) router.replace("/dashboard");
  }, [publicPage, role, distributor, vendor, isSuperAdmin, isAdminRoute, isSubSuperRoute, isVendorRoute, router]);

  // Landing page — no shell, no sidebar
  if (publicPage) return <>{children}</>;
  // Dark mode belongs to the signed-in screens only.
  const dark = <DarkModeSync active={Boolean(role)} />;

  if (distributor) return <>{dark}<AppManifestLinks /><SubSuperShell>{isSubSuperRoute ? children : null}</SubSuperShell></>;
  if (vendor) return <>{dark}<AppManifestLinks /><VendorShell>{isVendorRoute ? children : null}</VendorShell></>;
  if (isSuperAdmin) {
    return <>{dark}<AppManifestLinks /><SuperAdminShell>{children}</SuperAdminShell></>;
  }
  return <>{dark}<AppManifestLinks /><AppShell>{isSubSuperRoute || isVendorRoute ? null : children}</AppShell></>;
}
