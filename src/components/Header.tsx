"use client";

import React, { useState } from "react";
import { useSession, signIn, signOut } from "next-auth/react";
import { Calendar, RefreshCw, LogIn, LogOut, Navigation, Loader2, Smartphone } from "lucide-react";
import { InstallPromptModal } from "./InstallPromptModal";

interface HeaderProps {
  onRefresh: () => void;
  isLoading: boolean;
  onOpenSettings: () => void;
  onOpenVersionHistory?: () => void;
  originAddress: string;
}

export const Header: React.FC<HeaderProps> = ({
  onRefresh,
  isLoading,
  onOpenSettings,
  originAddress,
}) => {
  const { data: session, status } = useSession();
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);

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
      <header className="px-2.5 sm:px-4 lg:px-8 py-2 sm:py-3 transition-all">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-1.5 sm:gap-3">
          {/* 좌측: 로고 아이콘(빨간 점 제거) & 4가지 폰트 비교 샘플 + PWA 앱 설치 뱃지 */}
          <div className="flex items-center space-x-2.5 sm:space-x-3.5 shrink-0 min-w-0">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white shadow-md shadow-blue-500/20 shrink-0">
              <Calendar className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="flex flex-wrap items-center gap-2 sm:gap-3.5">
                {/* ① 신라문화체 (기품 있는 정통 붓캘리) */}
                <span className="inline-flex items-baseline gap-1 select-none">
                  <span className="text-[10px] font-bold text-blue-600 bg-blue-50 border border-blue-200 rounded px-1 py-0.5 leading-none">
                    ①
                  </span>
                  <span className="font-logo-1 text-[20px] sm:text-[25px] leading-none text-slate-900">
                    강의 캘린더
                  </span>
                </span>

                {/* ② 안동까투리체 (묵직하고 힘있는 붓터치 타이틀) */}
                <span className="inline-flex items-baseline gap-1 select-none">
                  <span className="text-[10px] font-bold text-blue-600 bg-blue-50 border border-blue-200 rounded px-1 py-0.5 leading-none">
                    ②
                  </span>
                  <span className="font-logo-2 text-[19px] sm:text-[24px] leading-none text-slate-900">
                    강의 캘린더
                  </span>
                </span>

                {/* ③ 조선궁서체 (정통 서예 붓글씨) */}
                <span className="inline-flex items-baseline gap-1 select-none">
                  <span className="text-[10px] font-bold text-blue-600 bg-blue-50 border border-blue-200 rounded px-1 py-0.5 leading-none">
                    ③
                  </span>
                  <span className="font-logo-3 text-[21px] sm:text-[26px] leading-none text-slate-900 font-bold">
                    강의 캘린더
                  </span>
                </span>

                {/* ④ 평창평화체 (세련된 모던 디자인 타이틀) */}
                <span className="inline-flex items-baseline gap-1 select-none">
                  <span className="text-[10px] font-bold text-blue-600 bg-blue-50 border border-blue-200 rounded px-1 py-0.5 leading-none">
                    ④
                  </span>
                  <span className="font-logo-4 text-[19px] sm:text-[24px] leading-none text-slate-900">
                    강의 캘린더
                  </span>
                </span>

                <button
                  type="button"
                  onClick={() => setIsInstallModalOpen(true)}
                  className="inline-flex text-[11px] sm:text-xs px-1.5 sm:px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 font-semibold border border-blue-200/80 hover:bg-blue-100 hover:border-blue-300 active:scale-95 transition-all cursor-pointer items-center gap-0.5 sm:gap-1 shadow-2xs shrink-0"
                  title="스마트폰 또는 윈도우 앱으로 설치하기 (PWA)"
                >
                  <Smartphone className="w-3 h-3 text-blue-600 shrink-0" />
                  <span>앱 설치</span>
                </button>
              </h1>
            </div>
          </div>

          {/* 우측: 시스템 설정 · 동기화 · 계정 그룹 */}
          <div className="flex items-center space-x-1 sm:space-x-2 shrink-0">
            {/* 동기화 및 사용자 기본정보 그룹 */}
            <div className="flex items-center space-x-1.5">
              {/* 동기화 버튼 */}
              <button
                onClick={onRefresh}
                disabled={isLoading}
                className={`flex items-center justify-center space-x-1.5 w-12 min-[380px]:w-16 h-8 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all active:scale-95 disabled:opacity-90 ${
                  isLoading
                    ? "bg-blue-50 text-blue-700 border border-blue-200/80 shadow-xs"
                    : "text-slate-700 bg-slate-100 hover:bg-slate-200"
                }`}
                title={isLoading ? "구글 캘린더 동기화 진행 중..." : "구글 캘린더 일정 동기화 (새로고침)"}
              >
                <RefreshCw className={`w-[18px] h-[18px] sm:w-4 sm:h-4 shrink-0 ${isLoading ? "animate-spin text-blue-600" : ""}`} />
                <span className="hidden sm:inline">{isLoading ? "동기화 중..." : "동기화"}</span>
              </button>

              {/* 사용자 기본정보 설정 버튼 */}
              <button
                onClick={onOpenSettings}
                className="flex items-center justify-center space-x-1.5 w-12 min-[380px]:w-16 h-8 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 rounded-lg text-xs sm:text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 transition-all"
                title={originAddress ? `출발지: ${originAddress} (클릭하여 기본정보 설정)` : "사용자 기본정보 설정"}
              >
                <Navigation className="w-[18px] h-[18px] sm:w-4 sm:h-4 text-blue-600 shrink-0" />
                <span suppressHydrationWarning className="hidden sm:inline">
                  사용자 기본정보
                </span>
              </button>
            </div>

            <div className="hidden sm:block h-5 w-px bg-slate-200 mx-0.5" />

            {/* 구글 로그인 / 계정 상태 */}
            {status === "authenticated" && session?.user ? (
              <div className="flex items-center space-x-1 sm:space-x-2 bg-slate-50 border border-slate-200/80 rounded-lg p-1 sm:px-2.5 sm:py-1">
                {session.user.image ? (
                  <img
                    src={session.user.image}
                    alt={session.user.name || "사용자"}
                    className="w-6 h-6 sm:w-7 sm:h-7 rounded-full border border-blue-200 shrink-0"
                  />
                ) : (
                  <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center text-xs font-bold shrink-0">
                    {session.user.name?.charAt(0) || "U"}
                  </div>
                )}
                <span className="text-xs font-medium text-slate-700 hidden md:inline">
                  {session.user.name}
                </span>
                <button
                  onClick={() => signOut()}
                  className="text-slate-400 hover:text-red-500 p-0.5 sm:p-1 rounded-md transition-colors"
                  title="로그아웃"
                >
                  <LogOut className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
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

      {/* 앱 설치 안내 모달 */}
      <InstallPromptModal
        isOpen={isInstallModalOpen}
        onClose={() => setIsInstallModalOpen(false)}
      />
    </>
  );
};
