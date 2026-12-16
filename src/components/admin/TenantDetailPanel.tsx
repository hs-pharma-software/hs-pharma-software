"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, Select } from "@/components/ui/Field";
import { PrintTemplatesModal } from "@/components/print/PrintTemplatesModal";
import { tenantsRepo } from "@/lib/repo/tenants";
import { tenantAllowedModules } from "@/lib/auth";
import { parseAllowedModules } from "@/lib/repo/subscriptionPlans";
import { ACTION_PERMISSIONS, parseDeniedActions, tenantAllows, toggleTenantAction } from "@/lib/actionPermissions";
import { PAPERS, a4OnlyType, loadDefaultPaper, saveDefaultPaper, type PaperSize } from "@/lib/printTemplates";
import { NAV } from "@/config/nav";
import { ClinicPrintTemplatesCard } from "@/components/clinic/ClinicPrintTemplatesCard";
import { FbrSettingsCard } from "@/components/settings/FbrSettingsCard";
import { FbrScenarioWizard } from "@/components/admin/FbrScenarioWizard";
import { linkOfTenant, unlinkPharmacy } from "@/lib/repo/pharmacyLink";
import { WebsiteAdminCard } from "@/components/web/manage/WebsiteAdminCard";
import { BranchLimitsCard } from "@/components/admin/BranchLimitsCard";
import { OfflineDevicesManager } from "@/components/offline/OfflineDevicesManager";
import { TenantResetCard } from "@/components/admin/TenantResetCard";
import { SERVER_DB } from "@/lib/serverMode";
import type { SubscriptionPlan, Tenant } from "@/lib/types2";
import {
  BUSINESS_TYPES,
  CAPABILITY_LABELS,
  FAMILY_LABELS,
  STATUS_LABELS,
  businessType,
  defaultModulesFor,
  moduleAllowedForType,
  type CapabilityKey,
} from "@/config/businessTypes";
import { notify } from "@/lib/notify";
import { holdToDelete } from "@/lib/haseena/confirmDelete";


function Section({ title, children, hint }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-neutral-50/60 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{title}</p>
      {hint && <p className="mb-2 text-[11px] text-neutral-400">{hint}</p>}
      <div className={hint ? "" : "mt-2"}>{children}</div>
    </div>
  );
}

function Toggle({ on, onChange, onLabel, offLabel }: { on: boolean; onChange: (v: boolean) => void; onLabel: string; offLabel: string }) {
  return (
    <div className="inline-flex rounded-lg border border-neutral-200 bg-white p-0.5 text-xs">
      {[true, false].map((v) => (
        <button
          key={String(v)}
          type="button"
          onClick={() => onChange(v)}
          className={`rounded-md px-3 py-1 font-medium transition-colors ${
            on === v ? (v ? "bg-emerald-600 text-white" : "bg-rose-600 text-white") : "text-neutral-500 hover:text-neutral-800"
          }`}
        >
          {v ? onLabel : offLabel}
        </button>
      ))}
    </div>
  );
}

/** Super Admin view of one business: identity, plan and type, accessible
 * sections, tenant-wide permissions, FBR integration and print templates.
 * Used on Users (after picking a tenant) and Tenants (clicking a name). */
