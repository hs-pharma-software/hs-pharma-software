import type { NextConfig } from "next";

const config: NextConfig = {
  // Loaded by Node at run time, not bundled.
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  outputFileTracingRoot: process.cwd(),
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
      ],
    }];
  },
};

export default config;
