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
  webpack: (config, { isServer }) => {
    // 윈도우 환경 파일 잠금 충돌(PackFileCacheStrategy 0.pack.gz ENOENT) 원천 방지
    config.cache = false;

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
