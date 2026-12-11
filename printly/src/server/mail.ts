/** Sends PrintLey's emails (password-reset codes) through Resend's HTTP API.
 * Needs RESEND_API_KEY in the server's environment; the sender is PRINTLEY_MAIL_FROM
 * (default "PrintLey <otp@mavin.pk>", whose domain must be verified in Resend).
 * The key stays on the server and is never logged. */
export interface Mail { to: string; subject: string; text: string; html: string }
export type SendMail = (mail: Mail) => Promise<void>;

let override: SendMail | null | undefined;
/** For tests: replaces the sender. `undefined` goes back to Resend. */
export const useMailer = (send: SendMail | null | undefined) => void (override = send);

export function mailer(env: Record<string, string | undefined> = process.env): SendMail | null {
  if (override !== undefined) return override;
  const key = env.RESEND_API_KEY?.trim();
  if (!key) return null;
  const from = env.PRINTLEY_MAIL_FROM?.trim() || "PrintLey <otp@mavin.pk>";
  return async (m) => {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text, html: m.html }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`The email service answered ${res.status}`);
  };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function resetCodeMail(to: string, code: string, minutes: number): Mail {
  const text = `Your PrintLey password reset code is ${code}

It expires in ${minutes} minutes. If you did not ask to reset your password, ignore this email: your password stays the same.

Never share this code. PrintLey staff will never ask you for it.`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:auto;color:#2b3040">
<p style="font-size:18px;font-weight:bold;color:#4b0487">PrintLey</p>
<p>Your password reset code is:</p>
<p style="font-size:32px;font-weight:bold;letter-spacing:6px;color:#4b0487;margin:16px 0">${esc(code)}</p>
<p>It expires in ${minutes} minutes.</p>
<p style="color:#5d6375;font-size:13px">If you did not ask to reset your password, ignore this email: your password stays the same. Never share this code; PrintLey staff will never ask you for it.</p>
</div>`;
  return { to, subject: `${code} is your PrintLey reset code`, text, html };
}
