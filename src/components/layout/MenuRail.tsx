"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MdKeyboardDoubleArrowLeft, MdKeyboardDoubleArrowRight } from "react-icons/md";
import type { MenuIcon } from "@/config/navIcons";
import { useAppStore } from "@/store/appStore";
import { useMediaQuery } from "@/lib/useMediaQuery";

/** The menu closed to a narrow rail of large icons (computers and tablets; a
 * phone's slide-in menu is always the full one). The page in use shows its
 * section's name, and its sub page under it; every other section is its icon
 * alone, with its name (and sub pages) beside it under the pointer. */

const SAVED = "mavin-menu";

/** Whether the menu is closed to icons. The choice is remembered on this device;
 * until there is one, screens narrower than 1024 px start closed. */
export function useIconRail(): boolean {
  const closed = useAppStore((s) => s.sidebarCollapsed);
  const set = useAppStore((s) => s.setSidebarCollapsed);
  const phone = useMediaQuery("(max-width: 767.98px)");
  // Before the first paint, so the menu does not open and then close.
  useLayoutEffect(() => {
    let saved: string | null = null;
    try { saved = window.localStorage.getItem(SAVED); } catch { /* storage off */ }
    set(saved ? saved === "icons" : window.innerWidth < 1024);
  }, [set]);
  return closed && !phone;
}

/** The arrow that closes the menu to icons and opens it again. */
export function MenuToggle({ icons }: { icons: boolean }) {
  const set = useAppStore((s) => s.setSidebarCollapsed);
  const Arrow = icons ? MdKeyboardDoubleArrowRight : MdKeyboardDoubleArrowLeft;
  const label = icons ? "Open the menu" : "Close the menu to icons";
  return (
    <button
      type="button"
      onClick={() => {
        set(!icons);
        try { window.localStorage.setItem(SAVED, icons ? "full" : "icons"); } catch { /* storage off */ }
      }}
      aria-expanded={!icons}
      aria-label={label}
      title={label}
      className={`hidden min-h-11 shrink-0 items-center border-b border-white/10 text-white/75 transition-colors hover:bg-white/10 hover:text-white md:flex ${icons ? "justify-center" : "justify-between px-4"}`}
    >
      {!icons && <span className="text-xs font-semibold uppercase tracking-widest">Menu</span>}
      <Arrow size={icons ? 28 : 22} aria-hidden="true" className="rtl:-scale-x-100" />
    </button>
  );
}

export interface RailLink { label: string; href: string; /** A heading inside the section (e.g. Banks). */ group?: string }

interface Open { key: string; anchor: HTMLElement; pinned: boolean }
const RailContext = createContext<{
  open: Open | null;
  show: (o: Open) => void;
  hideSoon: () => void;
  keep: () => void;
  close: () => void;
} | null>(null);

/** Holds which section's name (and sub pages) is showing beside the rail. */
export function MenuRail({ path, children }: { path: string; children: React.ReactNode }) {
  const [open, setOpen] = useState<Open | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keep = useCallback(() => { if (timer.current) clearTimeout(timer.current); timer.current = null; }, []);
  const close = useCallback(() => { keep(); setOpen(null); }, [keep]);
  const show = useCallback((o: Open) => {
    keep();
    // A list opened by a click stays until another is clicked or it is closed.
    setOpen((cur) => (cur?.pinned && !o.pinned ? cur : o));
  }, [keep]);
  // A moment to move the pointer from the icon onto the list beside it.
  const hideSoon = useCallback(() => {
    keep();
    timer.current = setTimeout(() => setOpen((cur) => (cur?.pinned ? cur : null)), 160);
  }, [keep]);

  useEffect(() => { close(); }, [path, close]);
  useEffect(() => () => keep(), [keep]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      const t = e.target as Element | null;
      if (!open.anchor.contains(t) && !t?.closest?.("[data-rail-flyout]")) close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (open.pinned) open.anchor.focus();
      close();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("resize", close);
    // The icons moved: the list no longer sits beside its own.
    const menu = open.anchor.closest("nav");
    menu?.addEventListener("scroll", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", close);
      menu?.removeEventListener("scroll", close);
    };
  }, [open, close]);

  return <RailContext.Provider value={{ open, show, hideSoon, keep, close }}>{children}</RailContext.Provider>;
}

