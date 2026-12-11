# PrintLey: what is done and what is not

As of 2026-12-11. Nothing is deployed and no live payment is connected.

**Tested** = an automated test exercises it. **Built** = written, not covered by
a test. **Simulated** = proven only against a stand-in. **Blocked** = needs
credentials or hardware. **Planned** = not written.

## Customer printing

| Feature | Status |
|---|---|
| Permanent shop URL and QR; closed-shop reason | Tested |
| Upload PDF, JPG, PNG; type checked by content; size and page limits | Tested |
| Password-protected and damaged PDFs, macro files refused | Tested (damaged, macros); built (password) |
| Word (.docx) conversion | Built. **Blocked:** needs LibreOffice, not on the development PC |
| Several files, settings per file | Built |
| Page ranges, copies, colour, duplex, server price, tampered total refused | Tested |
| Unsupported printer settings refused before payment | Tested |
| PDF preview | Built (opens in the phone's viewer). Thumbnails planned |
| Orientation choice in the kiosk | Planned (server and agent accept it) |
| English and Urdu on kiosk and tracking | Built. Urdu needs a native reader's check |
| Live status, collection code, unguessable tracking link | Tested |
| Printable receipt | Planned (tracking page shows amount and items) |
| Report a problem on a paid order; WhatsApp and call the shop | Tested (report); built (links) |

## Scanner tools (mobile app)

None of these has been run on a real phone yet.

| Feature | Status |
|---|---|
| Take a photo and print it | Built (browser file picker and mobile app) |
| Edge detection, crop, filters, multi-page scan to PDF | Built (Google ML Kit scanner; needs Google Play services) |
| CNIC / card copy at real size, with a purpose watermark | Tested (PDF is produced). Real size needs a ruler check on paper |
| Passport and stamp-size photo sheets | Tested (layout and PDF) |
| Extract text (OCR) | Built. English / Latin script only, no Urdu |
| In the browser kiosk | Planned |

## Shops and platform

| Feature | Status |
|---|---|
| Registration, approval, subscription gate, onboarding checklist | Tested |
| Email/password sign-in, rate limits, sessions, cross-site protection | Tested |
| Phone OTP, Google sign-in, MFA, email verification, password reset | Planned. OTP needs an SMS/WhatsApp provider |
| Shop photograph at registration | Planned |
| Public shop list by city; a shop can hide itself | Tested |
| Roles owner / manager / counter; plan limits on printers and staff | Tested |
| Overview, queue, cash confirm, transfer check, stuck-job decision | Tested (API), checked in a browser |
| Printers, pairing, revocation, rates, hours, pause, QR standee PDF/PNG | Tested (API) / built (screens) |
| Reports by day/week/month, CSV and PDF export | Planned (today's totals only) |
| Extra branches | Schema and branch switcher built; no "add branch" screen |
| Subscription invoices, record payment | Tested. Renewals, grace period, upgrades, coupons planned |
| Super Admin: approvals, plans, agent health, audit log | Built |
| Support tickets, announcements, referrals and commissions, content management | Planned (tables exist for tickets and referrals) |

## Payments

| Method | Status |
|---|---|
| Cash with staff confirmation, once only | Tested |
| Manual transfer, blocked until verified | Tested |
| Refund due / returned, separate shop and platform ledgers | Tested |
| Webhook signature, replay, wrong amount, late success | Simulated (demo provider, impossible in production) |
| Shop's own JazzCash / Easypaisa / bank QR, shown to the customer, saved to the phone | Tested. Saving to the gallery not run on a phone |
| Super Admin: store JazzCash, Easypaisa, 1Bill credentials (encrypted) | Tested |
| Taking money through JazzCash, Easypaisa, 1Bill | **Blocked:** needs each company's merchant integration document. "Go live" stays off until then |
| Visa/Mastercard, Raast | **Blocked:** need merchant accounts |

## Wallet and rewards

Off until the Super Admin switches it on. Holding customers' money may need State
Bank of Pakistan approval or a licensed partner: get legal advice first.

| Feature | Status |
|---|---|
| Customer account by mobile number and password; user ID | Tested. The number is not verified (needs an SMS provider). A forgotten password gets a temporary one from Super Admin, and the customer can change it in the app |
| Top-up: send money, type the transaction ID, Super Admin approves; an ID works once | Tested |
| Pay for a print from the wallet; no overspending; refunds go back by themselves | Tested |
| What PrintLey owes each shop for wallet prints; record payment | Tested |
| Invite reward, after the friend pays for a print; once per friend | Tested |
| Follow reward, once per page | Tested. A follow cannot be verified |
| Wallet in the web kiosk | Planned (app only) |
| Withdrawing money from the wallet | Not offered |

## Print agent

| Feature | Status |
|---|---|
| Pairing, one-time code, scoped token, revocation | Tested |
| Heartbeat, claim with lease, bounded retries | Tested |
| Crash journal; uncertain prints go to a person | Tested (simulated printer) |
| Reading Windows printers and capabilities | Run on the development PC (7 printers read correctly) |
| Silent printing through SumatraPDF, spooler watching, test page | Built. **Blocked: no physical print has been made** |
| Token encrypted with Windows DPAPI | Built |
| Desktop app "PrintLey Shop": connect, pick B&W and colour printers, printer settings and properties, test page, orders, tray, start with Windows | Run on the development PC (connected, listed 7 printers). Printer dialogs and printing not tried |
| Windows installer | Built, **not code-signed** (Windows will warn) |
| Each job goes to the chosen printer; auto-print on or off | Tested |
| Signed automatic updates | Planned |
| macOS / Linux | Planned (driver interface is ready) |

## Mobile app

| Feature | Status |
|---|---|
| Home, Files, Print, My Prints, Settings | Tested (screens). **Not run on a phone** |
| Scan QR or type code, upload, photo, settings, order, track | Built; screens partly tested |
| Private file shelf, kept only on the phone | Built |
| Find shops by city, directions, price calculator | Tested |
| English, Roman Urdu, Urdu (Nastaliq, right to left), dark mode | Tested. Urdu needs a native reader's check |
| Help questions and a plain privacy page | Built. Legal policies planned |
| Owner: sign in, today, queue, cash, transfer, stuck jobs, pause, printer health | Built |
| Account, wallet, add money, history, invite & earn, follow & earn, pay from wallet | Tested (screens). **Not run on a phone** |
| Report a problem, WhatsApp or call the shop | Tested |
| Map view, live chat, push notifications | Planned |
| iOS | Code is portable; not built (needs a Mac) |

## Inside MAVIN

A **Print Shop** business type is added to MAVIN (counter billing, stationery,
services). The Super Admin creates its subscription plan in MAVIN's Plans screen
like any other. Not deployed. One sign-in across MAVIN and PrintLey, and PrintLey
sales inside MAVIN reports, are planned.

## Not started

WhatsApp messages, weekly reports, API keys and outgoing
webhooks, custom branding, SSO, kiosk-hosting enquiries, marketing pages beyond
home and pricing (guides, setup, contact, legal policies), S3 storage, malware
scanning.

## Before real customers

1. A physical print on the shop's printer, including both sides and a 100 mm size check.
2. First deployment with Docker, then a Word file through the converter.
3. Terms, privacy and refund pages (need the business's own decisions).
4. A security review of the deployed system.
5. SumatraPDF is bundled with the installer (GPLv3; licence and source link in `desktop/vendor/SumatraPDF`).
6. A code-signing certificate for the installer.
7. Legal advice about the wallet.

## Office files and preview

Word, Excel and PowerPoint (.docx, .xlsx, .pptx) are converted to PDF and the
customer must check the preview before ordering. If it looks wrong they can let
the shop print it: after payment the shop downloads the original, prints it and
presses Printed, which deletes the file. Old formats (.doc, .xls, .ppt) and files
with macros are not accepted.

## Test results

`npm test` in `printly/`: 46 tests (21 platform journeys, 12 wallet and shop
printing, 4 office files, 9 print agent), all passing. `flutter test` in `printly/mobile/`: 20
tests, all passing. One end-to-end order was also run over HTTP against the production
build with the real agent code and a simulated printer.
