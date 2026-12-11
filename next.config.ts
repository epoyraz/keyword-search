import type { NextConfig } from "next";
import path from "node:path";

const root = path.resolve(__dirname);

const nextConfig: NextConfig = {
  // Standalone output so the Cloud Run image ships a self-contained server.js.
  output: "standalone",
  // Other lockfiles exist in parent dirs; pin the root so dev's workspace
  // inference and standalone file-tracing both resolve to this project.
  outputFileTracingRoot: root,
  turbopack: { root },
  async rewrites() {
    // Pages API routes may send Content-Encoding; App Router handlers may not.
    return { beforeFiles: [{ source: "/dl/:path*", destination: "/api/dl/:path*" }] };
  },
  async headers() {
    return [
      {
        // Tiny version pointer — must always be fresh. The big jobs.json is
        // served (cached + negotiated) by pages/api/dl/[file].ts.
        source: "/search-meta.json",
        headers: [{ key: "Cache-Control", value: "no-cache" }],
      },
    ];
  },
};

export default nextConfig;
