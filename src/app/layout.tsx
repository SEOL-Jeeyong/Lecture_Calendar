import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Providers } from "./providers";

// PWA 및 SEO 메타데이터 설정
export const metadata: Metadata = {
  title: "강의 캘린더 - 강의일정/수납체크",
  description: "강의 캘린더 - 강의일정/수납체크",
  manifest: "/manifest.json?v=5",
  applicationName: "강의 캘린더",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "강의 캘린더",
  },
  icons: {
    icon: "/icons/icon-192.png?v=5",
    shortcut: "/icons/icon-192.png?v=5",
    apple: "/icons/icon-192.png?v=5",
  },
};

// 반응형 모바일 뷰포트 설정
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  maximumScale: 1,
  userScalable: false,
  themeColor: "#2563eb",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ko">
      <head>
        {/* 모바일 웹앱 전체화면 및 iOS 호환 메타 태그 */}
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="강의 캘린더" />
        <link rel="apple-touch-icon" href="/icons/icon-192.png?v=5" />

        {/* 스마트폰 PWA / 모바일 브라우저 배포 즉시 최신 버전 반영 (캐시 방지) */}
        <meta httpEquiv="Cache-Control" content="no-cache, no-store, must-revalidate" />
        <meta httpEquiv="Pragma" content="no-cache" />
        <meta httpEquiv="Expires" content="0" />

        {/* React 하이드레이션 전 발생하는 PWA 설치 이벤트(beforeinstallprompt) 조기 캡처 및 서비스 워커 등록 */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){if(typeof window==='undefined')return;window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__deferredPwaPrompt=e;window.dispatchEvent(new Event('pwa-prompt-available'));});window.addEventListener('appinstalled',function(){window.__pwaAppInstalled=true;window.__deferredPwaPrompt=null;window.dispatchEvent(new Event('pwa-app-installed'));});if('serviceWorker' in navigator){navigator.serviceWorker.register('/sw.js',{scope:'/'}).catch(function(){});}})();`,
          }}
        />
      </head>
      <body className="antialiased selection:bg-blue-100 selection:text-blue-900">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
