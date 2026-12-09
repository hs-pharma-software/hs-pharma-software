/** The MAVIN Business Android app offered for download on www.mavin.pk.
 * Every value here was checked against the signed APK itself (size, SHA-256,
 * package, version, signing certificate). For a new version: add a new file
 * under public/downloads/android/ (never replace an old one: the URL is
 * versioned and cached as immutable) and update these values. */
export const ANDROID_RELEASE = {
  appName: "MAVIN Business",
  packageId: "pk.mavin.business",
  versionName: "3.9.0",
  versionCode: 19,
  /** Release date shown on the website (the day this build was published). */
  releaseDate: "2026-12-09",
  sizeBytes: 50_876_737,
  sha256: "6B7ABFBC92ABDEF1676E692BFC5DE9A5670FB9126830F30BCD462A89CECE290A",
  /** SHA-256 of the release signing certificate (the same key signs every update). */
  signingCertSha256: "C5:69:1E:42:58:81:42:10:37:E9:5C:DA:67:FF:CC:C3:5D:4F:A4:90:DD:03:F3:A2:D9:7F:93:40:B0:FB:7D:46",
  minAndroid: "Android 7.0 or newer",
  path: "/downloads/android/Mavin-Business-v3.9.0.apk",
  notes: [
    "Restaurants and distributors: every page now opens inside the app, not in a web view.",
    "Hospitals, clinics, labs and radiology centres: patients, visits, episodes, admissions, surgery, reports and more are drawn natively.",
    "Restaurant: tables, orders, kitchen, payments and receipts on the phone.",
    "Pages drawn by the server need internet; a saved record is never made twice if the connection drops.",
    "Install it over the old app.",
  ],
} as const;

/** "3.7 MB" (binary megabytes, as Android shows file sizes). */
export const androidSizeLabel = () => `${(ANDROID_RELEASE.sizeBytes / 1024 / 1024).toFixed(1)} MB`;

/** "8 November 2026". */
export const androidReleaseDateLabel = () =>
  new Date(`${ANDROID_RELEASE.releaseDate}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
