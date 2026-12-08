# MAVIN Business 3.7.0: backend changes and release steps

Published 2026-12-08: migration v120 applied, server deployed, and the APK offered on www.mavin.pk/download.

## What changed on the server

| Change | Where |
|---|---|
| New app endpoint for distributors: catalogue, purchase preview and save, barcode linking, duty start, stop and readings | `src/app/api/app/dist/route.server.ts`, `src/server/appDist.ts` |
| Purchase preview, duty readings and stationary alerts | `src/lib/dist/store.ts`, `src/lib/dist/stationary.ts` |
| Alert radius and minutes in Distributor Settings (defaults 50 m, 5 minutes) | `src/app/dist/settings/page.tsx`, `src/lib/dist/engine.ts` |
| "Standing still while on duty" list on the Live Salesman Map | `src/app/dist/live-map/page.tsx` |
| Migration v120: table `dist_stay_state` (server only, not copied to desktop replicas) | `src-tauri/src/lib.rs`, `scripts/migrate-turso.cjs`, `src/server/replicaTables.ts` |

A purchase carries an id made on the phone, so sending it again returns the saved purchase instead of making a second one. A repeated location reading is ignored.

## Release order (used for 3.7.0, and the one to repeat)

The new app's distributor purchase and duty screens call the new endpoint, so the server goes first.

1. Back up: `node scripts/backup-turso-snapshot.cjs`
2. Check, then apply the migration: `node scripts/migrate-turso.cjs --check`, then `node scripts/migrate-turso.cjs --from=120`
3. Commit and push only the files in the table above, with their tests, `src/lib/schemaVersion.ts`, `mobile/` and `docs/android/` (a push to `main` deploys). The working tree also holds other unpublished work, including `package.json` and `next.config.ts` changes that are not part of this.
4. Sign in as a distributor on one phone and try a purchase and a duty session against the live server.
5. Share the APK.

## Building the APK

```
cd mobile
C:\flutter\bin\flutter build apk --release --target-platform android-arm,android-arm64
```

Output: `mobile/build/app/outputs/flutter-apk/app-release.apk`. The signing key is read from `D:\Pharmacy\mavin-android\signing` (or `MAVIN_SIGNING_DIR`) and is not in the repository. It is the same key as the published app, so 3.7.0 installs over 3.6.0. Without `--target-platform` the file grows from 45 MB to 70 MB with code for x86 emulators. 3.7.0 is larger than 3.6.0 (35 MB) mainly because of the barcode reader.

## Not built

- **Push notifications.** A stationary alert is stored and shown in "Duty & team" and on the Live Salesman Map, but the owner's phone is not notified. Needs a Firebase project (`google-services.json` and a server credential kept in Vercel settings), device registration, and a send step when an alert is recorded.
- **Google Play background-location declaration**, if the app is published on Play.

## Needs a real phone

- Reading barcodes with the camera (the emulator has none; the typed-barcode path was used).
- Battery savers (Xiaomi, Oppo, Vivo, Samsung) with the screen locked for a long duty.
- Location drift indoors and while standing still.
- Swiping the app away stops location sharing; the owner then sees "No fresh update".
