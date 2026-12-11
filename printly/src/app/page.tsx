import { ArrowRight, Banknote, BellRing, Check, ChevronDown, Download, FileUp, Languages, Monitor, PackageCheck, Printer, QrCode, ReceiptText, ShieldCheck, SlidersHorizontal, Smartphone, Trash2, Wallet, Zap } from "lucide-react";
import { Header } from "../ui/client.tsx";
import { ANDROID, WINDOWS } from "../ui/downloads.ts";
import { Plans } from "../ui/plans.tsx";

const STEPS = [
  { who: "Customer", title: "Scan the QR", text: "The code on the counter opens that shop's own page, with that shop's prices.", Icon: QrCode },
  { who: "Customer", title: "Upload the file", text: "PDF, Word, Excel, PowerPoint or a photo. It goes to the print queue, not to anyone's WhatsApp.", Icon: FileUp },
  { who: "Customer", title: "Choose and see the price", text: "Check the preview, then pick copies, colour or black and white, one side or both.", Icon: SlidersHorizontal },
  { who: "Customer", title: "Pay", text: "Cash at the counter, or scan the shop's JazzCash, Easypaisa or bank QR.", Icon: Wallet },
  { who: "Shop", title: "Paid & Print", text: "One tap on the computer or the phone, and the right printer starts.", Icon: Printer },
  { who: "Customer", title: "Collect", text: "Say the 4-letter code, take the pages. The file is then deleted.", Icon: PackageCheck },
];

const FEATURES = [
  { title: "One QR for your shop", text: "Print the standee once. Customers need no app and no account.", Icon: QrCode },
  { title: "The right printer every time", text: "Pick one printer for black and white and another for colour.", Icon: Printer },
  { title: "Paid & Print from your phone", text: "Confirm the money on your mobile and the shop computer prints.", Icon: Zap },
  { title: "Your own payment QR", text: "Upload your JazzCash, Easypaisa or bank QR. Customers save it and pay you directly.", Icon: Banknote },
  { title: "Files delete themselves", text: "A document is kept only until it prints. Staff see the file only if you ask them to print it for you.", Icon: Trash2 },
  { title: "Daily earnings", text: "Every job has its price and payment method, so the day's total matches your cash.", Icon: ReceiptText },
  { title: "Problems reach you", text: "A customer can report a bad print from their phone, or WhatsApp the shop.", Icon: BellRing },
  { title: "English and Urdu", text: "Customers choose the language they are comfortable with.", Icon: Languages },
];

const WHO = [
  { name: "The customer", before: "Waits for the shopkeeper, sends files on WhatsApp or hands over a USB, then explains the settings twice.", after: "Scans, uploads, chooses, pays and collects. The price is known before paying." },
  { name: "The shop owner", before: "Downloads files from chats, counts pages, works out prices and looks for change.", after: "Sets prices once, taps Paid & Print, and reads the day's total on one screen." },
  { name: "The owner of several branches", before: "No clear picture of what each branch printed or collected.", after: "Every branch reports to one dashboard, each with its own prices and printers." },
];

const FAQ = [
  { q: "Do customers have to install the app?", a: "No. Scanning the shop's QR with the phone camera opens the page in the browser. The Android app is there for people who print often, and for shop owners who want to confirm payments on the move." },
  { q: "What does a shop need?", a: "A Windows computer, the printer you already own, internet, and the free PrintLey Shop program. The program uses SumatraPDF, a free PDF printer, which it asks you to install once." },
  { q: "How does the money reach me?", a: "Cash is paid at your counter. For online transfers, customers pay your own JazzCash, Easypaisa or bank account and you confirm it before printing." },
  { q: "What happens to a customer's file?", a: "It is deleted as soon as it has printed. Uploads that are never paid for are deleted after 30 minutes." },
  { q: "What if the printer or the computer is off?", a: "The paid job waits in the queue and your dashboard shows the printer is offline. A job that cannot be printed within 24 hours is marked for refund." },
];

/** The two download buttons, in the hero and again lower down. */
function Downloads() {
  return (
    <div className="downloads">
      <a className="get" href={ANDROID.file} download>
        <Smartphone size={26} aria-hidden />
        <span><small>Download for</small><strong>Android</strong></span>
        <Download size={18} aria-hidden />
      </a>
      <a className="get light" href={WINDOWS.file} download>
        <Monitor size={26} aria-hidden />
        <span><small>Shop computer</small><strong>Windows</strong></span>
        <Download size={18} aria-hidden />
      </a>
    </div>
  );
}

