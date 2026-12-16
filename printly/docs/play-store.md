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
> - Passport photo sheets at real size
> - Share a scan as PDF, separate JPG pictures or one long picture
> - Your files stay on your phone in "My files" until you choose to send them
> - Printed files are deleted from our server; choose "delete as soon as printed" if you want no waiting at all
> - Follow your order and use the PrintLey Wallet
> - Works in English, Roman Urdu and Urdu
>
> PrintLey does not show ads.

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
| Can users ask for data to be deleted? | Yes. Files: delete in the app and automatic deletion after printing. Account: on request (see the account deletion note below) |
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
1. **Contact email** shown on the listing and the privacy page: set `SUPPORT_EMAIL` in `src/ui/contact.ts`.
2. **Account deletion web address.** Because the app lets people create an account, Play requires a web page where an account can be deleted and an in-app way to start it. Not built yet.
3. **Developer verification** is done; the app package must be added to the verified developer account when creating the app.
4. **Signing key:** use Play App Signing and upload the current key (`D:\Pharmacy\printley-signing\`) so people who installed from the website can update from Play. Needs Play's `pepk.jar` and the encryption key from Play Console (App integrity, then App signing).

## Listing pictures
Screenshots must come from a real phone (the PC's emulator is too slow here). Suggested 6: scan a shop QR, the shop screen with files, scan documents with the page editor, CNIC copy, Files tab, order tracking. Play wants PNG or JPG, 16:9 to 9:16, at least 1080 px on the short side is ideal.
- App icon 512×512 PNG, feature graphic 1024×500, at least 2 phone screenshots (aim for 5 to 8). See `docs/play-store-assets/` once made.
