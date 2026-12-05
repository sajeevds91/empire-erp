import type { MetadataRoute } from "next";

/** The customer portal as a phone app: opens on the overview, without the browser's bars. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Empire Kenya",
    short_name: "Empire Kenya",
    description: "Your orders, containers, tea photos and invoices from Empire Kenya.",
    start_url: "/portal",
    scope: "/portal",
    display: "standalone",
    background_color: "#f6f3ee",
    theme_color: "#3b2318",
    icons: [
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
