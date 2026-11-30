import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["postgres", "@react-pdf/renderer", "nodemailer", "imapflow", "mailparser", "all-the-cities"],
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
};
export default config;
