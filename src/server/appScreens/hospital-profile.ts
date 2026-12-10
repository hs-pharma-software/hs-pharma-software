/** The hospital's (or radiology centre's) profile and the linked pharmacy as the
 * Android app's own screens. The profile is saved in the same setting the website
 * uses; the pharmacy link uses the website's own functions (lib/repo/pharmacyLink.ts)
 * and only the administrator can make a token. */
import { getSetting, setSetting } from "../../lib/repo/settings.ts";
import { getLinkStatus, createLinkToken } from "../../lib/repo/pharmacyLink.ts";
import { listSelectedBrands } from "../../lib/repo/brandSelections.ts";
import { useAuthStore } from "../../store/authStore.ts";
import { dmy, str, type Field, type Page, type Row, type Screen } from "./types";
import { type S } from "./website-module";

const KEY = "hospital.profile";
const KEYS = ["name", "registration_no", "ntn", "phone", "email", "address", "city", "total_beds", "notes"] as const;
type Profile = Record<(typeof KEYS)[number], string>;

async function load(name: string): Promise<Profile> {
  const p = Object.fromEntries(KEYS.map((k) => [k, ""])) as Profile;
  p.name = name;
  const raw = await getSetting(KEY);
  if (raw) {
    try { Object.assign(p, JSON.parse(raw) as Partial<Profile>); } catch { /* unreadable value: keep the defaults */ }
  }
  return p;
}

const profile: Page<S> = {
  menu: "/hospital/profile",
  async view(s) {
    const centre = s.env.caller.businessType === "radiology_center";
    const p = await load(useAuthStore.getState().currentTenant?.name ?? "");
    const fields: Field[] = [
      { key: "name", label: centre ? "Centre name" : "Hospital name", type: "text", value: p.name, required: true },
      { key: "registration_no", label: "Registration / PHC no", type: "text", value: p.registration_no },
      { key: "ntn", label: "NTN", type: "text", value: p.ntn },
      ...(centre ? [] : [{ key: "total_beds", label: "Total beds", type: "number", value: p.total_beds } as Field]),
      { key: "phone", label: "Phone", type: "phone", value: p.phone },
      { key: "email", label: "Email", type: "text", value: p.email },
      { key: "city", label: "City", type: "text", value: p.city },
      { key: "address", label: "Address", type: "text", value: p.address },
      { key: "notes", label: "Notes", type: "multiline", value: p.notes },
    ];
    return {
      title: centre ? "Centre Profile" : "Hospital Profile",
      actions: [{ label: "Edit profile", icon: "edit", op: "save", fields }],
      sections: [{
        rows: [
          { title: p.name || "—", detail: [p.registration_no && `Reg. ${p.registration_no}`, p.ntn && `NTN ${p.ntn}`].filter(Boolean).join(" · ") || undefined },
          ...[["Phone", p.phone], ["Email", p.email], ["City", p.city], ["Address", p.address], ...(centre ? [] : [["Beds", p.total_beds]]), ["Notes", p.notes]]
            .filter(([, v]) => v).map(([l, v]) => ({ title: l, detail: v })),
        ],
      }],
    };
  },
  ops: {
    save: {
      async run(s, _a, v) {
        const name = str(v.name).trim();
        if (!name) throw new Error("Enter the name.");
        const centre = s.env.caller.businessType === "radiology_center";
        const p = await load(name);
        for (const k of KEYS) if (k in v && !(centre && k === "total_beds")) p[k] = str(v[k]).trim();
        p.name = name;
        await setSetting(KEY, JSON.stringify(p));
        return { message: "Saved." };
      },
    },
  },
};

const pharmacy: Page<S> = {
  menu: "/hospital/pharmacy",
  async view(): Promise<Screen> {
    const [status, brands] = await Promise.all([getLinkStatus().catch(() => ({ link: null, pending: null })), listSelectedBrands("").catch(() => [])]);
    const link = status.link;
    const verified = !!link?.verified_at;
    return {
      title: "Linked Pharmacy",
      actions: verified ? [] : [{ label: status.pending ? "Make a new token" : "Link pharmacy", icon: "add", op: "token", confirm: status.pending ? "A token is already waiting. Make a new one? The earlier token will stop working." : undefined }],
      sections: [{
        figures: [{ label: "Selected brands", value: String(brands.length) }],
        rows: ([
          { title: link ? link.pharmacy_name ?? "Hospital pharmacy" : "Not linked yet", detail: link?.verified_at ? `Verified ${dmy(link.verified_at.slice(0, 10))}` : link ? "Waiting for the pharmacy to verify" : "Make a token and give it to the pharmacy", pill: verified ? { text: "Verified", tone: "good" as const } : undefined },
          ...(status.pending && !verified ? [{ title: "Token waiting", detail: `Made ${dmy(status.pending.created_at.slice(0, 10))}, valid until ${dmy(status.pending.expires_at.slice(0, 10))}` }] : []),
          { title: "Selected brands", detail: `${brands.length} generics`, open: { page: "/hospital/pharmacy/brands", params: {} } },
        ] as Row[]),
        note: verified
          ? "The link is fixed; only the administrator can change it. Prescriptions go to this pharmacy with the brand chosen in Selected Brands."
          : "The pharmacy enters the token in Settings › General Settings › Linked Clinic / Hospital. Once they verify it, the link is fixed.",
      }],
    };
  },
  ops: {
    token: { async run() { const t = await createLinkToken(); return { message: `Token for the pharmacy: ${t.token} (valid until ${dmy(t.expiresAt.slice(0, 10))}). It is shown once.` }; } },
  },
};

export const hospitalProfilePages: Record<string, Page<S>> = { "/hospital/profile": profile };
export const hospitalPharmacyPages: Record<string, Page<S>> = { "/hospital/pharmacy": pharmacy };
