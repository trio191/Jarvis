import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pg", "bcryptjs"],
  experimental: {
    serverActions: {
      // Allows PDF / text uploads for the knowledge base.
      bodySizeLimit: "8mb",
    },
  },
};

export default nextConfig;
