import { Printer, QrCode, ShieldCheck } from "lucide-react";

/** The brand panel beside the sign-in and sign-up forms. */
export function AuthAside() {
  return (
    <aside>
      <div className="art"><img src="/brand/logo.png" alt="PrintLey by Mavin. Scan, Pay, Print" /></div>
      <ul>
        <li><QrCode size={20} aria-hidden /> Your own QR code and shop page</li>
        <li><Printer size={20} aria-hidden /> Paid jobs print on your printer by themselves</li>
        <li><ShieldCheck size={20} aria-hidden /> Customer files stay private and are deleted</li>
      </ul>
    </aside>
  );
}
