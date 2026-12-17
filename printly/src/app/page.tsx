import { ArrowRight, Banknote, BellRing, Check, ChevronDown, Download, FileUp, FileText, Image as ImageIcon, Languages, MessageCircle, Monitor, PackageCheck, Printer, QrCode, ReceiptText, ScanLine, ShieldCheck, SlidersHorizontal, Smartphone, Trash2, Wallet, Wifi, WifiOff, Zap } from "lucide-react";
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

const OFFLINE = [
  { title: "Same Wi-Fi, no internet needed", text: "Send a file from the phone straight to the shop computer over the shop's own Wi-Fi. Pair once by scanning a code.", Icon: WifiOff },
  { title: "Files up to 500 MB", text: "Big PDFs go across in small pieces, so a long file does not have to arrive in one go.", Icon: FileUp },
  { title: "Cut off? Carry on", text: "If the Wi-Fi drops, the transfer pauses and resumes from where it stopped. You can also cancel or start again.", Icon: Wifi },
  { title: "Counted later", text: "Jobs printed without internet are reported to your dashboard when the shop is back online.", Icon: ReceiptText },
];

const TOOLS = [
  { group: "Print a file", Icon: Printer, items: ["Open a PDF, picture or Word file", "Turn, crop and add text", "Page thumbnails load as you scroll", "Print on the paper you choose"] },
  { group: "Photos", Icon: ImageIcon, items: ["Passport, ID and visa photo sheets", "Collages and photo sheets up to A4", "Enhance, crop and rotate pictures", "Compress or convert JPG"] },
  { group: "PDF tools", Icon: FileText, items: ["Merge, split, organize and crop", "Compress, protect and unlock", "Sign, watermark and number pages", "Fill in forms, convert to Word or pictures"] },
  { group: "Scan & read", Icon: ScanLine, items: ["Scan from the shop scanner", "Clean up, crop and save as PDF", "OCR: read the words in a scan", "Save a web page as PDF"] },
];

