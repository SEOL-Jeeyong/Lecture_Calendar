"use client";

/**
 * 스마트폰(인앱 브라우저 포함) 및 PC PWA 앱 설치 지원 유틸리티
 * - 카카오톡/네이버/라인/인스타그램/페이스북 등 인앱 브라우저 감지 및 외부 브라우저(Chrome/Safari) 자동 전환
 * - React 하이드레이션 전/후 발생하는 beforeinstallprompt 이벤트 전역 캡처 및 실행
 * - 서비스 워커(/sw.js) 등록 보장
 */

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export type InAppBrowserId =
  | "kakaotalk"
  | "naver"
  | "line"
  | "instagram"
  | "facebook"
  | "daangn"
  | "everytime"
  | "threads"
  | "tiktok"
  | "webview"
  | null;

export interface InstallEnvironment {
  isStandalone: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  isMobile: boolean;
  isInAppBrowser: boolean;
  inAppBrowserId: InAppBrowserId;
  inAppBrowserName: string | null;
  isKakaoTalk: boolean;
  isSamsungBrowser: boolean;
  isChrome: boolean;
  isSafari: boolean;
  canAutoOpenExternal: boolean;
}

declare global {
  interface Window {
    __deferredPwaPrompt?: BeforeInstallPromptEvent | null;
    __pwaAppInstalled?: boolean;
  }
}

export const AUTO_INSTALL_QUERY_KEY = "install_app";

const stateListeners = new Set<() => void>();
let isListenersInitialized = false;
let isServiceWorkerRegistered = false;

function notifyPwaListeners(): void {
  stateListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // 개별 리스너 오류는 무시
    }
  });
}

/**
 * PWA 서비스 워커(/sw.js) 등록
 */
export function registerPwaServiceWorker(): void {
  if (typeof window === "undefined" || isServiceWorkerRegistered) return;
  if (!("serviceWorker" in navigator)) return;

  isServiceWorkerRegistered = true;
  navigator.serviceWorker
    .register("/sw.js", { scope: "/" })
    .catch((err) => {
      // 인앱 웹뷰 등 일부 제한된 환경에서는 서비스 워커 등록이 차단될 수 있음
      console.warn("[PWA] Service Worker 등록 생략:", err);
    });
}

/**
 * 전역 PWA 설치 이벤트(beforeinstallprompt / appinstalled) 리스너 초기화
 */
export function ensurePwaInstallListeners(): void {
  if (typeof window === "undefined") return;

  registerPwaServiceWorker();

  if (isListenersInitialized) return;
  isListenersInitialized = true;

  const handleBeforeInstallPrompt = (e: Event) => {
    e.preventDefault();
    window.__deferredPwaPrompt = e as BeforeInstallPromptEvent;
    notifyPwaListeners();
  };

  const handleAppInstalled = () => {
    window.__pwaAppInstalled = true;
    window.__deferredPwaPrompt = null;
    notifyPwaListeners();
  };

  const handleCustomPromptAvailable = () => {
    notifyPwaListeners();
  };

  window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
  window.addEventListener("appinstalled", handleAppInstalled);
  window.addEventListener("pwa-prompt-available", handleCustomPromptAvailable);
  window.addEventListener("pwa-app-installed", handleAppInstalled);
}

/**
 * 전역 PWA 설치 상태 변경 구독
 */
