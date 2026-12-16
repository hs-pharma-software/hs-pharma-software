import { SUPPORT_EMAIL } from "../../ui/contact.ts";

export const metadata = { title: "Privacy policy · PrintLey by Mavin", description: "What PrintLey keeps about you and your files, and for how long." };

const UPDATED = "16 December 2026";

export default function Privacy() {
  return (
    <main className="wrap narrow section" style={{ lineHeight: 1.6 }}>
      <p><a href="/">← PrintLey</a></p>
      <h1>Privacy policy</h1>
      <p className="muted">PrintLey by Mavin · Updated {UPDATED}</p>
      <p>PrintLey lets you send a file, a scan or a CNIC copy to a print shop by scanning the shop&apos;s QR code, pay, and collect your pages. This page says what we keep about you, why, and for how long. It covers the PrintLey Android app and the PrintLey website.</p>

      <h2>What we keep</h2>
      <ul>
        <li><strong>Your files.</strong> A file you send to a shop is held privately on our server only so the shop can print it. It is never shown to other customers and never used for advertising.</li>
        <li><strong>Your account (optional).</strong> If you create an account for the PrintLey Wallet, we keep your name, your mobile number and your password. The password is stored only as a one-way scramble that nobody can read back.</li>
        <li><strong>Your orders.</strong> Which shop, the collection code, the amount, the payment method and the progress of the print. This lets you follow a print and lets the shop account for the money.</li>
        <li><strong>Wallet records.</strong> Your wallet balance, top-ups and what you spent. We never keep card numbers, card security codes, wallet PINs or one-time codes for payments.</li>
        <li><strong>Technical data.</strong> A scrambled form of your internet address, used only to stop abuse such as thousands of requests in a minute. We do not use advertising or analytics tools in the app.</li>
      </ul>

      <h2>What the app asks your phone for</h2>
      <ul>
        <li><strong>Camera</strong>: to read a shop&apos;s QR code, scan documents and CNIC cards, and take photos. Scanning and text recognition run on your phone. The picture leaves your phone only when you send it to a shop.</li>
        <li><strong>Photos and files</strong>: only the ones you choose to send.</li>
        <li><strong>Local network</strong>: so the app can find a shop&apos;s printer when you are in the same shop on the same Wi-Fi.</li>
        <li><strong>Internet</strong>: to reach PrintLey.</li>
      </ul>
      <p>Files you scan or save in the app&apos;s &ldquo;My files&rdquo; stay on your phone until you delete them or remove the app.</p>

      <h2>How long files are kept</h2>
      <ul>
        <li>Once every page of your order has been printed, your file is kept out of reach for one hour, so that PrintLey staff can bring it back for the shop if the printer failed. After that hour it is deleted for good.</li>
        <li>If you turn on <em>Delete my files as soon as they are printed</em> when you order, the file is deleted at once, with no hour.</li>
        <li>A file that is never ordered is deleted automatically soon after you leave the page.</li>
        <li>PrintLey staff never see your file or its name when they bring a file back. They see only the shop and the order code.</li>
      </ul>

      <h2>Who sees your information</h2>
      <p>The shop you send a file to can view your file to check it and print it, and sees your order. Nobody else does. We do not sell your information, and we do not share it with advertisers. If the law requires it, we may have to give information to the authorities.</p>

      <h2>Your choices</h2>
      <ul>
        <li>You can use PrintLey without an account: scan the shop&apos;s QR code and send your file.</li>
        <li>You can delete your files from the app&apos;s &ldquo;My files&rdquo; at any time.</li>
        <li><strong>Delete your account</strong> in the app (Settings) or at <a href="/delete-account">printley.mavin.pk/delete-account</a>. Your name, number and password are removed. Order and wallet records stay without your name or number, because print shops need them to account for payments.</li>
        <li>To see or correct your information, write to us at the address below.</li>
      </ul>

      <h2>Children</h2>
      <p>PrintLey is not made for children under 13, and we do not knowingly keep their information.</p>

      <h2>Changes</h2>
      <p>If we change this policy, the date at the top changes too. Big changes will also be shown in the app.</p>

      <h2>Contact</h2>
      <p>PrintLey by Mavin, Pakistan.{SUPPORT_EMAIL ? <> Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</> : " Ask the shop you use, or write to us through mavin.pk."}</p>
    </main>
  );
}
