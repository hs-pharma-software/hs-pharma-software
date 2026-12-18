# PrintLey on Google Play: what to enter

Package name: `pk.mavin.printley` · App name: **PrintLey by Mavin** · Category: Tools (or Productivity) · Free · Contains ads: **No**

## Short description (80 characters at most)
- English: `Scan a shop's QR, send files, scan documents and CNIC copies, print.`
- اردو: `دکان کا QR اسکین کریں، فائل بھیجیں، دستاویز اور شناختی کارڈ کاپی پرنٹ کریں۔`

## Full description
English:

> PrintLey connects you to print shops. Scan the QR code at the counter, send your file, pay, and collect your pages. No waiting, no passing your phone around.
>
> - Send PDF, Word, Excel, PowerPoint and pictures to the shop
> - Scan documents with your camera: crop, turn, filters, brightness, retake and reorder pages
> - CNIC copy: both sides at real size on one sheet, several CNICs on one page, one or both sides of the paper, with an "only for" mark so the copy cannot be misused
> - Passport photo sheets at real size on A4, 4x6 or 5x7 paper, with a preview before you print
> - PDF tools: merge, split, organise pages, compress, convert, OCR, sign, watermark, page numbers, protect or unlock, and make a PDF from a web link
> - Enhance pictures with filters and an intensity slider
> - My Files shows page thumbnails: tap to edit, hold and drag to reorder
> - Invite friends and unlock rewards in the monthly campaign
> - Share a scan as PDF, separate JPG pictures or one long picture
> - Your files stay on your phone in "My files" until you choose to send them
> - Printed files are deleted from our server; choose "delete as soon as printed" if you want no waiting at all
> - Follow your order and use the PrintLey Wallet
> - Works in English, Roman Urdu and Urdu
>
> PrintLey does not show ads. Pages the app lays out carry a small PrintLey logo at the bottom unless you are a premium customer.

اردو:

> پرنٹ لی آپ کو پرنٹ شاپ سے جوڑتا ہے۔ کاؤنٹر پر QR اسکین کریں، اپنی فائل بھیجیں، ادائیگی کریں اور اپنے صفحات لے جائیں۔
> - PDF، ورڈ، ایکسل، پاور پوائنٹ اور تصویریں دکان کو بھیجیں
> - کیمرے سے دستاویز اسکین کریں: کراپ، گھمانا، فلٹر، روشنی اور صفحات کی ترتیب
> - شناختی کارڈ کاپی: دونوں رخ اصلی سائز میں ایک شیٹ پر، ایک صفحے پر کئی کارڈ
> - پاسپورٹ فوٹو شیٹ
> - اپنی فائلیں فون پر "My files" میں رہتی ہیں جب تک آپ بھیجنے کا فیصلہ نہ کریں
> - پرنٹ کے بعد فائل ہمارے سرور سے مٹ جاتی ہے

## Privacy policy web address
`https://printley.mavin.pk/privacy`

