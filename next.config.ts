import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["@react-pdf/renderer", "imapflow", "mailparser", "nodemailer", "postgres", "unpdf"],
  async rewrites() {
    return { beforeFiles: [
      { source: "/c/:companyId([1-9][0-9]*)/:path*", destination: "/:path*" },
    ] };
  },
  experimental: { serverActions: { bodySizeLimit: "15mb" } },
};

export default config;
