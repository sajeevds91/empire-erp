import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite ships WASM and data files that must be loaded from node_modules at runtime.
  serverExternalPackages: ["@electric-sql/pglite", "exceljs"],
  // Migrations are read from disk at start-up, so ship them with every server function.
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*"] },
  // Delivery photos are uploaded through server actions: up to 8 MB a photo.
  experimental: { serverActions: { bodySizeLimit: "9mb" } },
};

export default nextConfig;
