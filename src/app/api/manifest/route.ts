import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const roleParam = req.nextUrl.searchParams.get("role");
  const roleCookie = req.cookies.get("user_role")?.value;
  const isSocialWorker =
    roleParam === "socialWorker" ||
    (!roleParam && roleCookie === "socialWorker");

  const manifest = isSocialWorker
    ? {
        name: "복지 캘린더",
        short_name: "복지 캘린더",
        description: "복지 캘린더 - 복지일정",
        start_url: "/",
        id: "/",
        scope: "/",
        display: "standalone",
        background_color: "#f8fafc",
        theme_color: "#15803d",
        orientation: "any",
        icons: [
          {
            src: "/icons/welfare-icon-192.png?v=6",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/icons/welfare-icon-512.png?v=6",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/icons/welfare-icon-192.png?v=6",
            sizes: "192x192",
            type: "image/png",
            purpose: "maskable",
          },
          {
            src: "/icons/welfare-icon-512.png?v=6",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
        categories: ["productivity", "utilities", "business"],
      }
    : {
        name: "강의 캘린더",
        short_name: "강의 캘린더",
        description: "강의 캘린더 - 강의일정/수납체크",
        start_url: "/",
        id: "/",
        scope: "/",
        display: "standalone",
        background_color: "#f8fafc",
        theme_color: "#2563eb",
        orientation: "any",
        icons: [
          {
            src: "/icons/icon-192.png?v=6",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/icons/icon-512.png?v=6",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/icons/icon-192.png?v=6",
            sizes: "192x192",
            type: "image/png",
            purpose: "maskable",
          },
          {
            src: "/icons/icon-512.png?v=6",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
        categories: ["productivity", "utilities", "business"],
      };

  return new NextResponse(JSON.stringify(manifest, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/manifest+json; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
      Pragma: "no-cache",
      Expires: "0",
      Vary: "Cookie",
    },
  });
}
