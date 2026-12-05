"use client";
import { useUserRole } from "@/components/UserRoleProvider";

import React, { useState, useRef, useEffect } from "react";
import { useSession, signIn, signOut } from "next-auth/react";
import { RefreshCw, LogIn, LogOut, Navigation, Loader2, Smartphone } from "lucide-react";
import { InstallPromptModal } from "./InstallPromptModal";
import { TrialStatusInfo } from "./SettingsModal";
import { pushModalHistoryStep } from "@/lib/useModalEscape";
import {
  consumeAutoInstallQueryFlag,
  detectInstallEnvironment,
  ensurePwaInstallListeners,
  getDeferredInstallPrompt,
  openInExternalBrowser,
  triggerNativePwaInstall,
} from "@/lib/pwaInstall";

interface HeaderProps {
  onRefresh: () => void;
  isLoading: boolean;
  onOpenSettings: () => void;
  onOpenVersionHistory?: () => void;
  originAddress: string;
  trialStatus?: TrialStatusInfo | null;
}

export const Header: React.FC<HeaderProps> = ({
  onRefresh,
  isLoading,
  onOpenSettings,
  originAddress,
  trialStatus = null,
}) => {
  const { isSocialWorker, roleText } = useUserRole();
  const { data: session, status } = useSession();
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);
  const [isAutoOpenedInstallModal, setIsAutoOpenedInstallModal] = useState(false);
  const [externalRedirectTriggered, setExternalRedirectTriggered] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const [mobileHeaderHeight, setMobileHeaderHeight] = useState<number>(49);

  // PWA 서비스 워커 등록·설치 이벤트 리스너 초기화 및 외부 브라우저 전환(?install_app=1) 자동 팝업 처리
  useEffect(() => {
    if (typeof window === "undefined") return;
    ensurePwaInstallListeners();

    const env = detectInstallEnvironment();
    const shouldAutoOpen = consumeAutoInstallQueryFlag();
    if (shouldAutoOpen && !env.isStandalone) {
      setIsAutoOpenedInstallModal(true);
      setExternalRedirectTriggered(false);
      setIsInstallModalOpen(true);
    }
  }, []);

  // 상단 [앱 설치] 버튼 클릭 핸들러
  // 1) 네이티브 설치 프롬프트가 준비된 브라우저(Chrome/삼성 인터넷/Edge) -> 즉시 공식 설치 창 호출
  // 2) 카카오톡·안드로이드 인앱 브라우저 -> 외부 브라우저(?install_app=1) 자동 전환 + 보조 안내 모달 표시
  // 3) 그 외 환경(iOS Safari, 이미 설치됨 등) -> 설치 안내 모달 표시
  const handleAppInstallClick = async () => {
    const env = detectInstallEnvironment();

    if (!env.isStandalone && getDeferredInstallPrompt()) {
      const outcome = await triggerNativePwaInstall();
      if (outcome === "accepted" || outcome === "dismissed") {
        return;
      }
    }

    if (!env.isStandalone && env.isInAppBrowser && env.canAutoOpenExternal) {
      setIsAutoOpenedInstallModal(false);
      setExternalRedirectTriggered(true);
      pushModalHistoryStep();
      setIsInstallModalOpen(true);
      openInExternalBrowser({ withInstallFlag: true });
      return;
    }

    setIsAutoOpenedInstallModal(false);
    setExternalRedirectTriggered(false);
    pushModalHistoryStep();
    setIsInstallModalOpen(true);
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const updateHeight = () => {
      if (headerRef.current && window.innerWidth < 640) {
        const h = headerRef.current.offsetHeight;
        if (h > 0) {
          setMobileHeaderHeight(h);
        }
      }
    };
    updateHeight();
    window.addEventListener("resize", updateHeight);
    return () => window.removeEventListener("resize", updateHeight);
  }, [status]);

  const handleGoogleLogin = async () => {
    setIsSigningIn(true);
    try {
      await signIn("google", { callbackUrl: "/" });
    } catch (e) {
      console.error("Google 로그인 요청 오류:", e);
    } finally {
      setTimeout(() => setIsSigningIn(false), 2000);
    }
  };

  return (
    <>
      <header
        ref={headerRef}
        data-app-top-header="true"
        className="fixed top-0 left-0 right-0 z-[46] sm:static sm:z-auto bg-white/95 sm:bg-transparent backdrop-blur-md sm:backdrop-blur-none border-b border-slate-200/80 sm:border-b-0 px-1.5 sm:px-4 lg:px-8 py-1.5 sm:py-3 transition-all"
      >
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-1 sm:gap-3">
          {/* 좌측: 강의캘린더 공식 로고(PC/스마트폰 공용 고해상도 축소본) + PWA 앱 설치 뱃지 */}
          <div className="flex items-center space-x-1 sm:space-x-3 shrink-0 min-w-0">
            <h1 className="flex items-center gap-1 sm:gap-2.5 whitespace-nowrap">
              <img
                src={isSocialWorker ? "/welfare-logo.png" : "/logo.png?v=2"}
                alt={roleText(isSocialWorker ? "복지캘린더" : "강의 캘린더")}
                width={isSocialWorker ? 479 : 466}
                height={isSocialWorker ? 146 : 97}
                className="h-5 min-[360px]:h-6 sm:h-9 w-auto object-contain select-none shrink-0"
                draggable={false}
              />

              <button
                type="button"
                onClick={handleAppInstallClick}
                className="inline-flex text-[10px] min-[360px]:text-[11px] sm:text-xs px-1 min-[360px]:px-1.5 sm:px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 font-semibold border border-blue-200/80 hover:bg-blue-100 hover:border-blue-300 active:scale-95 transition-all cursor-pointer items-center gap-0.5 sm:gap-1 shadow-2xs shrink-0"
                title="스마트폰 또는 윈도우 앱으로 설치하기 (PWA)"
              >
                <Smartphone className="w-2.5 h-2.5 min-[360px]:w-3 min-[360px]:h-3 text-blue-600 shrink-0" />
                <span>앱 설치</span>
              </button>
            </h1>
          </div>

          {/* 우측: 시스템 설정 · 동기화 · 계정 그룹 */}
          <div className="flex items-center space-x-1 sm:space-x-2 shrink-0">
            {/* 동기화 및 사용자 기본정보 그룹 */}
            <div className="flex items-center space-x-1 sm:space-x-1.5">
              {/* 동기화 버튼 */}
              <button
                onClick={onRefresh}
                disabled={isLoading}
                className={`flex items-center justify-center space-x-1 w-8 h-7 min-[360px]:w-9 min-[360px]:h-8 min-[380px]:w-10 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all active:scale-95 disabled:opacity-90 shrink-0 ${
                  isLoading
                    ? "bg-blue-50 text-blue-700 border border-blue-200/80 shadow-xs"
                    : "text-slate-700 bg-slate-100 hover:bg-slate-200"
                }`}
                title={isLoading ? "구글 캘린더 동기화 진행 중..." : "구글 캘린더 일정 동기화 (새로고침)"}
              >
                <RefreshCw className={`w-3.5 h-3.5 min-[360px]:w-4 min-[360px]:h-4 shrink-0 ${isLoading ? "animate-spin text-blue-600" : ""}`} />
                <span className="hidden sm:inline">{isLoading ? "동기화 중..." : "동기화"}</span>
              </button>

              {/* 사용자 기본정보 설정 버튼 */}
              <button
                onClick={onOpenSettings}
                className="relative flex items-center justify-center space-x-1 w-8 h-7 min-[360px]:w-9 min-[360px]:h-8 min-[380px]:w-10 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 rounded-lg text-xs sm:text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 transition-all shrink-0"
                title={originAddress ? `출발지: ${originAddress} (클릭하여 기본정보 설정)` : "사용자 기본정보 설정"}
              >
                <Navigation className="w-3.5 h-3.5 min-[360px]:w-4 min-[360px]:h-4 text-blue-600 shrink-0" />
                <span suppressHydrationWarning className="hidden sm:inline">
                  사용자 기본정보
                </span>
                {status === "authenticated" &&
                  trialStatus?.isTrialActive &&
                  (!trialStatus.hasCustomTmapKey || !trialStatus.hasCustomGeminiKey) && (
                    <span className="hidden md:inline-flex items-center px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold leading-none">
                      D-{trialStatus.remainingDays}
                    </span>
                  )}
                {status === "authenticated" &&
                  trialStatus?.isTrialExpired &&
                  (!trialStatus.hasCustomTmapKey || !trialStatus.hasCustomGeminiKey) && (
                    <span className="inline-flex items-center px-1 min-[360px]:px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[9px] min-[360px]:text-[10px] font-bold leading-none animate-pulse">
                      만료
                    </span>
                  )}
              </button>
            </div>

            <div className="hidden sm:block h-5 w-px bg-slate-200 mx-0.5" />

            {/* 구글 로그인 / 계정 상태 */}
            {status === "authenticated" && session?.user ? (
              <div className="flex items-center space-x-1 sm:space-x-2 bg-slate-50 border border-slate-200/80 rounded-lg p-0.5 min-[360px]:p-1 sm:px-2.5 sm:py-1 shrink-0">
                {session.user.image ? (
                  <img
                    src={session.user.image}
                    alt={session.user.name || "사용자"}
                    className="w-5 h-5 min-[360px]:w-6 min-[360px]:h-6 sm:w-7 sm:h-7 rounded-full border border-blue-200 shrink-0"
                  />
                ) : (
                  <div className="w-5 h-5 min-[360px]:w-6 min-[360px]:h-6 sm:w-7 sm:h-7 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center text-[10px] min-[360px]:text-xs font-bold shrink-0">
                    {session.user.name?.charAt(0) || "U"}
                  </div>
                )}
                <span className="text-xs font-medium text-slate-700 hidden md:inline">
                  {session.user.name}
                </span>
                <button
                  onClick={() => signOut()}
                  className="text-slate-400 hover:text-red-500 p-1 rounded-md transition-colors shrink-0 active:scale-95"
                  title="로그아웃"
                  aria-label="로그아웃"
                >
                  <LogOut className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-500 hover:text-red-500" />
                </button>
              </div>
            ) : (
              <button
                onClick={handleGoogleLogin}
                disabled={isSigningIn}
                className="flex items-center space-x-1 px-2.5 py-1.5 sm:px-3 sm:py-1.5 rounded-lg text-xs sm:text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 active:scale-95 shadow-sm shadow-blue-500/20 transition-all disabled:opacity-70 whitespace-nowrap"
              >
                {isSigningIn ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>연결 중</span>
                  </>
                ) : (
                  <>
                    <LogIn className="w-3.5 h-3.5" />
                    <span>연동</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* 스마트폰에서 최상단 '강의 캘린더' 라인이 화면 맨 위(top-0)에 고정될 때 레이아웃 밀림 방지용 스페이서 */}
      <div
        style={{ height: `${mobileHeaderHeight}px` }}
        className="sm:hidden shrink-0 pointer-events-none"
        aria-hidden="true"
      />

      {/* 앱 설치 안내 모달 */}
      <InstallPromptModal
        isOpen={isInstallModalOpen}
        onClose={() => {
          setIsInstallModalOpen(false);
          setIsAutoOpenedInstallModal(false);
          setExternalRedirectTriggered(false);
        }}
        autoOpenedFromExternal={isAutoOpenedInstallModal}
        externalRedirectTriggered={externalRedirectTriggered}
      />
    </>
  );
};
