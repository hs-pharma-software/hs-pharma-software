import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "@fontsource/noto-nastaliq-urdu/400.css";
import "@fontsource/noto-nastaliq-urdu/700.css";
import "./globals.css";
import "./haseena.css";
import { RoleShell } from "@/components/layout/RoleShell";
import { TabGlider } from "@/components/layout/TabGlider";
import { SyncProvider } from "@/components/sync/SyncProvider";
import { AuthGate } from "@/components/auth/AuthGate";
import { ThemeProvider } from "@/components/layout/ThemeProvider";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "MAVIN.pk",
  description: "Offline-first pharmacy management",
};

/** Phones: full width, zoom stays allowed, content may run under the notch and
 * home bar (fixed bars add the safe-area insets), browser bar in the brand colour. */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0b2a6b",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <ThemeProvider>
          <AuthGate>
            <SyncProvider>
              <RoleShell>{children}</RoleShell>
              <TabGlider />
            </SyncProvider>
          </AuthGate>
        </ThemeProvider>
      </body>
    </html>
  );
}
