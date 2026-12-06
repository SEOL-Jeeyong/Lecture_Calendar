"use client";
import { useUserRole } from "@/components/UserRoleProvider";
import { roleBranding } from "@/lib/roleBranding";

import React, { useState, useEffect } from "react";
import {
  X,
  Download,
  Share2,
  PlusSquare,
  Monitor,
  Smartphone,
  CheckCircle2,
  ExternalLink,
  Copy,
  Check,
  Loader2,
  AlertTriangle,
} from "lucide-react";
import { useModalEscape } from "@/lib/useModalEscape";
import { useBackdropClose } from "@/lib/useBackdropClose";
import {
  BeforeInstallPromptEvent,
  InstallEnvironment,
  buildExternalInstallUrl,
  detectInstallEnvironment,
  ensurePwaInstallListeners,
  getDeferredInstallPrompt,
  isPwaAppInstalled,
  openInExternalBrowser,
  subscribePwaInstallState,
  triggerNativePwaInstall,
} from "@/lib/pwaInstall";

interface InstallPromptModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** 인앱 브라우저에서 외부 브라우저(?install_app=1)로 전환되어 자동 오픈되었는지 여부 */
  autoOpenedFromExternal?: boolean;
  /** 인앱 브라우저에서 [앱 설치] 클릭 시 이미 외부 브라우저 자동 전환을 시도했는지 여부 */
  externalRedirectTriggered?: boolean;
}

