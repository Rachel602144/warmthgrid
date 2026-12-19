import type { NextConfig } from 'next';

// Static export: the whole UI is plain HTML/JS/CSS served by AWS Amplify Hosting.
// All data comes from the API at runtime, so no server is needed.
const nextConfig: NextConfig = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
};

export default nextConfig;
