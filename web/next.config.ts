import type { NextConfig } from "next";

// Pin the workspace root to web/ so a lockfile at the repo root doesn't get
// picked up as the root (which nests the standalone output under web/).
const root = __dirname;

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: root,
  turbopack: { root },
};

export default nextConfig;
