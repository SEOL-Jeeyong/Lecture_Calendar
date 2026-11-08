"use client";

import React, { useState, useEffect } from "react";
import { X, Download, Share2, PlusSquare, Monitor, Smartphone, CheckCircle2 } from "lucide-react";
import { useModalEscape } from "@/lib/useModalEscape";
import { useBackdropClose } from "@/lib/useBackdropClose";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

interface InstallPromptModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const InstallPromptModal: React.FC<InstallPromptModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);
  const [isInstalled, setIsInstalled] = useState(false);

  useEffect(() => {
    // 이미 PWA 독립 실행창(Standalone)으로 열려 있는지 확인
    const isStandaloneMode =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsStandalone(isStandaloneMode);

    // 사용자 기기/브라우저 환경 감지
    const userAgent = window.navigator.userAgent.toLowerCase();
    const iosDevice = /iphone|ipad|ipod/.test(userAgent);
    const androidDevice = /android/.test(userAgent);
    setIsIOS(iosDevice);
    setIsAndroid(androidDevice);

    // 브라우저의 PWA 설치 이벤트(beforeinstallprompt) 등록
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    // 앱 설치 완료 감지(appinstalled)
    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  // 설치 버튼 클릭 핸들러
  const handleInstallClick = async () => {
    if (!deferredPrompt) return;

    // 브라우저의 설치 확인 팝업 표시
    await deferredPrompt.prompt();
    const choiceResult = await deferredPrompt.userChoice;

    if (choiceResult.outcome === "accepted") {
      setIsInstalled(true);
    }
    setDeferredPrompt(null);
  };

  // Esc 키 입력 시 앱 설치 안내 모달 닫기
  useModalEscape(isOpen, onClose, 10);
  const { backdropProps, contentProps } = useBackdropClose(onClose);

  if (!isOpen) return null;

  return (
    <div
      {...backdropProps}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200 cursor-pointer"
    >
      <div
        {...contentProps}
        className="relative w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-100 overflow-hidden transform transition-all scale-100 cursor-default"
      >
        {/* 상단 헤더 */}
        <div className="px-6 pt-6 pb-4 flex items-center justify-between border-b border-slate-100">
          <div className="flex items-center space-x-3">
            <img
              src="/icons/icon-192.png?v=4"
              alt="강의 캘린더"
              width={44}
              height={44}
              className="w-11 h-11 rounded-xl border border-slate-200/80 shadow-xs object-contain select-none shrink-0"
              draggable={false}
            />
            <div>
              <h3 className="text-lg font-bold text-slate-900">앱으로 설치하기</h3>
              <p className="text-xs text-slate-500">PC 및 스마트폰에서 빠르고 간편하게 실행</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 본문 안내 */}
        <div className="p-6 space-y-4">
          {/* 이미 설치되어 독립 창으로 실행 중인 경우 */}
          {isStandalone || isInstalled ? (
            <div className="p-4 bg-emerald-50 border border-emerald-200/60 rounded-xl flex items-start space-x-3 text-emerald-800">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-sm">이미 앱으로 실행 중입니다!</p>
                <p className="text-xs text-emerald-600 mt-1">
                  현재 독립된 앱 창으로 편리하게 사용하고 계십니다.
                </p>
              </div>
            </div>
          ) : deferredPrompt ? (
            /* 원클릭 설치 지원 브라우저 (Chrome, Edge, Android) */
            <div className="space-y-4">
              <div className="p-4 bg-blue-50 border border-blue-100 rounded-xl text-slate-700 text-sm leading-relaxed">
                <p className="font-semibold text-blue-900 mb-1">
                  클릭 한 번으로 즉시 설치할 수 있습니다!
                </p>
                <p className="text-xs text-blue-700">
                  {isAndroid
                    ? "스마트폰 바탕화면에 앱 아이콘이 생성되며 주소창 없이 실행됩니다."
                    : "윈도우 시작 메뉴 및 작업표시줄에 등록되어 독립 창으로 실행됩니다."}
                </p>
              </div>

              <button
                onClick={handleInstallClick}
                className="w-full py-3.5 px-4 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-semibold rounded-xl shadow-lg shadow-blue-500/25 flex items-center justify-center space-x-2 transition-all transform active:scale-[0.98]"
              >
                <Download className="w-5 h-5" />
                <span>{isAndroid ? "스마트폰에 앱 설치하기" : "윈도우 데스크톱 앱 설치"}</span>
              </button>
            </div>
          ) : isIOS ? (
            /* 아이폰/아이패드 사파리(iOS Safari) 설치 안내 */
            <div className="space-y-3">
              <div className="flex items-center space-x-2 text-slate-800 font-semibold text-sm">
                <Smartphone className="w-4 h-4 text-blue-600" />
                <span>아이폰/아이패드에서 앱 설치 방법</span>
              </div>
              <div className="space-y-2 text-xs text-slate-600 bg-slate-50 p-4 rounded-xl border border-slate-100">
                <div className="flex items-start space-x-2.5">
                  <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold flex-shrink-0 mt-0.5">
                    1
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    Safari 브라우저 하단의
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-white border border-slate-200 font-medium text-slate-800">
                      <Share2 className="w-3.5 h-3.5 mr-1 text-blue-600" /> 공유
                    </span>
                    버튼을 누릅니다.
                  </div>
                </div>
                <div className="flex items-start space-x-2.5 pt-1">
                  <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold flex-shrink-0 mt-0.5">
                    2
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    메뉴를 아래로 내려
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-white border border-slate-200 font-medium text-slate-800">
                      <PlusSquare className="w-3.5 h-3.5 mr-1 text-slate-700" /> 홈 화면에 추가
                    </span>
                    를 선택합니다.
                  </div>
                </div>
                <div className="flex items-start space-x-2.5 pt-1">
                  <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold flex-shrink-0 mt-0.5">
                    3
                  </span>
                  <span>우측 상단의 <strong>[추가]</strong>를 누르면 바탕화면에 앱이 생성됩니다!</span>
                </div>
              </div>
            </div>
          ) : isAndroid ? (
            /* 안드로이드 스마트폰 브라우저 (수동 설치 안내) */
            <div className="space-y-3">
              <div className="flex items-center space-x-2 text-slate-800 font-semibold text-sm">
                <Smartphone className="w-4 h-4 text-blue-600" />
                <span>스마트폰(Android)에서 앱 설치 방법</span>
              </div>
              <div className="space-y-2 text-xs text-slate-600 bg-slate-50 p-4 rounded-xl border border-slate-100 leading-relaxed">
                <div className="flex items-start space-x-2.5">
                  <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold flex-shrink-0 mt-0.5">
                    1
                  </span>
                  <span>
                    Chrome 또는 삼성 인터넷 브라우저 우측 상단(또는 하단)의{" "}
                    <strong className="text-slate-800">[메뉴 ⋮ / ≡]</strong> 버튼을 누릅니다.
                  </span>
                </div>
                <div className="flex items-start space-x-2.5 pt-1">
                  <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold flex-shrink-0 mt-0.5">
                    2
                  </span>
                  <span>
                    메뉴에서 <strong className="text-blue-600">[앱 설치]</strong> 또는{" "}
                    <strong className="text-blue-600">[홈 화면에 추가]</strong>를 선택하면 바탕화면에 앱이 생성됩니다!
                  </span>
                </div>
              </div>
            </div>
          ) : (
            /* PC 브라우저 (수동 설치 안내) */
            <div className="space-y-3">
              <div className="flex items-center space-x-2 text-slate-800 font-semibold text-sm">
                <Monitor className="w-4 h-4 text-blue-600" />
                <span>브라우저 주소창에서 바로 설치하기</span>
              </div>
              <div className="p-4 bg-slate-50 border border-slate-100 rounded-xl text-xs text-slate-600 leading-relaxed">
                Chrome 또는 Edge 브라우저 상단 주소창 맨 오른쪽의
                <span className="font-semibold text-blue-600 mx-1">
                  [앱 설치 아이콘 ⊕ 또는 모니터 모양]
                </span>
                을 클릭하시면 언제든지 윈도우 바탕화면과 작업표시줄에 앱을 설치하실 수 있습니다.
              </div>
            </div>
          )}

          {/* 주요 장점 안내 칩 */}
          <div className="pt-2 grid grid-cols-2 gap-2 text-center">
            <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-100/80">
              <p className="text-[11px] text-slate-500">실행 속도</p>
              <p className="text-xs font-semibold text-slate-800">주소창 없이 즉시 실행</p>
            </div>
            <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-100/80">
              <p className="text-[11px] text-slate-500">업데이트</p>
              <p className="text-xs font-semibold text-slate-800">자동 실시간 동기화</p>
            </div>
          </div>
        </div>

        {/* 닫기 버튼 */}
        <div className="px-6 py-4 bg-slate-50/70 border-t border-slate-100 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-sm font-medium rounded-xl transition-colors shadow-sm"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
};