const DEFAULT_ENV: InstallEnvironment = {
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

export const InstallPromptModal: React.FC<InstallPromptModalProps> = ({
  isOpen,
  onClose,
  autoOpenedFromExternal = false,
  externalRedirectTriggered = false,
}) => {
  const { role, roleText } = useUserRole();
  const branding = roleBranding(role);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [env, setEnv] = useState<InstallEnvironment>(DEFAULT_ENV);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);
  const [isCheckingPrompt, setIsCheckingPrompt] = useState(false);
  const [isUrlCopied, setIsUrlCopied] = useState(false);
  const [didTriggerExternal, setDidTriggerExternal] = useState(false);

  // 전역 PWA 설치 이벤트 및 접속 환경(OS / 인앱 브라우저) 동기화
  useEffect(() => {
    ensurePwaInstallListeners();

    const syncState = () => {
      setEnv(detectInstallEnvironment());
      setDeferredPrompt(getDeferredInstallPrompt());
      setIsInstalled(isPwaAppInstalled());
    };

    syncState();
    const unsubscribe = subscribePwaInstallState(syncState);
    return unsubscribe;
  }, []);

  // 모달이 열릴 때 외부 브라우저에서 방금 넘어왔거나 일반 Chromium 계열인 경우
  // 서비스 워커 활성화 직후 도착하는 beforeinstallprompt를 짧게(최대 2.2초) 대기
  useEffect(() => {
    if (!isOpen) {
      setIsCheckingPrompt(false);
      setIsUrlCopied(false);
      return;
    }

    const currentEnv = detectInstallEnvironment();
    setEnv(currentEnv);
    setDidTriggerExternal(externalRedirectTriggered);

    const currentPrompt = getDeferredInstallPrompt();
    setDeferredPrompt(currentPrompt);
    setIsInstalled(isPwaAppInstalled());

    const shouldWaitForPrompt =
      !currentPrompt &&
      !currentEnv.isStandalone &&
      !currentEnv.isInAppBrowser &&
      !currentEnv.isIOS;

    if (!shouldWaitForPrompt) {
      setIsCheckingPrompt(false);
      return;
    }

    setIsCheckingPrompt(true);
    const waitMs = autoOpenedFromExternal ? 2200 : 1200;
    const timer = window.setTimeout(() => {
      setIsCheckingPrompt(false);
    }, waitMs);

    return () => window.clearTimeout(timer);
  }, [isOpen, autoOpenedFromExternal, externalRedirectTriggered]);

  // 대기 도중 beforeinstallprompt가 도착하면 즉시 로딩 상태 해제
  useEffect(() => {
    if (deferredPrompt && isCheckingPrompt) {
      setIsCheckingPrompt(false);
    }
  }, [deferredPrompt, isCheckingPrompt]);

  // 원클릭 PWA 설치 버튼 클릭 핸들러
  const handleInstallClick = async () => {
    if (!deferredPrompt || isInstalling) return;
    setIsInstalling(true);
    try {
      const result = await triggerNativePwaInstall();
      if (result === "accepted") {
        setIsInstalled(true);
      }
      setDeferredPrompt(getDeferredInstallPrompt());
    } finally {
      setIsInstalling(false);
    }
  };

  // 인앱 브라우저 -> 외부 브라우저 자동 전환 버튼 핸들러
  const handleOpenExternalBrowser = (preferChrome: boolean = false) => {
    const triggered = openInExternalBrowser({
      preferChrome,
      withInstallFlag: true,
    });
    if (triggered) {
      setDidTriggerExternal(true);
    }
  };

  // 현재 링크 클립보드 복사 (구형 인앱 웹뷰 폴백 포함)
  const handleCopyUrl = async () => {
    const urlToCopy = buildExternalInstallUrl(true);
    if (!urlToCopy) return;

    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(urlToCopy);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = urlToCopy;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      setIsUrlCopied(true);
      window.setTimeout(() => setIsUrlCopied(false), 2500);
    } catch {
      // 클립보드 접근 불가 환경 무시
    }
  };

  // Esc 키 입력 시 앱 설치 안내 모달 닫기
  useModalEscape(isOpen, onClose, 10);
  const { backdropProps, contentProps } = useBackdropClose(onClose);

  if (!isOpen) return null;

  const browserLabel = env.inAppBrowserName || "인앱 브라우저";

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
              src={branding.icon}
              alt={branding.name}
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
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
            aria-label="닫기"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 본문 안내 */}
        <div className="p-6 space-y-4">
          {/* 1. 이미 설치되어 독립 창으로 실행 중이거나 방금 설치를 완료한 경우 */}
          {env.isStandalone || isInstalled ? (
            <div className="p-4 bg-emerald-50 border border-emerald-200/60 rounded-xl flex items-start space-x-3 text-emerald-800">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-sm">
                  {env.isStandalone ? "이미 앱으로 실행 중입니다!" : "앱 설치가 시작되었습니다!"}
                </p>
                <p className="text-xs text-emerald-700 mt-1 leading-relaxed">
                  {env.isStandalone
                    ? "현재 독립된 앱 창으로 편리하게 사용하고 계십니다."
                    : roleText("잠시 후 스마트폰(또는 PC) 바탕화면에 '강의 캘린더' 앱 아이콘이 생성됩니다.")}
                </p>
              </div>
            </div>
          ) : deferredPrompt ? (
            /* 2. 원클릭 설치 지원 브라우저 (Chrome, 삼성 인터넷, Edge 등) */
            <div className="space-y-4">
              <div className="p-4 bg-blue-50 border border-blue-100 rounded-xl text-slate-700 text-sm leading-relaxed">
                <p className="font-semibold text-blue-900 mb-1">
                  버튼 한 번으로 즉시 설치할 수 있습니다!
                </p>
                <p className="text-xs text-blue-700">
                  {env.isAndroid
                    ? "스마트폰 바탕화면에 앱 아이콘이 생성되며 주소창 없이 즉시 실행됩니다."
                    : "윈도우 시작 메뉴 및 작업표시줄에 등록되어 독립 창으로 실행됩니다."}
                </p>
              </div>

              <button
                type="button"
                onClick={handleInstallClick}
                disabled={isInstalling}
                className="w-full py-3.5 px-4 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 disabled:opacity-70 text-white font-semibold rounded-xl shadow-lg shadow-blue-500/25 flex items-center justify-center space-x-2 transition-all transform active:scale-[0.98] cursor-pointer"
              >
                {isInstalling ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>설치 창을 여는 중...</span>
                  </>
                ) : (
                  <>
                    <Download className="w-5 h-5" />
                    <span>{env.isAndroid ? "스마트폰에 앱 설치하기" : "윈도우 데스크톱 앱 설치"}</span>
                  </>
                )}
              </button>
            </div>
          ) : env.isInAppBrowser ? (
            /* 3. 카카오톡·네이버·라인·인스타그램 등 인앱 브라우저 접속 시 -> 외부 브라우저 자동 전환 지원 */
            <div className="space-y-3.5">
              <div className="p-3.5 bg-amber-50 border border-amber-200/80 rounded-xl flex items-start space-x-2.5 text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                <div className="text-xs leading-relaxed">
                  <p className="font-bold text-amber-900">
                    {browserLabel} 내부 화면에서는 앱 설치가 제한됩니다
                  </p>
                  <p className="text-amber-800 mt-0.5">
                    {didTriggerExternal
                      ? "외부 브라우저로 이동을 시도했습니다. 창이 열리지 않았다면 아래 버튼을 눌러 주세요."
                      : env.isIOS
                      ? "아래 버튼으로 Safari에서 열면 바로 바탕화면에 앱을 추가할 수 있습니다."
                      : "아래 버튼으로 Chrome 또는 삼성 인터넷에서 열면 클릭 한 번으로 앱을 설치할 수 있습니다."}
                  </p>
                </div>
              </div>

              {/* 원클릭 외부 브라우저 열기 버튼 영역 */}
              <div className="space-y-2">
                {env.canAutoOpenExternal && (
                  <button
                    type="button"
                    onClick={() => handleOpenExternalBrowser(false)}
                    className="w-full py-3.5 px-4 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-semibold text-sm rounded-xl shadow-lg shadow-blue-500/25 flex items-center justify-center space-x-2 transition-all transform active:scale-[0.98] cursor-pointer"
                  >
                    <ExternalLink className="w-4 h-4 shrink-0" />
                    <span>
                      {env.isIOS
                        ? "Safari 브라우저로 열고 설치하기"
                        : "외부 브라우저로 열고 앱 설치하기"}
                    </span>
                  </button>
                )}

                <div className="flex gap-2">
                  {env.isAndroid && env.isKakaoTalk && (
                    <button
                      type="button"
                      onClick={() => handleOpenExternalBrowser(true)}
                      className="flex-1 py-2.5 px-3 bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 font-semibold text-xs rounded-xl flex items-center justify-center space-x-1.5 transition-colors cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      <span>Chrome으로 바로 열기</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="flex-1 py-2.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl flex items-center justify-center space-x-1.5 transition-colors cursor-pointer"
                  >
                    {isUrlCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span className="text-emerald-700">주소 복사 완료!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <span>주소 복사하기</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* 자동 전환이 차단된 기기를 위한 수동 외부 브라우저 열기 안내 */}
              <div className="space-y-1.5 text-[11px] text-slate-600 bg-slate-50 p-3.5 rounded-xl border border-slate-100 leading-relaxed">
                <p className="font-semibold text-slate-700">자동으로 열리지 않는 경우:</p>
                {env.isKakaoTalk ? (
                  <p>
                    화면 우측 하단의 <strong className="text-slate-800">[⋮]</strong> 메뉴를 누른 뒤{" "}
                    <strong className="text-blue-600">[다른 브라우저로 열기]</strong>를 선택하고, 열린
                    브라우저에서 다시 <strong className="text-slate-800">[앱 설치]</strong> 버튼을 눌러
                    주세요.
                  </p>
                ) : (
                  <p>
                    {browserLabel} 메뉴(<strong className="text-slate-800">[⋮ / ⋯]</strong>)에서{" "}
                    <strong className="text-blue-600">
                      [{env.isIOS ? "Safari로 열기" : "다른 브라우저(Chrome)로 열기"}]
                    </strong>
                    를 선택하거나, 위에서 주소를 복사해{" "}
                    <strong className="text-slate-800">
                      {env.isIOS ? "Safari" : "Chrome / 삼성 인터넷"}
                    </strong>{" "}
                    주소창에 붙여넣어 주세요.
                  </p>
                )}
              </div>
            </div>
          ) : isCheckingPrompt ? (
            /* 4. 외부 브라우저 진입 직후 서비스 워커 활성화 및 원클릭 설치 이벤트 대기 중 */
            <div className="p-5 bg-blue-50/70 border border-blue-100 rounded-xl flex flex-col items-center justify-center text-center space-y-2.5">
              <Loader2 className="w-6 h-6 text-blue-600 animate-spin" />
              <div>
                <p className="text-sm font-semibold text-blue-900">
                  앱 설치 기능을 준비하고 있습니다...
                </p>
                <p className="text-xs text-blue-700 mt-0.5">
                  잠시만 기다려 주시면 원클릭 설치 버튼이 표시됩니다.
                </p>
              </div>
            </div>
          ) : env.isIOS ? (
            /* 5. 아이폰/아이패드 Safari(또는 iOS Chrome) 설치 안내 */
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
                    Safari 하단(Chrome은 우측 상단)의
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
                  <span>
                    우측 상단의 <strong>[추가]</strong>를 누르면 바탕화면에 앱이 생성됩니다!
                  </span>
                </div>
              </div>
            </div>
          ) : env.isAndroid ? (
            /* 6. 안드로이드 일반 브라우저 (이미 설치되었거나 브라우저 정책상 자동 팝업 미지원 상태) */
            <div className="space-y-3">
              <div className="flex items-center space-x-2 text-slate-800 font-semibold text-sm">
                <Smartphone className="w-4 h-4 text-blue-600" />
                <span>스마트폰(Android) 메뉴에서 앱 설치하기</span>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                이미 바탕화면에 앱이 설치되어 있거나 브라우저 정책상 자동 설치 창이 생략된 경우,
                아래 메뉴에서 직접 설치(또는 앱 열기)하실 수 있습니다.
              </p>
              <div className="space-y-2 text-xs text-slate-600 bg-slate-50 p-4 rounded-xl border border-slate-100 leading-relaxed">
                <div className="flex items-start space-x-2.5">
                  <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold flex-shrink-0 mt-0.5">
                    1
                  </span>
                  <span>
                    {env.isSamsungBrowser
                      ? "삼성 인터넷 브라우저 우측 하단의 "
                      : "Chrome 또는 삼성 인터넷 브라우저 우측 상단(또는 하단)의 "}
                    <strong className="text-slate-800">[메뉴 ⋮ / ≡]</strong> 버튼을 누릅니다.
                  </span>
                </div>
                <div className="flex items-start space-x-2.5 pt-1">
                  <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold flex-shrink-0 mt-0.5">
                    2
                  </span>
                  <span>
                    메뉴에서 <strong className="text-blue-600">[앱 설치]</strong> 또는{" "}
                    <strong className="text-blue-600">[홈 화면에 추가]</strong>를 선택하면 바탕화면에
                    앱이 생성됩니다!
                  </span>
                </div>
              </div>
            </div>
          ) : (
            /* 7. PC 브라우저 (수동 설치 안내) */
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
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-sm font-medium rounded-xl transition-colors shadow-sm cursor-pointer"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
};