/** A drawn picture of the Shop computer's live queue, with made-up jobs. */
function Workspace() {
  const rows = [
    { name: "Assignment.pdf", from: "Phone · nearby Wi-Fi", state: "Waiting", cls: "warn", act: "Release to Print" },
    { name: "Order K7P2", from: "Online order · paid", state: "Ready", cls: "good", act: "Release to Print" },
    { name: "Photos 4x6.pdf", from: "Phone · receiving 62%", state: "Receiving", cls: "", act: "" },
  ];
  return (
    <div className="ws-demo" role="img" aria-label="The PrintLey Shop window: a left menu, quick actions and a live print queue">
      <div className="wsd-bar"><strong>PrintLey Shop</strong><span className="tag good dot">Printer ready</span></div>
      <div className="wsd-body">
        <ul className="wsd-menu" aria-hidden>
          <li className="on">Overview</li><li>Print queue</li><li>Print a file</li><li>Tools</li><li>Printers</li>
        </ul>
        <div className="wsd-main" aria-hidden>
          <div className="wsd-quick"><span>Open File</span><span>Receive from Mobile</span><span>Scan</span><span>Passport Photos</span></div>
          {rows.map((r) => (
            <div className="wsd-row" key={r.name}>
              <span><strong>{r.name}</strong><small>{r.from}</small></span>
              <span className={`tag ${r.cls}`}>{r.state}</span>
              {r.act ? <span className="wsd-act">{r.act}</span> : <span className="wsd-bar2"><i /></span>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const WHO = [
  { name: "The customer", before: "Waits for the shopkeeper, sends files on WhatsApp or hands over a USB, then explains the settings twice.", after: "Scans, uploads, chooses, pays and collects. The price is known before paying." },
  { name: "The shop owner", before: "Downloads files from chats, counts pages, works out prices and looks for change.", after: "Sets prices once, taps Paid & Print, and reads the day's total on one screen." },
  { name: "The owner of several branches", before: "No clear picture of what each branch printed or collected.", after: "Every branch reports to one dashboard, each with its own prices and printers." },
];

const FAQ = [
  { q: "Do customers have to install the app?", a: "No. Scanning the shop's QR with the phone camera opens the page in the browser. The Android app is there for people who print often, and for shop owners who want to confirm payments on the move." },
  { q: "What does a shop need?", a: "A Windows computer, the printer you already own, internet, and the free PrintLey Shop program. Everything it needs to print is included." },
  { q: "How does the money reach me?", a: "Cash is paid at your counter. For online transfers, customers pay your own JazzCash, Easypaisa or bank account and you confirm it before printing." },
  { q: "Can customers print if the internet is down?", a: "Yes, with the Android app. The phone and the shop computer must be on the same Wi-Fi. Files up to 500 MB are sent in pieces and carry on if the connection drops. The job is added to your dashboard when the shop is online again." },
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
      <Header right={<><a className="nav-link hide-sm" href="#how">How it works</a><a className="nav-link hide-sm" href="#shop">The Shop app</a><a className="nav-link hide-sm" href="#offline">Offline</a><a className="nav-link hide-sm" href="#download">Download</a><a className="nav-link hide-sm" href="#pricing">Pricing</a><a className="nav-link" href="/login">Sign in</a><a className="button hide-sm" href="/signup">Register your shop</a></>} />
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

        <section className="wrap section" id="shop">
          <div className="split">
            <div>
              <span className="pill"><Monitor size={16} aria-hidden /> PrintLey Shop for Windows</span>
              <h2 className="left">One window for the whole counter</h2>
              <p className="muted lead2">A menu on the left that folds away on small screens, four quick actions at the top, and a live queue where every job waits for your tap.</p>
              <ul className="ticks col">
                <li><Check size={18} aria-hidden /> Open File, Receive from Mobile, Scan and Passport Photos in one tap</li>
                <li><Check size={18} aria-hidden /> Online orders, phone transfers and nearby files in the same queue</li>
                <li><Check size={18} aria-hidden /> Release to Print starts the printer you chose</li>
                <li><Check size={18} aria-hidden /> Fits a 1366 x 768 laptop, even at 125% scaling</li>
              </ul>
            </div>
            <Workspace />
          </div>
        </section>

        <section className="band" id="offline">
          <div className="wrap section">
            <h2>Print even when the internet is down</h2>
            <p className="sub">Customers with the Android app can send files to the shop computer over the shop's Wi-Fi.</p>
            <div className="grid features">
              {OFFLINE.map(({ title, text, Icon }) => (
                <div className="card" key={title}>
                  <span className="icon-chip solid"><Icon size={22} aria-hidden /></span>
                  <h3>{title}</h3>
                  <p className="muted">{text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="wrap section" id="tools">
          <h2>Tools the counter uses every day</h2>
          <p className="sub">Built into PrintLey Shop, so there is nothing else to install.</p>
          <div className="grid tools">
            {TOOLS.map(({ group, Icon, items }) => (
              <div className="card" key={group}>
                <span className="icon-chip"><Icon size={22} aria-hidden /></span>
                <h3>{group}</h3>
                <ul className="mini">{items.map((i) => <li key={i}><Check size={15} aria-hidden /> {i}</li>)}</ul>
              </div>
            ))}
          </div>
          <div className="card wa">
            <span className="icon-chip good"><MessageCircle size={22} aria-hidden /></span>
            <div>
              <h3>WhatsApp beside your queue</h3>
              <p className="muted">Link your own WhatsApp by scanning its QR inside the Shop window. A file saved from a chat opens straight in the right tool, ready to print.</p>
            </div>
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
              <p className="muted">Scan a shop, send files and follow your print, also over the shop Wi-Fi without internet. Shop owners confirm payments and start prints from anywhere.</p>
              <a className="button wide" href={ANDROID.file} download><Download size={18} aria-hidden /> Download APK</a>
              <p className="fine">Version {ANDROID.version}{ANDROID.size && ` · ${ANDROID.size}`} · {ANDROID.needs}. Your phone will ask you to allow installing from your browser.</p>
            </div>
            <div className="card">
              <span className="icon-chip solid"><Monitor size={22} aria-hidden /></span>
              <h3>PrintLey Shop for Windows</h3>
              <p className="muted">Sits on the shop computer, finds your printers and prints paid jobs, with a live queue, scan, photo and PDF tools. Choose which printer does black and white and which does colour.</p>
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
            <a className="nav-link" href="#shop">The Shop app</a>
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
