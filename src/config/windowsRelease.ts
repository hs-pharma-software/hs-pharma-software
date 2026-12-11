/** The MAVIN desktop app for Windows (MAVIN Offline) offered on www.mavin.pk.
 * The installer is too large for the website itself. Its fixed address is
 * www.mavin.pk/downloads/windows/<file>, which next.config.ts sends on to the
 * file host (WINDOWS_DOWNLOAD_BASE; today download.mavin.pk, the UpCloud server,
 * /srv/downloads/windows). The installed app checks the same address for updates.
 *
 * A new version: raise the version in desktop/package.json, build it (desktop:
 * npm run dist), copy the .exe and its .blockmap to the host under their new
 * names (never replace an old file: the next update needs the old blockmap),
 * then copy latest.yml LAST (installed apps update from it), and update these values. */
export const WINDOWS_RELEASE = {
  appName: "MAVIN for Windows",
  versionName: "0.5.1",
  /** Release date shown on the website. */
  releaseDate: "2026-12-11",
  fileName: "MAVIN-Offline-Setup-0.5.1.exe",
  sizeBytes: 110_776_158,
  sha256: "6C2936B1A1029C7AFFEA8BA43F93F8A6AFF24B6381A50382736D5F3E63E6F8CB",
  needs: "Windows 10 or 11 (64-bit)",
  url: "https://www.mavin.pk/downloads/windows/MAVIN-Offline-Setup-0.5.1.exe",
  notes: [
    "Restaurants: choose a counter printer and a kitchen printer in Restaurant Settings. Kitchen tickets print in the kitchen, receipts at the counter; with one printer, both print on it.",
    "Restaurants: sending an order to the kitchen also prints a slip for the customer. It can be turned off.",
    "Settings: the Test receipt printer button is now directly in the Print Templates box, next to Templates.",
    "Faster: saving an invoice or purchase asks the server far fewer times, so long bills save much sooner.",
    "Fixed: while one bill is still saving, products can be searched and added to the next one.",
    "Fixed: editing an invoice whose items have no batch number added a new small stock row each time; the stock now goes back into the product's existing row.",
    "Print Templates has a Test receipt printer button: it prints four short slips with a ruler, to find the cause of blank paper at the top of receipts.",
    "Fixed: when you changed the units or pack size of a shared medicine, this computer kept showing the old ones for up to 3 hours, and saving the form again put the old units back. The change now reaches this computer at once.",
    "Fixed: a purchase that failed on one of its lines (for example a product whose unit is not one of the business's units) left the lines before it saved, with their stock, and pressing Save again repeated them. Such a purchase is now taken back out completely, and products whose units are missing are shown with Set units before saving.",
    "Fixed: editing an invoice now replaces every item it holds when you press Save, not only the ones that were on screen when you opened it, so items no longer repeat two or three times after a slow or repeated save.",
    "Fixed: pressing Save twice on an invoice or a purchase saved the lines twice. A second press is now ignored while the first is saving.",
    "Receipts: the printing rules of 0.4.4 are back, with the receipt itself kept narrow so the figures on the right are not cut.",
    "Receipts fit the 80 mm paper: the figures on the right of a bill are no longer cut, online and offline.",
    "The button that saves a new invoice reads Save and Print: the receipt prints on the Windows default printer by itself.",
    "Pre-installed suppliers: when MAVIN.pk gives a pharmacy, medical store or hospital pharmacy a district, the licensed distributors of that district appear in its supplier list, also on this computer, by themselves.",
    "A supplier you add here goes to MAVIN.pk when the connection is there, and is offered to other pharmacies of your district after approval. Your balances and purchases are never shared.",
    "The supplier list shows each distributor's town and licence number and can be searched by them.",
    "More than one login on a computer: switch from your profile (top right) between, for example, a pharmacy and MAVIN.pk's administrator. Each account has its own 4-digit PIN, set in its own Settings (App PIN), and its own data.",
    "Every account saved on this computer keeps its own copy of its data, also while another account is in use: the copy updates by itself, so switching is quick and needs no new download. An account is kept up to date in the background once it has signed in here.",
    "Signing in with the password still works for any account; \"Use password instead\" on the switch screen opens the sign-in form.",
    "The product list for offline selling updates by itself every 3 hours, whoever is signed in on the computer.",
    "The status button shows how many products are on this computer and warns when a copy is old. Sync now says whether it finished, or why it failed.",
    "If someone else signs in while a copy is updating, each login's data stays in its own copy.",
    "For MAVIN.pk's administrator: invoices to businesses, payments, reports and settings, also usable without internet; changes are sent when it returns. Nothing changes in a shop's own billing.",
    "Fixed: medicines newly added to the shared list could be missing on this computer. A copy that is hours behind now catches up first, and without internet the newest products saved on this computer are shown.",
    "Lost device key: the business owner can restore it with a code sent by email. The computer stays the same device, so sales waiting to sync go through.",
    "When MAVIN.pk merges a product you added with the same shared product, your stock, prices and bills move to it; if the pack size differs, they are converted so the number of units stays the same.",
    "Fewer waits and less data: when this computer's copy is slightly behind, it fetches only what changed and then answers invoice and purchase searches itself.",
    "The shared medicine and product list updates every 3 hours, or at once with Sync now; your own sales and stock stay current as before.",
    "A new version keeps this computer's copy: only the lists that changed are downloaded again.",
    "Much faster products with large medicine lists: pages and searches are answered by this computer, and a barcode scan at once.",
    "Search finds names and generic names that start with what you type; your own products and stock are found by any part of the name.",
    "In invoices and purchases, Enter or Tab visits every box of a product, filled ones too, then goes to the next product search. The last purchase rate shows in the purchase rate box.",
    "Product Details fits on one page: the product's name in large letters with its category, company and distributor under it.",
    "The status button shows the progress of this computer's copy, when it was last updated, and Sync now.",
    "Fixed: after closing and opening again, your data shows after the PIN (if the password is asked once after this update, enter it).",
    "New invoices and purchases save in the background, so the next one can be entered at once; if a save fails, the form comes back as it was.",
    "New invoices print on the Windows default printer without asking.",
    "Syncs when there is something to do (a save, the internet returning, Sync now), and keeps your records on this computer up to date while you work.",
    "Stock Register: search products (also finished ones), companies, distributors and generic names, and see each product's purchases, sales and available stock, with changes of distributor.",
    "Pharmacies and general stores: when a product's retail price changes, tell others with one answer, and see this week's price and pack size changes on the dashboard.",
    "Opens signed in: no password every time. A 4-digit PIN can lock the app.",
    "Your business's data and a daily backup are kept on a second drive (not the Windows drive) when the computer has one.",
    "Lighter on the computer: fewer background checks.",
    "New: Radiology Centres work offline — reception, registration, orders, fees, examinations and signing reports are saved on this computer and synced when the internet returns.",
    "Ultrasound reports are written out in sentences from the values entered, with an editable preview before signing; values stay as entered and a signed report cannot change.",
    "Reports print on one A4 page with the business logo, the radiologist's name and the QR code; Radiology and Lab use A4 report templates only.",
    "Shorter patient form for Radiology and Lab; radiologist list, radiology staff roles and editing a login's role.",
    "New: distributors and electronics / solar stores bill offline too — sale invoices, bookings, payments and returns are saved on this computer and booked on MAVIN.pk when the internet returns.",
    "New: hospital pharmacies, mobile shops (accessories) and cloth stores (with the customer's custom size) sell offline.",
    "Fast screens for every business: your data is copied to this computer once, then only changes are fetched while you work. Every business can also view its data offline.",
    "Updates itself: new versions download in the background (only the parts that changed) and install when you close the app.",
    "Billing continues when the internet is down and syncs when it returns.",
    "Offline now: credit sales on a customer's account, bonus, charges, bill discount and editing invoices.",
    "An edit of an invoice that was changed online in the meantime is kept for the owner to review, never written over it.",
    "Still needs internet: FBR submission, extra customer discount, IMEI handsets and memorized drafts.",
  ],
} as const;

/** "107.1 MB" (binary megabytes, as Windows shows file sizes). */
export const windowsSizeLabel = () => `${(WINDOWS_RELEASE.sizeBytes / 1024 / 1024).toFixed(1)} MB`;

/** "13 November 2026". */
export const windowsReleaseDateLabel = () =>
  new Date(`${WINDOWS_RELEASE.releaseDate}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
