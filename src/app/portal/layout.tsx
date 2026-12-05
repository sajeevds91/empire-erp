import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Empire Kenya", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#3b2318", width: "device-width", initialScale: 1 };

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return children;
}