export function RailEntry({ label, icon, href, active, links, activeHref, activeSub, badge }: {
  label: string;
  icon: MenuIcon;
  /** A section without sub pages: where it goes. */
  href?: string;
  active: boolean;
  /** A section's sub pages. */
  links?: RailLink[];
  activeHref?: string | null;
  /** The sub page being worked in, shown under its section. */
  activeSub?: RailLink | null;
  badge?: number;
}) {
  const rail = useContext(RailContext)!;
  const key = useId();
  const shown = rail.open?.key === key ? rail.open : null;
  const ref = useRef<HTMLDivElement>(null);
  const { Icon, color } = icon;

  // The section in use is kept in sight in a long menu.
  useEffect(() => { if (active) ref.current?.scrollIntoView({ block: "nearest" }); }, [active]);

  const inner = (
    <>
      <span className={`relative grid h-12 w-12 place-items-center rounded-2xl transition-[background-color,transform] duration-150 ${active ? "bg-white/15 ring-1 ring-white/25" : "group-hover:scale-110 group-hover:bg-white/10"}`}>
        <Icon size={30} color={color} aria-hidden="true" />
        {badge ? <span className="absolute -right-1 -top-1 min-w-[1.2rem] rounded-full bg-rose-500 px-1 text-center text-[10px] font-semibold leading-5 text-white">{badge > 99 ? "99+" : badge}</span> : null}
      </span>
      {active && <span className="w-full break-words text-center text-[11.5px] font-semibold leading-tight text-white">{label}</span>}
    </>
  );
  const look = "group flex w-full flex-col items-center gap-1 px-1 py-1.5";
  const hover = {
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => rail.show({ key, anchor: e.currentTarget, pinned: false }),
    onMouseLeave: rail.hideSoon,
    onFocus: (e: React.FocusEvent<HTMLElement>) => { if (e.currentTarget.matches(":focus-visible")) rail.show({ key, anchor: e.currentTarget, pinned: false }); },
    onBlur: rail.hideSoon,
  };

  return (
    <div ref={ref} className={`relative border-b border-white/5 ${active ? "bg-white/[0.07]" : ""}`}>
      {active && <span aria-hidden="true" className="absolute inset-y-1 start-0 w-[3px] rounded-e-full bg-[var(--accent)]" />}
      {links ? (
        <button
          type="button"
          {...hover}
          aria-label={label}
          aria-haspopup="true"
          aria-expanded={Boolean(shown)}
          onClick={(e) => {
            if (shown?.pinned) return rail.close();
            rail.show({ key, anchor: e.currentTarget, pinned: true });
            // Opened with the keyboard: on to the first sub page.
            if (e.detail === 0) setTimeout(() => document.querySelector<HTMLElement>("[data-rail-flyout] a")?.focus(), 0);
          }}
          className={look}
        >
          {inner}
        </button>
      ) : (
        <Link href={href!} {...hover} aria-label={label} aria-current={active ? "page" : undefined} onClick={rail.close} className={look}>
          {inner}
        </Link>
      )}
      {active && activeSub && (
        <Link href={activeSub.href} aria-current="page" className="mx-1.5 mb-1.5 block rounded-lg bg-[var(--accent)] px-1 py-1 text-center text-[11px] font-semibold leading-tight text-white">
          {activeSub.label}
        </Link>
      )}
      {shown && <Flyout anchor={shown.anchor} label={label} links={links} activeHref={activeHref ?? null} />}
    </div>
  );
}

/** The section's full name beside its icon, with its sub pages. Drawn on the
 * page itself, so the scrolling menu does not cut it off. */
function Flyout({ anchor, label, links, activeHref }: { anchor: HTMLElement; label: string; links?: RailLink[]; activeHref: string | null }) {
  const rail = useContext(RailContext)!;
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<React.CSSProperties>({ top: 0, left: 0, visibility: "hidden" });

  useLayoutEffect(() => {
    const a = anchor.getBoundingClientRect();
    const h = ref.current?.offsetHeight ?? 0;
    // Level with the icon, moved up when it would run off the bottom.
    const top = Math.max(8, Math.min(links ? a.top : a.top + a.height / 2 - h / 2, window.innerHeight - h - 8));
    setPlace(document.documentElement.dir === "rtl" ? { top, right: window.innerWidth - a.left + 8 } : { top, left: a.right + 8 });
  }, [anchor, links]);

  return createPortal(
    <div
      ref={ref}
      data-rail-flyout
      onMouseEnter={rail.keep}
      onMouseLeave={rail.hideSoon}
      role={links ? "group" : "tooltip"}
      aria-label={label}
      className={`fixed z-[60] max-h-[calc(100dvh-1rem)] overflow-y-auto rounded-xl bg-[var(--sidebar-to)] text-sm text-white shadow-xl ring-1 ring-white/20 print:hidden ${links ? "w-60 py-1" : "whitespace-nowrap px-3 py-2 font-semibold"}`}
      style={place}
    >
      {links ? (
        <>
          <p className="border-b border-white/10 px-3 py-2 font-semibold">{label}</p>
          {links.map((l, n) => (
            <div key={l.href}>
              {l.group && links[n - 1]?.group !== l.group && <p className="px-3 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wider text-white/50">{l.group}</p>}
              <Link
                href={l.href}
                onClick={rail.close}
                aria-current={l.href === activeHref ? "page" : undefined}
                className={`block px-3 py-2 ${l.group ? "ps-5" : ""} ${l.href === activeHref ? "bg-[var(--accent)] font-semibold" : "text-white/85 hover:bg-white/10 hover:text-white"}`}
              >
                {l.label}
              </Link>
            </div>
          ))}
        </>
      ) : label}
    </div>,
    document.body,
  );
}
