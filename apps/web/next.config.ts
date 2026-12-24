import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  // The lock file and node_modules are at the repo root (npm workspaces).
  turbopack: { root: path.join(import.meta.dirname, "../..") },
  poweredByHeader: false,
  headers: async () => [{
    source: "/:path*",
    headers: [
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "same-origin" },
    ],
  }],
};
export default config;