export function subscribePwaInstallState(listener: () => void): () => void {
  ensurePwaInstallListeners();
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

/**
 * 현재 확보된 브라우저 네이티브 설치 프롬프트 반환
 */
export function getDeferredInstallPrompt(): BeforeInstallPromptEvent | null {
  if (typeof window === "undefined") return null;
  return window.__deferredPwaPrompt ?? null;
}

/**
 * 현재 세션에서 앱 설치가 완료되었는지 여부 반환
 */
export function isPwaAppInstalled(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(window.__pwaAppInstalled);
}

/**
 * 브라우저 네이티브 원클릭 설치 팝업 즉시 실행
 * (반드시 사용자의 클릭/터치 이벤트 핸들러 내부에서 호출해야 함)
 */
export async function triggerNativePwaInstall(): Promise<
  "accepted" | "dismissed" | "unavailable"
> {
  if (typeof window === "undefined") return "unavailable";
  const promptEvent = window.__deferredPwaPrompt;
  if (!promptEvent) return "unavailable";

  try {
    await promptEvent.prompt();
    const choiceResult = await promptEvent.userChoice;
    window.__deferredPwaPrompt = null;

    if (choiceResult.outcome === "accepted") {
      window.__pwaAppInstalled = true;
      notifyPwaListeners();
      return "accepted";
    }

    notifyPwaListeners();
    return "dismissed";
  } catch (err) {
    console.warn("[PWA] 네이티브 설치 프롬프트 실행 오류:", err);
    window.__deferredPwaPrompt = null;
    notifyPwaListeners();
    return "unavailable";
  }
}

/**
 * 현재 접속 환경(Standalone / OS / 인앱 브라우저 종류 / 외부 브라우저 자동 전환 가능 여부) 정밀 판별
 */
export function detectInstallEnvironment(): InstallEnvironment {
  if (typeof window === "undefined") {
    return {
      isStandalone: false,
      isIOS: false,
      isAndroid: false,
      isMobile: false,
      isInAppBrowser: false,
      inAppBrowserId: null,
      inAppBrowserName: null,
      isKakaoTalk: false,
      isSamsungBrowser: false,
      isChrome: false,
      isSafari: false,
      canAutoOpenExternal: false,
    };
  }

  const ua = window.navigator.userAgent || "";
  const lowerUa = ua.toLowerCase();

  // 주의: 안드로이드의 다른 앱(카톡·문자·런처 등)에서 일반 브라우저(삼성 인터넷/Chrome)로
  // 링크를 열어도 document.referrer가 "android-app://..."로 설정되므로 standalone 판정에서 제외한다.
  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;

  const isIPadOSDesktopMode =
    window.navigator.platform === "MacIntel" &&
    typeof window.navigator.maxTouchPoints === "number" &&
    window.navigator.maxTouchPoints > 1;

  const isIOS = /iphone|ipad|ipod/.test(lowerUa) || isIPadOSDesktopMode;
  const isAndroid = /android/.test(lowerUa);
  const isMobile = isIOS || isAndroid || /mobile/.test(lowerUa);

  const isSamsungBrowser = /samsungbrowser/.test(lowerUa);
  const isChrome =
    /chrome|crios/.test(lowerUa) &&
    !/edg|edga|edgios|opr|opera|samsungbrowser/.test(lowerUa);
  const isSafari =
    /safari/.test(lowerUa) &&
    !/chrome|crios|fxios|edgios|edga|edg|opr|opera|samsungbrowser|kakaotalk|naver|line|instagram|fban|fbav/.test(
      lowerUa
    );

  // 주요 인앱 브라우저 식별 (카카오톡, 네이버, 라인, 인스타그램, 페이스북, 당근, 에브리타임, 스레드, 틱톡 및 일반 WebView)
  let inAppBrowserId: InAppBrowserId = null;
  let inAppBrowserName: string | null = null;

  if (/kakaotalk/i.test(ua)) {
    inAppBrowserId = "kakaotalk";
    inAppBrowserName = "카카오톡";
  } else if (/naver\(inapp|naver\//i.test(ua) || /\bnaver\b/i.test(ua)) {
    inAppBrowserId = "naver";
    inAppBrowserName = "네이버 앱";
  } else if (/\bline\//i.test(ua)) {
    inAppBrowserId = "line";
    inAppBrowserName = "라인";
  } else if (/instagram/i.test(ua)) {
    inAppBrowserId = "instagram";
    inAppBrowserName = "인스타그램";
  } else if (/fban|fbav|fb_iab|fbiab/i.test(ua)) {
    inAppBrowserId = "facebook";
    inAppBrowserName = "페이스북";
  } else if (/daangn|karrot/i.test(ua)) {
    inAppBrowserId = "daangn";
    inAppBrowserName = "당근";
  } else if (/everytimeapp/i.test(ua)) {
    inAppBrowserId = "everytime";
    inAppBrowserName = "에브리타임";
  } else if (/barcelona/i.test(ua)) {
    inAppBrowserId = "threads";
    inAppBrowserName = "스레드";
  } else if (/bytedancewebview|musical_ly|tiktok/i.test(ua)) {
    inAppBrowserId = "tiktok";
    inAppBrowserName = "틱톡";
  } else if (
    isAndroid &&
    (/\bwv\b/i.test(ua) ||
      (/version\/\d+\.\d+/i.test(ua) && !isSamsungBrowser && !/firefox/i.test(ua)))
  ) {
    inAppBrowserId = "webview";
    inAppBrowserName = "인앱 브라우저";
  } else if (
    isIOS &&
    !isStandalone &&
    /applewebkit/i.test(ua) &&
    !/safari/i.test(ua) &&
    !/crios|fxios|edgios/i.test(ua)
  ) {
    inAppBrowserId = "webview";
    inAppBrowserName = "인앱 브라우저";
  }

  const isInAppBrowser = inAppBrowserId !== null;
  const isKakaoTalk = inAppBrowserId === "kakaotalk";
  const canAutoOpenExternal = isKakaoTalk || (isAndroid && isInAppBrowser);

  return {
    isStandalone,
    isIOS,
    isAndroid,
    isMobile,
    isInAppBrowser,
    inAppBrowserId,
    inAppBrowserName,
    isKakaoTalk,
    isSamsungBrowser,
    isChrome,
    isSafari,
    canAutoOpenExternal,
  };
}

/**
 * 외부 브라우저로 넘길 대상 URL 생성
 * - 기존 쿼리 및 #sync_config 등 해시 데이터를 보존하면서 install_app=1 플래그 추가
 */
export function buildExternalInstallUrl(withInstallFlag: boolean = true): string {
  if (typeof window === "undefined") return "";
  try {
    const url = new URL(window.location.href);
    if (withInstallFlag) {
      url.searchParams.set(AUTO_INSTALL_QUERY_KEY, "1");
    } else {
      url.searchParams.delete(AUTO_INSTALL_QUERY_KEY);
    }
    return url.toString();
  } catch {
    return window.location.href;
  }
}

/**
 * 인앱 브라우저에서 외부 브라우저(Chrome / 삼성 인터넷 / Safari)로 현재 페이지를 자동 전환
 * @returns 자동 전환 시도를 수행했는지 여부
 */
export function openInExternalBrowser(options?: {
  preferChrome?: boolean;
  withInstallFlag?: boolean;
}): boolean {
  if (typeof window === "undefined") return false;

  const preferChrome = options?.preferChrome ?? false;
  const withInstallFlag = options?.withInstallFlag ?? true;
  const env = detectInstallEnvironment();
  const targetUrl = buildExternalInstallUrl(withInstallFlag);

  if (!targetUrl) return false;

  // 1. 카카오톡 인앱 브라우저 (Android & iOS 모두 공식 외부 브라우저 스킴 지원)
  if (env.isKakaoTalk && !preferChrome) {
    window.location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(
      targetUrl
    )}`;
    return true;
  }

  // 2. Android 환경: Chrome 앱으로 직접 실행하는 Intent 스킴 (미설치 시 fallback URL 이동)
  if (env.isAndroid) {
    try {
      const parsed = new URL(targetUrl);
      const scheme = parsed.protocol.replace(":", "") || "https";
      const urlWithoutProtocol = targetUrl.replace(/^https?:\/\//i, "");
      const intentUrl = `intent://${urlWithoutProtocol}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(
        targetUrl
      )};end`;
      window.location.href = intentUrl;
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * URL 쿼리에 install_app=1 플래그가 있는지 확인하고, 주소창에서 깔끔하게 제거
 * - 인앱 브라우저에서 외부 브라우저(Chrome/Safari)로 전환되었을 때 자동으로 설치 팝업을 띄우기 위해 사용
 */
export function consumeAutoInstallQueryFlag(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get(AUTO_INSTALL_QUERY_KEY) !== "1") {
      return false;
    }
    url.searchParams.delete(AUTO_INSTALL_QUERY_KEY);
    const cleaned = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(window.history.state, "", cleaned);
    return true;
  } catch {
    return false;
  }
}
