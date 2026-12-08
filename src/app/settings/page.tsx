"use client";

import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Field, Input, Select } from "@/components/ui/Field";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { isTauri, useIsTauri } from "@/lib/platform";
import { isTursoConfigured } from "@/lib/sync/engine";
import { SERVER_DB, serverJson } from "@/lib/serverMode";
import { getSetting, setSetting } from "@/lib/repo/settings";
import { loadCompanyProfile, saveCompanyProfile, type CompanyProfile, type RegNumber } from "@/lib/companyProfile";
import { applyTheme, DEFAULT_THEME, GOOGLE_FONTS, type AppTheme } from "@/lib/theme";
import { BILLORI_ENABLED_SETTING } from "@/lib/gemini";
import { useAuthStore } from "@/store/authStore";
import { desktopBridge } from "@/lib/desktopBridge";
import { PrintTemplatesModal, testReceiptPrinter } from "@/components/print/PrintTemplatesModal";
import { LabReportTemplatesCard } from "@/components/clinic/LabReportTemplatesCard";
import { FbrSettingsCard } from "@/components/settings/FbrSettingsCard";
import { LinkedClinicsCard } from "@/components/settings/LinkedClinicsCard";
import { ServiceFbrCard } from "@/components/settings/ServiceFbrCard";
import { StandaloneSettingsCard } from "@/components/standalone/StandaloneSettingsCard";
import { STANDALONE } from "@/lib/edition";
import { useBillori } from "@/lib/billoriState";
import {
  PAPERS,
  a4OnlyType,
  loadDefaultPaper,
  loadLogo,
  resizeLogo,
  saveDefaultPaper,
  saveLogo,
  type PaperSize,
} from "@/lib/printTemplates";

