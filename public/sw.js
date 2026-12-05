// 강의 캘린더 PWA 서비스 워커 (WebAPK 설치 자격 충족 + 항상 최신 버전 네트워크 패스스루)
// 주의: NextAuth 인증 세션, API 요청 및 최신 배포 번들이 구버전 캐시에 갇히지 않도록 캐싱을 최소화하고 네트워크를 우선합니다.

self.addEventListener("install", () => {
  // 새 서비스 워커가 대기하지 않고 즉시 활성화되도록 처리
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  // 기존에 남아있을 수 있는 구버전 캐시를 모두 정리하고 열린 클라이언트를 즉시 제어
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(cacheNames.map((cacheName) => caches.delete(cacheName)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // 크롬 DevTools의 특수 캐시 요청 예외 방어
  if (request.cache === "only-if-cached" && request.mode !== "same-origin") {
    return;
  }

  // GET 이외 요청(POST/PATCH/DELETE 등)은 브라우저 기본 처리 유지
  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);

  // 외부 출처(Google OAuth, Tmap, Gemini 등), API, Next.js 내부 청크는 간섭 없이 브라우저 기본 처리
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/_next/")
  ) {
    return;
  }

  // 페이지 네비게이션 요청은 항상 네트워크에서 최신 버전을 가져오고, 완전 오프라인 시에만 안내 페이지 반환
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(
            `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>강의 캘린더 - 오프라인</title>
<script>try { if (localStorage.getItem("user_role") === "socialWorker") document.title = "복지캘린더 - 오프라인"; } catch {}</script>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #f8fafc; color: #1e293b; text-align: center; padding: 24px; }
    .card { max-width: 340px; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 24px; box-shadow: 0 10px 25px rgba(15, 23, 42, 0.08); }
    h1 { font-size: 18px; margin: 0 0 8px; }
    p { font-size: 13px; color: #64748b; line-height: 1.6; margin: 0 0 16px; }
    button { background: #2563eb; color: #fff; border: 0; border-radius: 10px; padding: 10px 18px; font-size: 14px; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>인터넷 연결을 확인해 주세요</h1>
    <p>현재 오프라인 상태입니다. 네트워크 연결 후 다시 시도하면 최신 강의 일정이 동기화됩니다.</p>
    <button onclick="location.reload()">다시 시도</button>
  </div>
</body>
</html>`,
            {
              status: 503,
              headers: { "Content-Type": "text/html; charset=utf-8" },
            }
          )
      )
    );
  }
});
