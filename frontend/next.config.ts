import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  allowedDevOrigins: [
    "http://local.ling.fox",
  ],
  async rewrites() {


    const target = process.env.NEXT_INTERNAL_API_PROXY_TARGET || 'http://127.0.0.1:5000';
    const normalizedTarget = target.replace(/\/$/, '');

    return [
      {
        source: '/api/:path*',
        destination: `${normalizedTarget}/:path*`,
      },
    ];
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'ark-content-generation-v2-cn-beijing.tos-cn-beijing.volces.com',
        port: '',
        pathname: '/**',
      },

      {
        protocol: 'http',
        hostname: 'ark-content-generation-v2-cn-beijing.tos-cn-beijing.volces.com',
        port: '',
        pathname: '/**',
      },

      {
        protocol: 'http',
        hostname: '45.152.240.89',
        port: '53716',
        pathname: '/**',
      },

      {
        protocol: 'http',
        hostname: '127.0.0.1',
        port: '5000',
        pathname: '/**',
      },
      {
        protocol: 'http',
        hostname: 'localhost',
        port: '5000',
        pathname: '/**',
      },
    ],
  },
};

export default nextConfig;