function StatusPill({ ok, label, okText = "Configured", badText = "Not configured" }: { ok: boolean | null; label: string; okText?: string; badText?: string }) {
  if (ok === null) {
    return <span className="inline-flex items-center gap-1.5 rounded-full bg-neutral-100 px-3 py-1 text-xs font-medium text-neutral-600">{label}: checking…</span>;
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
        ok ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${ok ? "bg-emerald-600" : "bg-rose-600"}`} />
      {label}: {ok ? okText : badText}
    </span>
  );
}

function ColorSwatch({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-neutral-600">{label}</span>
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 w-12 cursor-pointer rounded border border-neutral-300 p-0.5"
          title={label}
        />
        <span className="font-mono text-xs text-neutral-500">{value}</span>
      </div>
    </div>
  );
}

const PRESET_ACCENTS = [
  { label: "MAVIN",   value: "#1e88e5" },
  { label: "Amber",   value: "#f59e0b" },
  { label: "Blue",    value: "#3b82f6" },
  { label: "Emerald", value: "#10b981" },
  { label: "Rose",    value: "#f43f5e" },
  { label: "Violet",  value: "#8b5cf6" },
  { label: "Cyan",    value: "#06b6d4" },
  { label: "Orange",  value: "#f97316" },
  { label: "Teal",    value: "#14b8a6" },
];

const PRESET_SIDEBARS = [
  { label: "MAVIN",    from: "#071640", to: "#0b2a6b" },
  { label: "Midnight", from: "#0a0a0a", to: "#171717" },
  { label: "Navy",     from: "#0f172a", to: "#1e293b" },
  { label: "Forest",   from: "#052e16", to: "#14532d" },
  { label: "Plum",     from: "#1e1b2e", to: "#2d2446" },
  { label: "Maroon",   from: "#1c0a0a", to: "#3b0d0d" },
  { label: "Steel",    from: "#0f1923", to: "#1e2d3d" },
];

function CustomizationModal({ onClose, tauriReady }: { onClose: () => void; tauriReady: boolean }) {
  const [theme, setTheme] = useState<AppTheme>(DEFAULT_THEME);
  const [saved, setSaved] = useState(false);
  const [fontPreview, setFontPreview] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    void getSetting("app_theme").then((v) => {
      if (v) {
        try { setTheme({ ...DEFAULT_THEME, ...JSON.parse(v) as AppTheme }); } catch {}
      }
    });
  }, []);

  function updateColor(key: keyof AppTheme, value: string) {
    const next = { ...theme, [key]: value };
    setTheme(next);
    applyTheme(next);
  }

  function updateFont(font: string) {
    const next = { ...theme, font };
    setTheme(next);
    applyTheme(next);
  }

  function resetTheme() {
    setTheme(DEFAULT_THEME);
    applyTheme(DEFAULT_THEME);
  }

  async function saveTheme() {
    const json = JSON.stringify(theme);
    await setSetting("app_theme", json);
    localStorage.setItem("app-theme", json);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  return (
    <Modal title="Customization" onClose={onClose} width="max-w-2xl">
      <div className="space-y-5">

        {/* Accent color */}
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">Accent Color</p>
          <div className="flex flex-wrap items-center gap-3">
            {PRESET_ACCENTS.map((p) => (
              <button
                key={p.value}
                type="button"
                title={p.label}
                onClick={() => updateColor("accent", p.value)}
                className="flex h-8 w-8 items-center justify-center rounded-full border-2 transition-transform hover:scale-110"
                style={{
                  background: p.value,
                  borderColor: theme.accent === p.value ? "#000" : "transparent",
                  boxShadow: theme.accent === p.value ? "0 0 0 1px #000" : "none",
                }}
              />
            ))}
            <ColorSwatch label="Custom" value={theme.accent} onChange={(v) => updateColor("accent", v)} />
          </div>
        </div>

        {/* Sidebar */}
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">Sidebar Color</p>
          <div className="flex flex-wrap items-center gap-3">
            {PRESET_SIDEBARS.map((p) => (
              <button
                key={p.label}
                type="button"
                title={p.label}
                onClick={() => {
                  const next = { ...theme, sidebarFrom: p.from, sidebarTo: p.to };
                  setTheme(next);
                  applyTheme(next);
                }}
                className="flex h-8 w-16 items-center justify-center rounded border-2 text-xs font-medium text-white transition-transform hover:scale-105"
                style={{
                  background: `linear-gradient(to right, ${p.from}, ${p.to})`,
                  borderColor: theme.sidebarFrom === p.from ? "var(--accent)" : "transparent",
                }}
              >
                {p.label}
              </button>
            ))}
            <div className="flex gap-3">
              <ColorSwatch label="Top" value={theme.sidebarFrom} onChange={(v) => updateColor("sidebarFrom", v)} />
              <ColorSwatch label="Bottom" value={theme.sidebarTo} onChange={(v) => updateColor("sidebarTo", v)} />
            </div>
          </div>
        </div>

        {/* App background + modal overlay */}
        <div className="flex flex-wrap gap-6">
          <ColorSwatch label="App Background" value={theme.appBg} onChange={(v) => updateColor("appBg", v)} />
          <ColorSwatch label="Modal Overlay" value={theme.modalOverlay} onChange={(v) => updateColor("modalOverlay", v)} />
        </div>

        {/* Font */}
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">Application Font</p>
          <div className="flex flex-wrap items-center gap-3">
            <div className="w-64">
              <select
                value={theme.font}
                onChange={(e) => updateFont(e.target.value)}
                className="w-full rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-800 outline-none focus:border-neutral-500"
              >
                <option value="System Default">System Default (Geist)</option>
                <optgroup label="Sans-Serif">
                  {GOOGLE_FONTS.slice(0, 40).map((f) => <option key={f} value={f}>{f}</option>)}
                </optgroup>
                <optgroup label="Serif">
                  {GOOGLE_FONTS.slice(40, 60).map((f) => <option key={f} value={f}>{f}</option>)}
                </optgroup>
                <optgroup label="Display / Decorative">
                  {GOOGLE_FONTS.slice(60, 80).map((f) => <option key={f} value={f}>{f}</option>)}
                </optgroup>
                <optgroup label="Monospace">
                  {GOOGLE_FONTS.slice(80, 90).map((f) => <option key={f} value={f}>{f}</option>)}
                </optgroup>
                <optgroup label="Handwriting">
                  {GOOGLE_FONTS.slice(90).map((f) => <option key={f} value={f}>{f}</option>)}
                </optgroup>
              </select>
            </div>
            <button
              type="button"
              onClick={() => setFontPreview((v) => !v)}
              className="text-xs text-neutral-400 hover:text-neutral-700 hover:underline"
            >
              {fontPreview ? "Hide preview" : "Preview"}
            </button>
          </div>
          {fontPreview && (
            <div
              className="mt-3 rounded-lg border border-neutral-200 bg-neutral-50 p-4 text-neutral-800"
              style={{ fontFamily: theme.font !== "System Default" ? `"${theme.font}", sans-serif` : undefined }}
            >
              <p className="text-lg font-semibold">The quick brown fox jumps over the lazy dog</p>
              <p className="mt-1 text-sm text-neutral-500">0123456789 - Invoice #1042 | Rs 2,500.00</p>
            </div>
          )}
          {theme.font !== "System Default" && (
            <p className="mt-1 text-xs text-neutral-400">
              Fonts load from Google Fonts - requires an internet connection.
            </p>
          )}
        </div>

        {/* Actions */}
        <div className="flex items-center justify-between border-t border-neutral-200 pt-4">
          <button type="button" onClick={resetTheme} className="text-xs text-neutral-400 hover:text-neutral-600 hover:underline">
            Reset to defaults
          </button>
          <div className="flex items-center gap-2">
            {saved && <span className="text-xs text-emerald-600">Saved {"\u2713"}</span>}
            <Button type="button" onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={!tauriReady} onClick={() => void saveTheme()}>
              Save Changes
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function CompanyProfileCard({ tauriReady }: { tauriReady: boolean }) {
  const tenantName = useAuthStore((s) => s.currentTenant?.name ?? "");
  const [profile, setProfile] = useState<CompanyProfile>({
    ntn: "", stn: "", pra: "", contact: "", address: "", showName: true, printName: "", numbers: [],
  });
  const [saved, setSaved] = useState(false);
  const set = (patch: Partial<CompanyProfile>) => setProfile((p) => ({ ...p, ...patch }));
  const setNumber = (i: number, patch: Partial<RegNumber>) =>
    set({ numbers: profile.numbers.map((n, j) => (j === i ? { ...n, ...patch } : n)) });

  useEffect(() => {
    if (!isTauri()) return;
    void loadCompanyProfile().then(setProfile);
  }, []);

  async function save() {
    await saveCompanyProfile(profile);
    setProfile(await loadCompanyProfile());
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="rounded-2xl bg-white p-5 shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04]">
      <div className="mb-4 flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-700 text-[10px] font-bold tracking-tight text-white shadow-sm">
          CO
        </div>
        <div>
          <h2 className="text-base font-semibold tracking-tight text-neutral-900">Company Profile</h2>
          <p className="text-xs text-neutral-400">Shown at the top of every printed invoice</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Company Name on invoice">
          <Input
            value={profile.printName}
            onChange={(e) => set({ printName: e.target.value })}
            placeholder={tenantName || "Business name"}
            disabled={!profile.showName}
          />
          <label className="mt-1 flex items-center gap-2 text-xs text-neutral-600">
            <input type="checkbox" checked={profile.showName} onChange={(e) => set({ showName: e.target.checked })} />
            Print the company name (untick to leave it off; blank = {tenantName || "account name"})
          </label>
        </Field>
        <Field label="Contact No">
          <Input value={profile.contact} onChange={(e) => set({ contact: e.target.value })} placeholder="e.g. 0300-1234567" />
        </Field>
        <Field label="NTN No">
          <Input value={profile.ntn} onChange={(e) => set({ ntn: e.target.value })} placeholder="7-digit NTN" />
        </Field>
        <Field label="STN No">
          <Input value={profile.stn} onChange={(e) => set({ stn: e.target.value })} placeholder="Sales Tax Number" />
        </Field>
        <Field label="PRA No">
          <Input value={profile.pra} onChange={(e) => set({ pra: e.target.value })} placeholder="Punjab Revenue Authority No (if applicable)" />
        </Field>
        <Field label="Address">
          <Input value={profile.address} onChange={(e) => set({ address: e.target.value })} placeholder="Business address" />
        </Field>
      </div>

      <div className="mt-4">
        <p className="text-xs font-semibold text-neutral-700">More numbers on the invoice</p>
        <p className="mb-2 text-[11px] text-neutral-400">Printed under the address, e.g. PST, CDSL No, STRN No, Drug Sale License.</p>
        <div className="space-y-2">
          {profile.numbers.map((n, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                aria-label="Heading"
                value={n.label}
                onChange={(e) => setNumber(i, { label: e.target.value })}
                placeholder="Heading, e.g. PST"
                className="!w-36 sm:!w-44"
              />
              <Input aria-label="Number" value={n.value} onChange={(e) => setNumber(i, { value: e.target.value })} placeholder="Number" />
              <button
                type="button"
                title="Remove"
                onClick={() => set({ numbers: profile.numbers.filter((_, j) => j !== i) })}
                className="rounded-full px-2 py-1 text-sm text-neutral-400 hover:bg-rose-50 hover:text-rose-600"
              >
                ×
              </button>
            </div>
          ))}
          <Button type="button" onClick={() => set({ numbers: [...profile.numbers, { label: "", value: "" }] })}>
            + Add number
          </Button>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-neutral-100 pt-3">
        {saved && <span className="text-xs text-emerald-600">Saved ✓</span>}
        {!saved && <span />}
        <Button variant="primary" disabled={!tauriReady} onClick={() => void save()}>
          Save Changes
        </Button>
      </div>
    </div>
  );
}

function BilloriCard({ tauriReady }: { tauriReady: boolean }) {
  const [enabled, setEnabled] = useState(true);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    void getSetting(BILLORI_ENABLED_SETTING).then((v) => {
      if (v === "false") setEnabled(false);
    });
  }, []);

  async function save(val: boolean) {
    await setSetting(BILLORI_ENABLED_SETTING, val ? "true" : "false");
    const tenantId = useAuthStore.getState().currentTenant?.id;
    if (tenantId) useBillori.getState().set(tenantId, val);
    setSaved(true);
    setTimeout(() => setSaved(false), 1800);
  }

  return (
    <div className="rounded-2xl bg-white p-5 shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04]">
      <div className="flex items-center gap-3">
        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[10px] font-bold tracking-tight text-white shadow-sm"
          style={{ background: "linear-gradient(135deg,#6366f1,#8b5cf6)" }}
        >
          B
        </div>
        <div className="flex-1">
          <h2 className="text-base font-semibold tracking-tight text-neutral-900">Billori AI Assistant</h2>
          <p className="text-xs text-neutral-400">AI chatbot · auto-fills FBR details · powered by Google Gemini</p>
        </div>
        <label className="flex cursor-pointer items-center gap-2">
          <span className="text-xs font-medium text-neutral-500">{enabled ? "On" : "Off"}</span>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            disabled={!tauriReady}
            onClick={() => {
              const next = !enabled;
              setEnabled(next);
              void save(next);
            }}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none disabled:opacity-50 ${
              enabled ? "bg-violet-600" : "bg-neutral-300"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                enabled ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </label>
        {saved && <span className="text-xs text-emerald-600">Saved ✓</span>}
      </div>
      {!enabled && (
        <p className="mt-3 rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-500">
          Billori is disabled for this store. Enable it to use the AI chatbot and automatic FBR field filling.
        </p>
      )}
    </div>
  );
}

function PrintSettingsCard({ tauriReady, onOpenTemplates }: { tauriReady: boolean; onOpenTemplates: () => void }) {
  const [logo, setLogo] = useState<string | null>(null);
  const [paper, setPaper] = useState<PaperSize>("a4");
  const [message, setMessage] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // The Super Admin can fix a pharmacy's templates (Users > tenant detail).
  const locked = useAuthStore((s) => s.currentTenant?.printTemplatesEditable === false);
  const canEdit = tauriReady && !locked;
  // A lab or radiology centre prints reports and bills on A4 only: no invoice templates or paper choice.
  const reportsOnly = a4OnlyType(useAuthStore((s) => s.currentTenant?.businessType));
  // The Windows app can test its printer, also when the templates are fixed. Known only once in the browser.
  const [canTestPrinter, setCanTestPrinter] = useState(false);
  useEffect(() => setCanTestPrinter(Boolean(desktopBridge()?.printTest)), []);

  useEffect(() => {
    if (!isTauri()) return;
    void loadLogo().then(setLogo);
    void loadDefaultPaper().then(setPaper);
  }, []);

  function flash(text: string) {
    setMessage(text);
    setTimeout(() => setMessage(null), 1800);
  }

  async function handleLogo(file: File | undefined) {
    if (!file) return;
    try {
      const data = await resizeLogo(file);
      await saveLogo(data);
      setLogo(data);
      flash("Logo saved");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="rounded-2xl bg-white p-5 shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04]">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-serif text-lg text-neutral-800">Print Templates</h2>
          <p className="text-sm text-neutral-500">
            {reportsOnly
              ? "Your logo prints at the top of reports and bills (A4) and shows on the Dashboard next to your name."
              : "Your logo prints at the top of invoices and shows on the Dashboard next to the pharmacy name."}
          </p>
          {locked && (
            <p className="mt-1 text-xs font-medium text-amber-700">Print templates are fixed by the administrator.</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {message && <span className="text-xs text-emerald-600">{message}</span>}
          {!reportsOnly && canTestPrinter && <Button onClick={testReceiptPrinter}>Test receipt printer</Button>}
          {!reportsOnly && (
            <Button variant="primary" disabled={!canEdit} onClick={onOpenTemplates}>
              Templates
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <div>
          <p className="mb-1.5 text-xs font-medium text-neutral-600">{reportsOnly ? "Logo" : "Pharmacy Logo"}</p>
          <div className="flex items-center gap-3">
            <div className="flex h-16 w-32 items-center justify-center overflow-hidden rounded-lg bg-neutral-50 ring-1 ring-neutral-200">
              {logo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={logo} alt="Logo" className="max-h-full max-w-full object-contain" />
              ) : (
                <span className="text-[11px] text-neutral-400">No logo</span>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <Button disabled={!canEdit} onClick={() => fileRef.current?.click()}>
                {logo ? "Change Logo" : "Upload Logo"}
              </Button>
              {logo && canEdit && (
                <button
                  type="button"
                  onClick={async () => {
                    await saveLogo(null);
                    setLogo(null);
                    flash("Logo removed");
                  }}
                  className="text-left text-xs text-rose-600 hover:underline"
                >
                  Remove
                </button>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                void handleLogo(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
        </div>

        {!reportsOnly && <div className="max-w-xs">
          <Field label="Default Print Template">
            <Select
              value={paper}
              disabled={!canEdit}
              onChange={async (e) => {
                const p = e.target.value as PaperSize;
                setPaper(p);
                await saveDefaultPaper(p);
                flash("Default template saved");
              }}
            >
              {PAPERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          </Field>
          <p className="mt-1 text-[11px] text-neutral-400">The Print button sends invoices straight to the default printer.</p>
        </div>}
      </div>
    </div>
  );
}

export default function GeneralSettingsPage() {
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const fbrAllowed = useAuthStore((s) => s.currentTenant?.fbrAllowed !== false);
  const hospitalPharmacy = useAuthStore((s) => s.currentTenant?.businessType === "hospital_pharmacy");
  // Lab and banquet bills are services: their FBR item details are set once.
  const serviceBills = useAuthStore((s) => s.currentTenant?.businessType === "lab" || s.currentTenant?.businessType === "banquet_hall");
  const isLab = useAuthStore((s) => s.currentTenant?.businessType === "lab");
  // Labs and clinics print lab reports (Lab Report Templates).
  const printsLabReports = useAuthStore((s) => s.currentTenant?.businessType === "lab" || s.currentTenant?.businessType === "clinic");
  const templatesEditable = useAuthStore((s) => s.currentTenant?.printTemplatesEditable !== false);

  const tauriReady = useIsTauri();
  // Web version: a live check that the server's database answers.
  const [dbOnline, setDbOnline] = useState<boolean | null>(SERVER_DB ? null : true);
  useEffect(() => {
    if (!SERVER_DB) return;
    serverJson("/api/auth/me/").then(() => setDbOnline(true)).catch(() => setDbOnline(false));
  }, []);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Settings"
        actions={
          <Button variant="primary" onClick={() => setCustomizeOpen(true)}>
            Customization
          </Button>
        }
      />

      {!STANDALONE && <div className="flex flex-wrap gap-2 rounded-2xl bg-white px-4 py-3 shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04]">
        {SERVER_DB ? (
          // Web version: the database is reached through the server (its keys never reach the browser).
          <StatusPill ok={dbOnline} label="Online database" okText="Connected" badText="Not reachable, check your internet" />
        ) : (
          <>
            <StatusPill ok={isTursoConfigured()} label="Turso sync" />
            <StatusPill ok={tauriReady} label="Desktop shell" />
          </>
        )}
      </div>}

      <CompanyProfileCard tauriReady={tauriReady} />

      {/* Remount after the editor closes: the logo may have changed there. */}
      <PrintSettingsCard key={String(templatesOpen)} tauriReady={tauriReady} onOpenTemplates={() => setTemplatesOpen(true)} />

      {printsLabReports && <LabReportTemplatesCard editable={templatesEditable} />}

      {/* Mavin Pharmacy Offline: license, backups, catalogue, recovery key. This edition has no FBR. */}
      {STANDALONE && <StandaloneSettingsCard />}
      {/* FBR Digital Invoicing */}
      {STANDALONE ? null : fbrAllowed ? (
        <FbrSettingsCard tauriReady={tauriReady} />
      ) : (
        <div className="rounded-2xl bg-white p-5 text-sm text-neutral-500 shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04]">
          <h2 className="text-base font-semibold tracking-tight text-neutral-900">FBR Digital Invoicing</h2>
          <p className="mt-1">FBR Digital Invoicing is not enabled for your pharmacy. Contact the administrator to turn it on.</p>
        </div>
      )}

      {hospitalPharmacy && <LinkedClinicsCard />}
      {fbrAllowed && serviceBills && (
        <ServiceFbrCard hint={isLab ? "Lab bills are sent to FBR with these details on every test line." : "Booking bills are sent to FBR with these details on every line (menu, hall, extras)."} />
      )}

      {!STANDALONE && <BilloriCard tauriReady={tauriReady} />}

      {templatesOpen && <PrintTemplatesModal onClose={() => setTemplatesOpen(false)} />}

      {customizeOpen && (
        <CustomizationModal
          onClose={() => setCustomizeOpen(false)}
          tauriReady={tauriReady}
        />
      )}
    </div>
  );
}


