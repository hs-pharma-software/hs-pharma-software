import type { Metadata, Viewport } from "next";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/noto-nastaliq-urdu";
import "./globals.css";
import { brand } from "../server/config.ts";

export const metadata: Metadata = {
  title: { default: `${brand.name}: Scan, Pay, Print`, template: `%s · ${brand.shortName}` },
  description: "Scan the QR on the counter, upload your file, pay and collect your pages. No app, no sending files to the shopkeeper.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#4b0487" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
