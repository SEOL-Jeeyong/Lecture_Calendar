import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Providers } from "./providers";

// PWA 및 SEO 메타데이터 설정
export const metadata: Metadata = {
  title: "강의 캘린더 - 강사용 일정 및 수납 관리",
  description: "구글 캘린더 연동 강사 전용 일정 상세 추출 및 수납 관리 PWA",
  manifest: "/manifest.json",
  applicationName: "강의캘린더",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "강의캘린더",
  },
  icons: {
    icon: "/icons/icon-192.png",
    shortcut: "/icons/icon-192.png",
    apple: "/icons/icon-192.png",
  },
};

// 반응형 모바일 뷰포트 설정
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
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
        <meta name="apple-mobile-web-app-title" content="강의캘린더" />
        <link rel="apple-touch-icon" href="/icons/icon-192.png" />
      </head>
      <body className="antialiased selection:bg-blue-100 selection:text-blue-900">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
