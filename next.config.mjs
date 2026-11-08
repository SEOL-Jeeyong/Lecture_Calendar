/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  eslint: {
    ignoreDuringBuilds: true,
  },
  webpack: (config, { isServer, dev }) => {
    // 1) 서버 번들: 청크 분할(splitChunks)로 인한 동적 청크 누락(MODULE_NOT_FOUND ./276.js 등) 원천 방지
    if (isServer) {
      config.optimization = {
        ...config.optimization,
        splitChunks: false,
      };
    }

    // 2) 개발 모드(dev): 윈도우 환경 파일 잠금(PackFileCacheStrategy ENOENT) 및 청크/CSS 404 방지를 위해 메모리 캐시 사용
    // 프로덕션 빌드: Vercel 등 배포 시 이전 캐시 충돌 방지를 위해 비활성화
    if (dev) {
      config.cache = { type: 'memory' };
    } else {
      config.cache = false;
    }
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
