/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // Playwright launches a real browser from the PDF route; it must stay a
    // runtime require, not be bundled by the Next server compiler.
    serverComponentsExternalPackages: ["playwright"],
  },
};

export default nextConfig;
