/** Everything that names or limits the product, in one place. Override by environment. */

const env = (key: string, fallback: string) => process.env[key] || fallback;
const num = (key: string, fallback: number) => Number(process.env[key]) || fallback;

export const brand = {
  name: env("PRINTLY_BRAND_NAME", "PrintLey by Mavin"),
  shortName: env("PRINTLY_BRAND_SHORT", "PrintLey"),
  supportEmail: env("PRINTLY_SUPPORT_EMAIL", ""),
  supportPhone: env("PRINTLY_SUPPORT_PHONE", ""),
};

export const limits = {
  maxFileBytes: num("PRINTLY_MAX_FILE_MB", 50) * 1024 * 1024,
  /** A PDF may be bigger than other files: it goes straight to disk and is never held in memory. */
  maxBigPdfBytes: num("PRINTLY_MAX_PDF_MB", 120) * 1024 * 1024,
  maxFiles: num("PRINTLY_MAX_FILES", 10),
  maxPages: num("PRINTLY_MAX_PAGES", 200),
  maxCopies: num("PRINTLY_MAX_COPIES", 50),
  /** An upload or unpaid order that is abandoned. */
  unpaidMinutes: num("PRINTLY_UNPAID_MINUTES", 30),
  /** A paid job nobody could print: after this it is expired and refunded. */
  paidHours: num("PRINTLY_PAID_HOURS", 24),
  recoverMinutes: num("PRINTLY_RECOVER_MINUTES", 60),
  agentHeartbeatSeconds: num("PRINTLY_HEARTBEAT_SECONDS", 20),
  /** An agent silent for this long counts as offline. */
  agentOfflineSeconds: num("PRINTLY_AGENT_OFFLINE_SECONDS", 70),
  leaseSeconds: num("PRINTLY_LEASE_SECONDS", 180),
  maxAttempts: num("PRINTLY_MAX_ATTEMPTS", 3),
};

export const isProduction = () => process.env.NODE_ENV === "production";

/** A stand-in payment provider for development. Never available in production. */
export const demoPaymentsOn = () => !isProduction() && process.env.PRINTLY_DEMO_PAYMENTS === "1";
