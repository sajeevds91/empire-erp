import type { Metadata, Viewport } from "next";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/public-sans";
import "./globals.css";

export const metadata: Metadata = { title: { default: "Empire Kenya ERP", template: "%s | Empire Kenya ERP" }, robots: { index: false, follow: false } };
export const viewport: Viewport = { themeColor: "#3b2318" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-KE">
      <body>{children}</body>
    </html>
  );
}
