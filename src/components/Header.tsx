"use client";

import React, { useState } from "react";
import { useSession, signIn, signOut } from "next-auth/react";
import { Calendar, RefreshCw, LogIn, LogOut, Navigation, Loader2, History, Smartphone } from "lucide-react";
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
  onOpenVersionHistory,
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
          {/* 로고 & 타이틀 (모바일에서 줄바꿈 절대 방지) */}
          <div className="flex items-center space-x-2 sm:space-x-3 shrink-0 min-w-0">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white shadow-md shadow-blue-500/20 shrink-0">
              <Calendar className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-lg font-bold text-slate-900 tracking-tight flex items-center gap-1 sm:gap-1.5 whitespace-nowrap">
                <span>강의 캘린더</span>
                <button
                  type="button"
                  onClick={() => setIsInstallModalOpen(true)}
                  className="hidden sm:inline-flex text-xs px-2 py-0.5 rounded-full bg-blue-50 text-blue-600 font-semibold border border-blue-200/60 hover:bg-blue-100 hover:border-blue-300 transition-all cursor-pointer items-center gap-1"
                  title="앱으로 설치하기 (스마트폰 & 윈도우 지원)"
                >
                  PWA
                </button>
              </h1>
              <p className="text-xs text-slate-500 hidden sm:block truncate">
                구글 캘린더 연동 강사용 일정 및 정산 관리
              </p>
            </div>
          </div>

          {/* 우측 액션 버튼들 (모바일에서는 컴팩트 아이콘 버튼, PC에서는 텍스트 포함) */}
          <div className="flex items-center space-x-1 sm:space-x-2 shrink-0">
            {/* 앱 설치 바로가기 버튼 */}
            <button
              onClick={() => setIsInstallModalOpen(true)}
              className="flex items-center space-x-1.5 p-1.5 sm:px-3 sm:py-1.5 rounded-lg text-xs sm:text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200/70 active:scale-95 transition-all shadow-2xs"
              title="스마트폰 또는 윈도우 앱으로 설치하기"
            >
              <Smartphone className="w-3.5 h-3.5 text-blue-600" />
              <span className="hidden sm:inline">앱 설치</span>
            </button>

            {/* 버전 관리 및 되돌리기 버튼 */}
            {onOpenVersionHistory && (
              <button
                onClick={onOpenVersionHistory}
                className="flex items-center space-x-1.5 p-1.5 sm:px-3 sm:py-1.5 rounded-lg text-xs sm:text-sm font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 active:scale-95 transition-all shadow-2xs"
                title="일정 수정 버전 관리 및 특정 시점으로 되돌리기"
              >
                <History className="w-3.5 h-3.5 text-indigo-600" />
                <span className="hidden sm:inline">버전/되돌리기</span>
              </button>
            )}

            {/* 출발지 설정 버튼 */}
            <button
              onClick={onOpenSettings}
              className="flex items-center space-x-1.5 p-1.5 sm:px-3 sm:py-1.5 rounded-lg text-xs sm:text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 transition-all"
              title="출발지 주소 설정"
            >
              <Navigation className="w-3.5 h-3.5 text-blue-600" />
              <span suppressHydrationWarning className="hidden sm:inline">
                {originAddress ? "출발지 등록됨" : "출발지 설정"}
              </span>
            </button>

            {/* 동기화 버튼 */}
            <button
              onClick={onRefresh}
              disabled={isLoading}
              className="flex items-center space-x-1.5 p-1.5 sm:px-3 sm:py-1.5 rounded-lg text-xs sm:text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 transition-all disabled:opacity-50"
              title="일정 새로고침"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin text-blue-600" : ""}`} />
              <span className="hidden sm:inline">동기화</span>
            </button>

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
