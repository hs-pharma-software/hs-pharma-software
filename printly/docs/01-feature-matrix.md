# PrintLey by Mavin: reference feature matrix

Reference: https://scaniy.com, read on 2026-12-10.

How it was read: `robots.txt`, `sitemap.xml`, `llms.txt`, `llms-full.txt` and
`pricing.md`, all published by the site for crawlers. Its pages are drawn by
JavaScript and were not rendered. **No login, portal, dashboard or backend was
accessed.** Nothing below describes private screens.

## A. Publicly observed on the reference

| Area | What the reference says |
|---|---|
| Core flow | Customer scans a counter QR, uploads, pays, the shop printer prints on its own. No app or account needed |
| Files | PDF, JPG, PNG, DOCX |
| Payment | JazzCash, Easypaisa, card, cash with counter confirmation; an app wallet with withdrawal |
| Collection | Four-letter pickup code. Shop sees code, page count and amount, not the file |
| Privacy | File deleted when it finishes printing, or when an unpaid job expires |
| Scanner (in the browser) | Edge detection, corner adjust, turn/flip, filters, brightness/contrast, pen and text, up to 30 pages, text extraction |
| Scanner outputs | Document, photo print, ID card (both sides, real size), passport page, passport photo sheet |
| Desktop | Print agent for Windows (macOS/Linux listed on higher plans) |
| Plans | Starter Rs 499 (1 printer, 1 staff), Growth Rs 999 (3 printers, 3 staff), Business Rs 1,499 (6 printers, 3 branches), Custom. Yearly gives 2 months free |
| Add-ons | Extra branch, WhatsApp message bundle, installation, kiosk cabinet |
| Promotion | Free Starter for the first 10 shops per city while they stay active |
| Higher plans | Duplex/A3/legal, routing rules, peak pricing, discount codes, staff roles, API and webhooks, custom branding, marketplace, health alerts |
| Refunds | Within 7 days for failed or spoiled prints; online refunded by the platform, cash by the shop |
| Pages | Product, pricing, free plan, how to print, signup, checkout, setup, download, kiosk machine, support, about, contact, docs, licensing, legal pages, many guides |

## B. Our requirements

Taken from the owner's brief. Status words used everywhere in these documents:

- **implemented** code exists
- **tested** an automated test exercises it
- **simulated** works only against a stand-in
- **needs credentials** / **needs hardware**
- **planned** not written yet

The live status of each item is in [03-status.md](03-status.md).

Where we deliberately differ from the reference:

| Topic | Reference | PrintLey |
|---|---|---|
| Money flow | Platform collects online payments and refunds them | Default is direct settlement to the shop's own merchant account. Platform collection stays off unless a contracted provider supports it |
| Customer wallet with withdrawal | Yes | Not built: stored value needs an approved provider design |
| Prices and limits | Published fixed prices | All admin-configured. Seed values are our own placeholders |
| Marketing claims | Shop counts, "first in Pakistan" | None until we have real figures |

## C. Unverified assumptions

- How the reference's agent talks to its server, renders PDFs, or detects a finished print.
- What its shop and admin dashboards contain beyond what plan lists name.
- Which payment gateways it contracts, and on what terms.
- JazzCash, Easypaisa, card and Raast integration details **for us**: the
  request and signature formats come from each provider's merchant
  documentation, which is issued on onboarding. No endpoint or signature is
  written until we have it.
