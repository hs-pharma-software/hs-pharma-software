# MAVIN Business: backend changes and release steps

3.10.0 (2026-12-10): invoice actions on the phone (Mark paid, Edit, Clone, Delete, delivery challan, product warranty, print) and a new look for the invoice screens and the More menu. Server change only, no migration: `/invoices/actions` (`src/server/appScreens/common-invoice.ts`), the `can` list on `/api/app/invoices/` (`src/server/appInvoiceCan.ts`) and the web page `/invoices/open/` that Edit and Clone open inside the app.

3.8.0 (2026-12-08): distributor sales, bookings and deliveries on the phone. Server change only, no migration. 3.7.0 (the same day) added purchase and duty with migration v120.

## What 3.8.0 changed on the server

| Change | Where |
|---|---|
| Sales invoices, returns, payments, bookings and deliveries for the app | `src/server/appDistSales.ts`, `src/app/api/app/dist/route.server.ts`, `src/server/appDist.ts` |
| Sale and booking previews that write nothing | `src/lib/dist/store.ts` |
| Documents saved from the app are dated by the Pakistan day, not the server's UTC day (3.7.0 purchases saved between midnight and 5 am got the previous day) | `src/server/appDist.ts`, `src/lib/dist/store.ts`, `src/lib/restaurant/store.ts` |

An invoice, payment or return carries an id made on the phone, and a booking a reference, so sending one again returns the saved one. A booking can be invoiced once only.

## What 3.7.0 changed on the server

| Change | Where |
|---|---|
| New app endpoint for distributors: catalogue, purchase preview and save, barcode linking, duty start, stop and readings | `src/app/api/app/dist/route.server.ts`, `src/server/appDist.ts` |
| Purchase preview, duty readings and stationary alerts | `src/lib/dist/store.ts`, `src/lib/dist/stationary.ts` |
| Alert radius and minutes in Distributor Settings (defaults 50 m, 5 minutes) | `src/app/dist/settings/page.tsx`, `src/lib/dist/engine.ts` |
| "Standing still while on duty" list on the Live Salesman Map | `src/app/dist/live-map/page.tsx` |
| Migration v120: table `dist_stay_state` (server only, not copied to desktop replicas) | `src-tauri/src/lib.rs`, `scripts/migrate-turso.cjs`, `src/server/replicaTables.ts` |

A purchase carries an id made on the phone, so sending it again returns the saved purchase instead of making a second one. A repeated location reading is ignored.

## Release order

The new app's distributor screens call the server's new actions, so the server goes first.

1. If the release has a migration: back up (`node scripts/backup-turso-snapshot.cjs`), then `node scripts/migrate-turso.cjs --check` and `--from=<version>`.
2. Commit and push only the release's own files with their tests, `mobile/` and `docs/android/` (a push to `main` deploys). The working tree also holds other unpublished work.
3. Add the new APK under `public/downloads/android/`, update `src/config/androidRelease.ts`, and push.
4. Sign in as a distributor on one phone and try the new screens against the live server.

## Building the APK

```
cd mobile
C:\flutter\bin\flutter build apk --release --target-platform android-arm,android-arm64
```

Output: `mobile/build/app/outputs/flutter-apk/app-release.apk`. The signing key is read from `D:\Pharmacy\mavin-android\signing` (or `MAVIN_SIGNING_DIR`) and is not in the repository. It is the same key as the published app, so each version installs over the one before. Without `--target-platform` the file grows from 45 MB to 70 MB with code for x86 emulators. 3.7.0 grew from 35 MB mainly because of the barcode reader; 3.8.0 adds PDF and printing.

## Not built

- **Push notifications.** A stationary alert is stored and shown in "Duty & team" and on the Live Salesman Map, but the owner's phone is not notified. Needs a Firebase project (`google-services.json` and a server credential kept in Vercel settings), device registration, and a send step when an alert is recorded.
- **Google Play background-location declaration**, if the app is published on Play.

## Needs a real phone

- Reading barcodes with the camera (the emulator has none; the typed-barcode path was used).
- Battery savers (Xiaomi, Oppo, Vivo, Samsung) with the screen locked for a long duty.
- Location drift indoors and while standing still.
- Swiping the app away stops location sharing; the owner then sees "No fresh update".
