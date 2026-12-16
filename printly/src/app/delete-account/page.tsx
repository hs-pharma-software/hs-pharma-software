"use client";

import { LoaderCircle } from "lucide-react";
import { useState } from "react";
import { api, Problem } from "../../ui/client.tsx";
import { SUPPORT_EMAIL } from "../../ui/contact.ts";

/** Where a PrintLey customer deletes their account without the app. Linked from the Play Store listing. */
export default function DeleteAccount() {
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [lose, setLose] = useState(false);
  const [needsConfirm, setNeedsConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/customer/delete-account", { body: { phone, password, confirmBalance: lose } });
      setDone(true);
    } catch (err: any) {
      if (err.code === "balance_left") setNeedsConfirm(true);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="wrap narrow section" style={{ lineHeight: 1.6 }}>
      <p><a href="/">← PrintLey</a></p>
      <h1>Delete your PrintLey account</h1>
      {done ? (
        <div className="note" role="status"><span>Your account has been deleted. Your name, mobile number and password are gone. You can still use PrintLey without an account.</span></div>
      ) : (
        <>
          <p>This deletes the account you made in the PrintLey app for the PrintLey Wallet. It removes your name, your mobile number and your password.</p>
          <ul>
            <li>Order and wallet records stay, without your name or number, because print shops need them to account for payments.</li>
            <li>Any money left in your wallet is lost. You will be asked to confirm if there is some.</li>
            <li>Files you sent to a shop are already deleted once printed. Files saved in the app stay on your phone until you remove the app.</li>
            <li>You cannot undo this.</li>
          </ul>
          <form className="card" onSubmit={submit}>
            <label>Mobile number<input type="tel" inputMode="tel" autoComplete="tel" dir="ltr" placeholder="03XXXXXXXXX" required value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
            <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
            {needsConfirm && <label className="check"><input type="checkbox" checked={lose} onChange={(e) => setLose(e.target.checked)} /> I understand the money left in my wallet will be lost</label>}
            <Problem text={error} />
            <button className="danger" disabled={busy || (needsConfirm && !lose)}>
              {busy && <LoaderCircle className="spin" size={18} aria-hidden />}Delete my account
            </button>
          </form>
          <p className="muted">Forgot your password, or need help? Write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> from any address and we will help you delete the account.</p>
        </>
      )}
    </main>
  );
}