export function TenantDetailPanel({
  tenant,
  plans,
  onSaved,
  onEdit,
}: {
  tenant: Tenant;
  plans: SubscriptionPlan[];
  onSaved: () => void;
  onEdit?: () => void;
}) {
  const plan = (id: string) => plans.find((p) => p.id === id) ?? null;
  const [planId, setPlanId] = useState(tenant.subscription_plan_id ?? "");
  const [typeId, setTypeId] = useState(businessType(tenant.business_type).id);
  const [customModules, setCustomModules] = useState(!!tenant.allowed_modules);
  const [modules, setModules] = useState<string[]>(() => tenantAllowedModules(tenant, plan(tenant.subscription_plan_id ?? "")));
  const [denied, setDenied] = useState<string[]>(parseDeniedActions(tenant.denied_actions));
  const [fbrAllowed, setFbrAllowed] = useState(tenant.fbr_allowed !== 0);
  const [templatesEditable, setTemplatesEditable] = useState(tenant.print_templates_editable !== 0);
  const [medicineAllowed, setMedicineAllowed] = useState(tenant.medicine_invoice_allowed === 1);
  // Hospital special service (schema v109): purchase orders with the vendor portal.
  const eprocInitial = (tenant as typeof tenant & { eprocurement_allowed?: number }).eprocurement_allowed === 1;
  const [eprocAllowed, setEprocAllowed] = useState(eprocInitial);
  const [paper, setPaper] = useState<PaperSize>("a4");
  const [editorOpen, setEditorOpen] = useState(false);
  const [fbrSetupOpen, setFbrSetupOpen] = useState(false);
  const [scenarioOpen, setScenarioOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const [pharmacyLink, setPharmacyLink] = useState<Awaited<ReturnType<typeof linkOfTenant>>>(null);

  useEffect(() => {
    void loadDefaultPaper(tenant.id).then(setPaper);
    void linkOfTenant(tenant.id).then(setPharmacyLink).catch(() => setPharmacyLink(null));
  }, [tenant.id]);

  async function unlink() {
    if (!(await holdToDelete(`Remove the pharmacy link of ${tenant.name}? They can then link a pharmacy again with a new token.`, "Remove"))) return;
    try {
      await unlinkPharmacy(tenant.id);
      setPharmacyLink(null);
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
    }
  }

  const type = businessType(typeId);
  const selectedPlan = plan(planId);
  const planModules = selectedPlan ? parseAllowedModules(selectedPlan) : [];
  const effectiveModules = customModules ? modules : planModules;
  /** Only the sections this business type can have (a Radiology Centre has no invoices or stock). */
  const sectionChoices = NAV.filter((item) => (item.onlyFor ? item.onlyFor.includes(typeId) : moduleAllowedForType(typeId, item.moduleKey)));

  function toggleModule(key: string) {
    if (!customModules) {
      setCustomModules(true);
      setModules(planModules.includes(key) ? planModules.filter((k) => k !== key) : [...planModules, key]);
      return;
    }
    setModules((m) => (m.includes(key) ? m.filter((k) => k !== key) : [...m, key]));
  }

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      await tenantsRepo.update(tenant.id, {
        subscription_plan_id: planId || null,
        business_type: typeId,
        allowed_modules: customModules ? JSON.stringify(modules) : null,
        denied_actions: denied.length ? JSON.stringify(denied) : null,
        fbr_allowed: fbrAllowed ? 1 : 0,
        print_templates_editable: templatesEditable ? 1 : 0,
        medicine_invoice_allowed: medicineAllowed ? 1 : 0,
        // Sent only when changed: before the v109 database update the column does not exist.
        ...(eprocAllowed !== eprocInitial ? { eprocurement_allowed: eprocAllowed ? 1 : 0 } : {}),
      } as Parameters<typeof tenantsRepo.update>[1]);
      await saveDefaultPaper(a4OnlyType(typeId) ? "a4" : paper, tenant.id);
      setMessage({ ok: true, text: "Saved. Applies to this business's logins on their next screen change." });
      onSaved();
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setSaving(false);
    }
  }

  const info = (label: string, value: React.ReactNode) => (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-neutral-400">{label}</p>
      <p className="text-sm font-medium text-neutral-800">{value || "—"}</p>
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="rounded-2xl bg-white p-4 shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04]">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-neutral-900">{tenant.name}</h2>
            <p className="text-xs text-neutral-500">{type.label}</p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                tenant.subscription_status === "active" ? "bg-emerald-100 text-emerald-700" : tenant.subscription_status === "trial" ? "bg-sky-100 text-sky-800" : "bg-rose-100 text-rose-700"
              }`}
            >
              {tenant.subscription_status}
            </span>
            {onEdit && <Button onClick={onEdit}>Edit Details</Button>}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {info("Owner Name", tenant.owner_name)}
          {info("Mobile No", tenant.phone)}
          {info("Email", tenant.email)}
          {info("Expires On", tenant.subscription_expires_at ? new Date(tenant.subscription_expires_at).toLocaleDateString() : null)}
          {tenant.address && <div className="col-span-2 sm:col-span-4">{info("Address", tenant.address)}</div>}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Section title="Plan & Type">
          <div className="grid grid-cols-2 gap-2">
            <Field label="Plan">
              <Select value={planId} onChange={(e) => setPlanId(e.target.value)}>
                <option value="">No plan</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Type">
              <Select value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                {(Object.keys(FAMILY_LABELS) as (keyof typeof FAMILY_LABELS)[]).map((fam) => (
                  <optgroup key={fam} label={FAMILY_LABELS[fam].label}>
                    {BUSINESS_TYPES.filter((t) => t.family === fam).map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            </Field>
          </div>
          {selectedPlan && (
            <p className="mt-2 text-[11px] text-neutral-500">
              Up to {selectedPlan.max_staff_logins} sub user(s)
              {selectedPlan.max_invoices_per_month ? `, ${selectedPlan.max_invoices_per_month} invoices / month` : ", unlimited invoices"}
              , {selectedPlan.duration_days} days per renewal.
            </p>
          )}
          <div className="mt-3 rounded-lg bg-white p-2.5 ring-1 ring-neutral-200">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-neutral-800">{FAMILY_LABELS[type.family].label}</span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${STATUS_LABELS[type.status].cls}`}>
                {STATUS_LABELS[type.status].label}
              </span>
              <span className="rounded bg-[#006633] px-1.5 py-0.5 text-[10px] text-white">FBR DI ready</span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {(Object.keys(CAPABILITY_LABELS) as CapabilityKey[])
                .filter((cap) => cap !== "digitalInvoicing" && type.capabilities[cap] === "Core")
                .map((cap) => (
                  <span key={cap} className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-600">
                    {CAPABILITY_LABELS[cap]}
                  </span>
                ))}
            </div>
            {type.planned.length > 0 && (
              <p className="mt-1.5 text-[11px] text-neutral-500">Still to build for this type: {type.planned.join(", ")}.</p>
            )}
          </div>
        </Section>

        {type.id === "contractor" && (
          <Section title="Invoice Types">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Toggle on={medicineAllowed} onChange={setMedicineAllowed} onLabel="Medicine + General" offLabel="General only" />
              <span className="text-[11px] text-neutral-500">
                {medicineAllowed
                  ? "Invoices can be General or Medicine. A Medicine invoice has a batch on each line, printed on the invoice."
                  : "Invoices are General only: no batch on the invoice."}
              </span>
            </div>
          </Section>
        )}

        {type.id === "hospital" && (
          <Section title="eProcurement (special service)">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Toggle on={eprocAllowed} onChange={setEprocAllowed} onLabel="Allowed" offLabel="Not Allowed" />
              <span className="text-[11px] text-neutral-500">
                {eprocAllowed
                  ? "Purchase Cell › eProcurement: quotations and purchase orders, with a vendor portal where vendors quote rates and submit invoices."
                  : "eProcurement is hidden; vendor logins cannot sign in to the vendor portal."}
              </span>
            </div>
          </Section>
        )}

        <Section title="FBR Digital Integration">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Toggle on={fbrAllowed} onChange={setFbrAllowed} onLabel="Allowed" offLabel="Not Allowed" />
            <span className="text-[11px] text-neutral-500">
              {fbrAllowed
                ? "The business can set up FBR and submit invoices."
                : "FBR settings are hidden and no invoice is sent to FBR."}
            </span>
          </div>
          {fbrAllowed && (
            <div className="mt-3 border-t border-neutral-200 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-neutral-500">Set up FBR for this business: environment, sandbox and production tokens (with a test), seller details.</p>
                <div className="flex flex-wrap gap-2">
                  {SERVER_DB && <Button onClick={() => setScenarioOpen(true)}>Scenario Testing</Button>}
                  <Button onClick={() => setFbrSetupOpen((v) => !v)}>{fbrSetupOpen ? "Hide FBR setup" : "FBR setup"}</Button>
                </div>
              </div>
              {fbrSetupOpen && <div className="mt-3 rounded-xl bg-white p-3 ring-1 ring-neutral-200"><FbrSettingsCard tauriReady tenantId={tenant.id} embedded /></div>}
              {scenarioOpen && <FbrScenarioWizard tenantId={tenant.id} onClose={() => setScenarioOpen(false)} />}
            </div>
          )}
        </Section>

        <Section
          title="Accessible Sections"
          hint={customModules ? "Custom list for this business." : "Following the plan. Tick or untick to customise."}
        >
          <div className="mb-2 flex gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                setCustomModules(true);
                setModules(defaultModulesFor(type, planModules));
              }}
              className="text-sky-700 hover:underline"
            >
              Apply {type.label.split(" — ")[0]} defaults
            </button>
            {customModules && (
              <button type="button" onClick={() => setCustomModules(false)} className="text-amber-700 hover:underline">
                Reset to plan
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setCustomModules(true);
                setModules(sectionChoices.map((n) => n.moduleKey));
              }}
              className="text-emerald-700 hover:underline"
            >
              Allow all
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
            {sectionChoices.map((item) => (
              <label key={item.moduleKey} className="flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 hover:bg-white">
                <input
                  type="checkbox"
                  checked={effectiveModules.includes(item.moduleKey)}
                  onChange={() => toggleModule(item.moduleKey)}
                  className="accent-amber-500"
                />
                <span className="text-xs text-neutral-700">{item.label}</span>
              </label>
            ))}
          </div>
        </Section>

        <Section title="Permissions" hint="Applies to every login of this business, owner included.">
          {(["Invoices", "Memorized Invoices", "Purchases", "Data", "Accounts", "Restaurant", "Payments", "Offline Desktop"] as const)
            .filter((group) => {
              if (group === "Restaurant") return typeId === "restaurant";
              if (group === "Invoices" || group === "Memorized Invoices") return moduleAllowedForType(typeId, "invoices");
              if (group === "Purchases") return moduleAllowedForType(typeId, "purchase");
              return true;
            })
            .map((group) => (
            <div key={group} className="mb-1.5 last:mb-0">
              <p className="mb-1 text-[11px] font-medium text-neutral-500">{group}</p>
              <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
                {ACTION_PERMISSIONS.filter((a) => a.group === group).map((a) => (
                  <label key={a.key} className="flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 hover:bg-white">
                    <input
                      type="checkbox"
                      checked={tenantAllows(denied, a.key)}
                      onChange={() => setDenied((d) => toggleTenantAction(d, a.key))}
                      className="accent-amber-500"
                    />
                    <span className="text-xs text-neutral-700">{a.label}</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
        </Section>

        <Section title="Print Templates" hint="Fixed: the business uses the templates you set here and can't change them.">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <p className="mb-1 text-xs font-medium text-neutral-600">Access</p>
              <Toggle on={templatesEditable} onChange={setTemplatesEditable} onLabel="Allow Editing" offLabel="Fixed" />
            </div>
            {a4OnlyType(typeId) ? (
              <p className="pb-2 text-xs text-neutral-600">Reports and bills print on <b>A4</b> only.</p>
            ) : (
              <>
                <div className="w-44">
                  <Field label="Default Template">
                    <Select value={paper} onChange={(e) => setPaper(e.target.value as PaperSize)}>
                      {PAPERS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <Button onClick={() => setEditorOpen(true)}>Edit Templates</Button>
              </>
            )}
          </div>
          {typeId === "radiology_center" && (
            <p className="mt-3 text-xs text-neutral-600">
              Radiology reports print on A4 with the centre&apos;s name, address and logo (Centre Profile) and a QR code for the online copy. The report wording comes from Radiology Setup &gt; Templates.
            </p>
          )}
          {typeId === "clinic" && (
            <div className="mt-3">
              <p className="mb-2 text-xs font-medium text-neutral-600">Clinic documents (invoice, lab report, prescription)</p>
              <ClinicPrintTemplatesCard tenantId={tenant.id} editable embedded />
            </div>
          )}
          {typeId === "lab" && (
            <div className="mt-3">
              <p className="mb-2 text-xs font-medium text-neutral-600">Lab report</p>
              <ClinicPrintTemplatesCard tenantId={tenant.id} editable embedded docs={["lab"]} a4Only />
            </div>
          )}
        </Section>

        {SERVER_DB && (
          <Section title="Branches & Limits" hint="Takes effect at once (not with Save Changes). Branch records are never changed here.">
            <BranchLimitsCard tenantId={tenant.id} />
          </Section>
        )}

        {SERVER_DB && (
          <Section title="Offline Desktop" hint="Pilot. The switch is under Permissions > Offline Desktop; devices, allowance and exceptions here take effect at once.">
            <OfflineDevicesManager tenantId={tenant.id} superAdmin />
          </Section>
        )}

        {SERVER_DB && (
          <Section title="Website & Domains" hint="Takes effect at once (not with Save Changes). The POS is never affected.">
            <WebsiteAdminCard tenantId={tenant.id} />
          </Section>
        )}

        {SERVER_DB && (
          <Section title="Reset Business Data" hint="Takes effect at once (not with Save Changes) and cannot be undone.">
            <TenantResetCard tenantId={tenant.id} tenantName={tenant.name} />
          </Section>
        )}

        {(typeId === "clinic" || typeId === "hospital") && (
          <Section title="Linked Pharmacy" hint="Made by token; once the pharmacy verifies it, only you can remove it.">
            {pharmacyLink ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  <b>{pharmacyLink.pharmacy_name ?? pharmacyLink.pharmacy_tenant_id}</b>
                  <span className="text-neutral-500"> · {pharmacyLink.verified_at ? `verified ${new Date(pharmacyLink.verified_at).toLocaleDateString()}` : "not verified"}</span>
                </span>
                <Button onClick={() => void unlink()}>Unlink</Button>
              </div>
            ) : <p className="text-sm text-neutral-500">No pharmacy linked.</p>}
          </Section>
        )}
      </div>

      <div className="flex items-center justify-end gap-3">
        {message && <span className={`text-xs ${message.ok ? "text-emerald-600" : "text-rose-600"}`}>{message.text}</span>}
        <Button loading={saving} variant="primary" disabled={saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save Changes"}
        </Button>
      </div>

      {editorOpen && <PrintTemplatesModal tenantId={tenant.id} onClose={() => setEditorOpen(false)} />}
    </div>
  );
}
