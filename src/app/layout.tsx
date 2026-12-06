import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import { Providers } from "./providers";
import { roleBranding, UserRole } from "@/lib/roleBranding";

// 쿠키(user_role) 기반 동적 PWA 및 SEO 메타데이터 설정
export async function generateMetadata(): Promise<Metadata> {
  const cookieStore = cookies();
  const role: UserRole =
    cookieStore.get("user_role")?.value === "socialWorker" ? "socialWorker" : "lecturer";
  const branding = roleBranding(role);

  return {
    title: branding.title,
    description: branding.title,
    manifest: branding.manifest,
    applicationName: branding.name,
    appleWebApp: {
      capable: true,
      statusBarStyle: "default",
      title: branding.name,
    },
    icons: {
      icon: branding.icon,
      shortcut: branding.icon,
      apple: branding.icon,
    },
  };
}

// 반응형 모바일 뷰포트 설정
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // 설치형 앱에서도 상태 표시줄·노치 영역을 브라우저가 제외하도록 한다.
  // cover는 일부 Android PWA에서 상단 inset이 0으로 보고되면 헤더가 가려질 수 있다.
  viewportFit: "contain",
  maximumScale: 1,
  userScalable: false,
  themeColor: "#2563eb",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const cookieStore = cookies();
  const initialRole: UserRole =
    cookieStore.get("user_role")?.value === "socialWorker" ? "socialWorker" : "lecturer";
  const initialBranding = roleBranding(initialRole);

  return (
    <html lang="ko">
      <head>
        {/* 모바일 웹앱 전체화면 및 iOS 호환 메타 태그 */}
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content={initialBranding.name} />
        <link rel="apple-touch-icon" href={initialBranding.icon} />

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