## Data safety form (answers)
| Question | Answer |
|---|---|
| Does the app collect or share user data? | Collects: yes. Shares with third parties: **no** (the shop a customer sends to is the service they asked for, not a third party share for Play's purposes; confirm with your adviser if unsure) |
| Is data encrypted in transit? | Yes (HTTPS) |
| Can users ask for data to be deleted? | Yes. Files: delete in the app and automatic deletion after printing. Account: in the app (Settings) and at https://printley.mavin.pk/delete-account |
| Personal info: Name | Collected (optional account), required for the account, not shared |
| Personal info: Phone number | Collected (optional account), used for sign-in and contact, not shared |
| Financial info: purchase history | Collected (orders and wallet records), not shared. No card numbers, PINs or OTPs are stored |
| Photos and videos | Collected only when the user sends a photo or scan to a shop; processed to print; deleted after printing |
| Files and docs | Collected only when the user sends a file; deleted after printing |
| App activity, device IDs, location, contacts, audio, health | Not collected |
| Advertising ID / analytics / crash reporting | Not used |

## Permissions to explain
- Camera: scan QR codes, documents and CNIC cards; take photos.
- Local network (ACCESS_LOCAL_NETWORK): find a shop's printer on the shop Wi-Fi.
- Internet and network state: reach PrintLey.

## Content rating and audience
- Rating questionnaire: no violence, no sexual content, no gambling, no user-to-user chat. Expected: Everyone.
- Target audience: 18 and over (the app handles ID card copies and payments), so it is not a "for children" app.

## Things Play will ask that need your decision
1. **Contact email:** `support@mavin.pk` (set in `src/ui/contact.ts`, shown on the privacy page).
2. **Account deletion web address** (Data safety, "Delete account URL"): `https://printley.mavin.pk/delete-account`. In the app: Settings, Delete my account (from 1.5.0).
3. **Developer verification** is done; the app package must be added to the verified developer account when creating the app.
4. **Signing key:** use Play App Signing and upload the current key (`D:\Pharmacy\printley-signing\`) so people who installed from the website can update from Play. Needs Play's `pepk.jar` and the encryption key from Play Console (App integrity, then App signing).

## Listing pictures
Screenshots must come from a real phone (the PC's emulator is too slow here). Suggested 6: scan a shop QR, the shop screen with files, scan documents with the page editor, CNIC copy, Files tab, order tracking. Play wants PNG or JPG, 16:9 to 9:16, at least 1080 px on the short side is ideal.
- App icon 512×512 PNG, feature graphic 1024×500, at least 2 phone screenshots (aim for 5 to 8). See `docs/play-store-assets/` once made.

## Release notes for Play (copy into each release)
Android 1.11.1 (code 22):
```
<en-US>
PDF tools now fit every phone and tablet screen: page cards, Print a file and all tool screens are easier to use.
</en-US>
```
Android 1.11.0 (code 21):
```
<en-US>
New: monthly invite campaign with levels, a gold card and crown for premium customers, PDF tools as tiles, PDF from a web link, page thumbnails in My Files with drag to reorder, a filter intensity slider, and a passport photo sheet preview on 4x6 and 5x7 paper. A small PrintLey logo now appears at the bottom of the sheets the app makes, unless you are premium.
</en-US>
```

## Data safety: what changed since the first answers
- **Invites and referrals (new):** when a customer types a friend's user ID or a shop code at sign-up, PrintLey stores who invited whom (an account link, no extra personal data). Answer: Personal info: user IDs (account-linked, not shared). If the form has "User IDs" as a type, tick it: collected, required for the account, not shared, not used for ads.
- **Everything else is unchanged:** no ads, no analytics, no location, no contacts. The new PDF tools and the "PDF from a link" run on the phone; a link is fetched from the address the customer types and the file is not sent to PrintLey.
- Review each answer in Play Console against this list before submitting.

## Play Console to-do, in order
1. **Production/Testing track:** create the release and upload `D:\Pharmacy\printley-play\PrintLey-1.11.1-code22.aab` (1.11.0 is already in internal testing; add 1.11.1 to the closed test), paste the release notes above, Next, Save and roll out.
2. **App content:** Privacy policy (`https://printley.mavin.pk/privacy`), Ads (No), App access (the app works without signing in; give reviewers the demo account only inside Play's own form), Content rating questionnaire, Target audience 18+, Data safety (table above), Account deletion URL (`https://printley.mavin.pk/delete-account`), Government apps (No), Financial features (the app has a wallet topped up by bank transfer or similar; it is not a bank, loan or investment app, so tick "My app doesn't provide any financial features" unless Play's wording says wallets count; check the wording on screen).
3. **Store listing:** short and full description from this file (English; add Urdu as a second language), icon `docs/play-store-assets/icon-512.png`, feature graphic `feature-graphic-1024x500.png`, phone screenshots from `screenshots/`, 7 and 10 inch tablet screenshots from `tablet-7inch/` and `tablet-10inch/`. The screenshots are from before the 1.8.0 look; retake from a phone when you can.
4. **App integrity:** keep Play App Signing with our current key (upload via `pepk.jar`). When Play shows the app signing certificate SHA-256, add it next to ours in `public/.well-known/assetlinks.json` so shop QR links open the app.
5. **New personal developer accounts:** a closed test with at least 12 testers opted in for 14 days is required before Production. Add the testers' emails in Testing, Closed testing, then send them the opt-in link.
