/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  eslint: {
    ignoreDuringBuilds: true,
  },
  webpack: (config, { isServer }) => {
    // Vercel 재배포 시 이전 .next 캐시 충돌(PageNotFoundError: /_not-found) 원천 방지
    config.cache = false;
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        net: false,
        tls: false,
        fs: false,
        child_process: false,
        http2: false,
        dns: false,
      };
    }
    return config;
  },
};

export default nextConfig;
