import fs from "fs";
import path from "path";

/**
 * Next.js 14 App Router 서버 청크 동기화 플러그인
 * - webpack-runtime.js가 require("./[id].js")로 루트에서 청크를 찾을 때
 *   실제 파일이 chunks/[id].js에 있어 발생하는 MODULE_NOT_FOUND (./276.js 등) 에러를 원천 차단
 */
class SyncServerChunksPlugin {
  apply(compiler) {
    compiler.hooks.afterEmit.tap("SyncServerChunksPlugin", (compilation) => {
      try {
        const serverDir = compilation.outputOptions.path; // .next/server
        if (!serverDir || !serverDir.includes(".next")) return;
        const chunksDir = path.join(serverDir, "chunks");
        if (fs.existsSync(chunksDir)) {
          const files = fs.readdirSync(chunksDir);
          for (const file of files) {
            if (file.endsWith(".js")) {
              const src = path.join(chunksDir, file);
              const dest = path.join(serverDir, file);
              if (!fs.existsSync(dest)) {
                try {
                  fs.copyFileSync(src, dest);
                } catch {}
              }
            }
          }
        }
      } catch {}
    });
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  eslint: {
    ignoreDuringBuilds: true,
  },
  async headers() {
    return [
      {
        // 서비스 워커는 항상 최신 버전을 즉시 반영하도록 캐시 검증 강제
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=0, must-revalidate",
          },
          {
            key: "Service-Worker-Allowed",
            value: "/",
          },
        ],
      },
      {
        // PWA 매니페스트 최신 상태 유지
        source: "/manifest.json",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=0, must-revalidate",
          },
        ],
      },
    ];
  },
  webpack: (config, { isServer, dev }) => {
    // 개발 모드(dev): 윈도우 환경 파일 잠금(PackFileCacheStrategy ENOENT) 및 청크/CSS 404 방지를 위해 메모리 캐시 사용
    // 프로덕션 빌드: 배포 시 이전 캐시 충돌 방지를 위해 캐시 비활성화
    if (dev) {
      config.cache = { type: "memory" };
    } else {
      config.cache = false;
    }

    if (isServer) {
      config.plugins.push(new SyncServerChunksPlugin());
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
