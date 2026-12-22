import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const privateIpv4 = address => {
  const octets = address.split(".").map(Number);
  return octets.length === 4 && (octets[0] === 10 || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) || (octets[0] === 192 && octets[1] === 168));
};
const localDevOrigins = Object.values(os.networkInterfaces()).flatMap(entries => entries || [])
  .filter(entry => entry.family === "IPv4" && !entry.internal && privateIpv4(entry.address))
  .map(entry => entry.address);
const extraDevOrigins = (process.env.NEXT_ALLOWED_DEV_ORIGINS || "").split(",").map(value => value.trim()).filter(Boolean);

/** @type {import('next').NextConfig} */
const nextConfig = (phase) => ({
  reactStrictMode: true,
  devIndicators: false,
  allowedDevOrigins: [...new Set([...localDevOrigins, ...extraDevOrigins])],
  // Development and production builds must not overwrite each other's manifests.
  distDir: phase === PHASE_DEVELOPMENT_SERVER ? (process.env.KRISHINEST_DEV_DIST_DIR || ".next-dev") : ".next",
  outputFileTracingRoot: __dirname,
  experimental: {
    optimizePackageImports: ["lucide-react", "recharts", "framer-motion", "@tanstack/react-query"],
  },
  images: {
    unoptimized: true,
  },
});

export default nextConfig;
