/** The Super Admin screens' calls to /api/billing. */
import { serverJson } from "./serverMode";
import { normalizePhone } from "./invoiceShare";
import { localBridge } from "./edition";
import { desktopBridge } from "./desktopBridge";

export const billing = <T,>(action: string, body: Record<string, unknown> = {}) =>
  serverJson<{ result: T }>("/api/billing/", { action, ...body }).then((r) => r.result);

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Opens WhatsApp with the message ready for the tenant's number; the Super
 * Admin presses Send there. The reminder is noted on MAVIN.pk. Returns why it
 * could not be opened, or null. */
export async function openWhatsApp(
  phone: string | null | undefined, message: string, note: { tenantId: string; kind: string; invoiceId?: string },
): Promise<string | null> {
  const p = normalizePhone(phone ?? "");
  if (!p.ok) return phone?.trim() ? p.error : "This tenant has no phone number. Add it under Tenants.";
  const url = `https://wa.me/${p.intl}?text=${encodeURIComponent(message)}`;
  if (!desktopBridge() && localBridge()) return "WhatsApp opens from the website or the MAVIN app.";
  // WhatsApp needs the internet: the message is kept for pasting later.
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    const copied = await navigator.clipboard.writeText(message).then(() => true, () => false);
    return copied ? "No internet: the message is copied. Paste it in WhatsApp when you are connected." : "No internet: send this when you are connected.";
  }
  window.open(url, "_blank", "noopener");
  // Not noted (offline, say) is no reason to stop: the message is open.
  await billing("reminder", note).catch(() => undefined);
  return null;
}
