/** The MAVIN Business Android app offered for download on www.mavin.pk.
 * Every value here was checked against the signed APK itself (size, SHA-256,
 * package, version, signing certificate). For a new version: add a new file
 * under public/downloads/android/ (never replace an old one: the URL is
 * versioned and cached as immutable) and update these values. */
export const ANDROID_RELEASE = {
  appName: "MAVIN Business",
  packageId: "pk.mavin.business",
  versionName: "3.8.0",
  versionCode: 18,
  /** Release date shown on the website (the day this build was published). */
  releaseDate: "2026-12-08",
  sizeBytes: 49_596_757,
  sha256: "3CEB3EC18BE810FD0F74D7CC7CECA403B865E23CE22EAA487EB0540C192B0EC8",
  /** SHA-256 of the release signing certificate (the same key signs every update). */
  signingCertSha256: "C5:69:1E:42:58:81:42:10:37:E9:5C:DA:67:FF:CC:C3:5D:4F:A4:90:DD:03:F3:A2:D9:7F:93:40:B0:FB:7D:46",
  minAndroid: "Android 7.0 or newer",
  path: "/downloads/android/Mavin-Business-v3.8.0.apk",
  notes: [
    "Distributors: make sales invoices on the phone, then share or print them, receive payments and take returns.",
    "Distributors: bookings on the phone, from new booking to approval and invoice.",
    "Supply staff: collect, deliver, record what came back and the payment.",
    "New invoices and bookings can be saved without internet and are sent when the connection returns.",
    "Install it over the old app.",
  ],
} as const;

/** "3.7 MB" (binary megabytes, as Android shows file sizes). */
export const androidSizeLabel = () => `${(ANDROID_RELEASE.sizeBytes / 1024 / 1024).toFixed(1)} MB`;

/** "8 November 2026". */
export const androidReleaseDateLabel = () =>
  new Date(`${ANDROID_RELEASE.releaseDate}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