export default function Home() {
  return (
    <>
      <Header right={<><a className="nav-link hide-sm" href="#how">How it works</a><a className="nav-link hide-sm" href="#download">Download</a><a className="nav-link hide-sm" href="#pricing">Pricing</a><a className="nav-link" href="/login">Sign in</a><a className="button hide-sm" href="/signup">Register your shop</a></>} />
      <main>
        <div className="hero-band">
          <section className="wrap hero">
            <div>
              <span className="pill"><QrCode size={16} aria-hidden /> QR self-service printing in Pakistan</span>
              <h1>Scan. Pay. <em>Print.</em></h1>
              <div><p className="urdu" lang="ur" dir="rtl">QR اسکین کریں، ادائیگی کریں اور اپنا پرنٹ لے لیں۔</p></div>
              <p className="lead">Customers scan the QR on your counter, send their files and pay. You tap once and your printer does the rest. No WhatsApp back and forth, no USB drives.</p>
              <Downloads />
              <p className="hero-or"><a href="/signup">Register your shop <ArrowRight size={16} aria-hidden /></a></p>
              <ul className="ticks">
                <li><Check size={18} aria-hidden /> Customers need no app</li>
                <li><Check size={18} aria-hidden /> Price shown before paying</li>
                <li><Check size={18} aria-hidden /> Files deleted after printing</li>
              </ul>
            </div>
            {/* An illustration of the customer's screen, with a made-up order. */}
            <div className="phone" aria-hidden>
              <div className="row between"><strong>Your print</strong><span className="tag good dot">Printing</span></div>
              <div className="ticket">
                <div className="ticket-top">
                  <div className="muted">Collection code</div>
                  <div className="code">K7P2</div>
                </div>
                <div className="ticket-bottom"><div className="big">Rs 60</div></div>
              </div>
              <div className="line"><span>Assignment.pdf</span><strong>6 pages</strong></div>
              <div className="line"><span>Black &amp; white, A4</span><strong>Rs 60</strong></div>
              <div className="line"><span><Banknote size={15} style={{ verticalAlign: "-3px" }} /> Cash at counter</span><strong>Paid</strong></div>
            </div>
          </section>
        </div>

        <section className="wrap section" id="how">
          <h2>From the counter to the printed page</h2>
          <p className="sub">Six steps, and the shopkeeper only has to do one of them.</p>
          <ol className="flow three">
            {STEPS.map(({ who, title, text, Icon }) => (
              <li key={title}>
                <span className="icon-chip solid"><Icon size={22} aria-hidden /></span>
                <h3>{title}</h3>
                <span className={`tag${who === "Shop" ? " warn" : ""}`}>{who}</span>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="wrap section">
          <h2>Everything a print counter needs</h2>
          <p className="sub">Built for the shop you already have. No kiosk machine to buy.</p>
          <div className="grid features">
            {FEATURES.map(({ title, text, Icon }) => (
              <div className="card" key={title}>
                <span className="icon-chip"><Icon size={22} aria-hidden /></span>
                <h3>{title}</h3>
                <p className="muted">{text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="wrap section">
          <h2>Less waiting for everyone</h2>
          <div className="grid who">
            {WHO.map((w) => (
              <div className="card" key={w.name}>
                <h3>{w.name}</h3>
                <p className="label">Today</p>
                <p className="muted">{w.before}</p>
                <p className="label good">With PrintLey</p>
                <p>{w.after}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="wrap section" id="download">
          <h2>Get the apps</h2>
          <div className="grid apps">
            <div className="card">
              <span className="icon-chip solid"><Smartphone size={22} aria-hidden /></span>
              <h3>PrintLey for Android</h3>
              <p className="muted">Scan a shop, send files and follow your print. Shop owners confirm payments and start prints from anywhere.</p>
              <a className="button wide" href={ANDROID.file} download><Download size={18} aria-hidden /> Download APK</a>
              <p className="fine">Version {ANDROID.version}{ANDROID.size && ` · ${ANDROID.size}`} · {ANDROID.needs}. Your phone will ask you to allow installing from your browser.</p>
            </div>
            <div className="card">
              <span className="icon-chip solid"><Monitor size={22} aria-hidden /></span>
              <h3>PrintLey Shop for Windows</h3>
              <p className="muted">Sits on the shop computer, finds your printers and prints paid jobs. Choose which printer does black and white and which does colour.</p>
              <a className="button wide" href={WINDOWS.file} download><Download size={18} aria-hidden /> Download for Windows</a>
              <p className="fine">Version {WINDOWS.version} · {WINDOWS.size} · {WINDOWS.needs}. Windows may warn about a new publisher: choose More info, then Run anyway.</p>
            </div>
          </div>
        </section>

        <section className="wrap section" id="pricing">
          <h2>A flat monthly fee</h2>
          <p className="sub">You set your own price per page.</p>
          <Plans />
        </section>

        <section className="wrap section faq">
          <h2>Questions</h2>
          {FAQ.map((f) => (
            <details key={f.q}>
              <summary>{f.q}<ChevronDown size={20} aria-hidden /></summary>
              <p>{f.a}</p>
            </details>
          ))}
        </section>

        <section className="wrap">
          <div className="cta">
            <ShieldCheck size={30} aria-hidden />
            <h2>Give your counter a QR code</h2>
            <p>Register your shop, set your prices, and print the standee.</p>
            <a className="button lg" href="/signup">Register your shop <ArrowRight size={20} aria-hidden /></a>
          </div>
        </section>
      </main>
      <footer className="footer">
        <div className="wrap">
          <img src="/brand/logo.png" alt="PrintLey by Mavin. Scan, Pay, Print" width={150} height={154} />
          <div className="row">
            <a className="nav-link" href="#download">Download</a>
            <a className="nav-link" href="/pricing">Pricing</a>
            <a className="nav-link" href="/signup">Register</a>
            <a className="nav-link" href="/login">Shop sign in</a>
            <a className="nav-link" href="https://www.mavin.pk">Mavin.pk</a>
          </div>
        </div>
      </footer>
    </>
  );
}
