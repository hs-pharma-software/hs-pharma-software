"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "motion/react";
import { ADMIN_NAV } from "@/config/adminNav";
import { useUnreadQueries } from "@/lib/queriesClient";
import { useAuthStore } from "@/store/authStore";
import { useAppStore } from "@/store/appStore";
import { adminIcon } from "@/config/navIcons";
import { MenuRail, MenuToggle, RailEntry, useIconRail } from "./MenuRail";

function normalize(path: string): string {
  return path.replace(/\/+$/, "") || "/";
}

export function AdminSidebar() {
  const pathname = usePathname();
  const norm = normalize(pathname);
  const unread = useUnreadQueries(useAuthStore((s) => s.currentUser?.role === "super_admin"));
  const open = useAppStore((s) => s.sidebarMobileOpen);
  const icons = useIconRail();
  const isActiveHref = (href: string) => norm === href || (href !== "/admin" && norm.startsWith(`${href}/`));
  // The most specific page wins (PRA Tax Suggestions, not also PRA Integration).
  const activeHref = ADMIN_NAV.map((i) => normalize(i.href)).filter(isActiveHref).sort((a, b) => b.length - a.length)[0];

  return (
    <aside
      aria-label="Menu"
      className={`fixed bottom-0 left-0 top-12 z-40 flex w-[min(18rem,85vw)] flex-col overflow-hidden pb-safe bg-gradient-to-b from-[var(--sidebar-from)] to-[var(--sidebar-to)] text-sm text-neutral-200 transition-transform duration-300 md:static md:z-auto md:h-full md:shrink-0 md:translate-x-0 md:transition-none ${icons ? "md:w-24" : "md:w-64"} ${open ? "translate-x-0" : "-translate-x-full"}`}
    >
      <MenuToggle icons={icons} />
      <nav className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden py-1 [scrollbar-width:thin] [scrollbar-color:rgb(255_255_255/0.25)_transparent]">
        <MenuRail path={pathname}>
        {ADMIN_NAV.map((item) => {
          const isActive = normalize(item.href) === activeHref;
          const icon = adminIcon(item.href);
          const waiting = item.href === "/admin/queries" ? unread ?? 0 : 0;
          if (icons) return <RailEntry key={item.href} label={item.label} icon={icon} href={item.href} active={isActive} badge={waiting} />;
          const { Icon, color } = icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`relative flex items-center gap-3 border-b border-white/5 px-4 py-2.5 font-medium transition-colors hover:bg-white/[0.06] ${
                isActive ? "text-[var(--accent)]" : "text-neutral-200"
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId="admin-sidebar-active-bar"
                  className="absolute inset-y-1 left-0 w-[3px] rounded-r-full bg-[var(--accent)]"
                  transition={{ type: "spring", stiffness: 500, damping: 40 }}
                />
              )}
              <Icon size={21} color={color} aria-hidden="true" className="shrink-0" />
              <span className="flex-1">{item.label}</span>
              {waiting > 0 && (
                <span className="min-w-[1.25rem] rounded-full bg-rose-500 px-1.5 text-center text-[11px] font-semibold leading-5 text-white tabular-nums" aria-label={`${waiting} unread`}>
                  {waiting > 99 ? "99+" : waiting}
                </span>
              )}
            </Link>
          );
        })}
        </MenuRail>
      </nav>
    </aside>
  );
}
