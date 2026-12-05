"use client";

import { useUserRole, UserRole } from "./UserRoleProvider";
import React, { useState, useEffect, useRef } from "react";
import { X, Navigation, MapPin, Save, Key, Sparkles, Eye, EyeOff, FolderDown, CheckCircle2, AlertCircle, Info, LocateFixed, Loader2, Gift, Clock, Copy, Check, Smartphone } from "lucide-react";
import type { QrImportConfig } from "@/lib/qrSync";
import {
  normalizeGeminiApiKey,
  isValidGeminiApiKey,
  isValidTmapApiKey,
} from "@/lib/traffic";
import {
  useModalEscape,
} from "@/lib/useModalEscape";
import { useBackdropClose } from "@/lib/useBackdropClose";
import { checkIsMobileDevice } from "@/lib/utils";

export type SettingsAlertMode = "onboarding" | "expired" | null;

export interface TrialStatusInfo {
  firstLoginAt: string;
  expiresAt: string | null;
  isTrialActive: boolean;
  isTrialExpired: boolean;
  remainingDays: number;
  remainingHours: number;
  hasCustomTmapKey: boolean;
  hasCustomGeminiKey: boolean;
  trialToken?: string;
}

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportConfig: (data: QrImportConfig) => void;
  originAddress: string;
  tmapApiKey?: string;
  geminiApiKey?: string;
  alertMode?: SettingsAlertMode;
  trialStatus?: TrialStatusInfo | null;
  onSaveOriginAddress: (
    baseAddress: string,
    tempAddress: string,
    isTodayOnly: boolean,
    tmapKey?: string,
    geminiKey?: string,
    explicitDeleteGemini?: boolean
  ) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  originAddress,
  tmapApiKey = "",
  geminiApiKey = "",
  alertMode = null,
  trialStatus = null,
  onSaveOriginAddress,
  onImportConfig,
}) => {
  // 🏠 기본 출발지 & 📍 오늘 하루 임시 출발지 분리 관리
  const { role, setRole, roleText } = useUserRole();
  const settingsEditedRef = useRef(false);
  useEffect(() => { if (isOpen) settingsEditedRef.current = false; }, [isOpen]);
  const [draftRole, setDraftRole] = useState<UserRole>(role);
  useEffect(() => { if (isOpen) setDraftRole(role); }, [isOpen, role]);
  const [baseAddress, setBaseAddress] = useState(originAddress);
  const [localTrialStatus, setLocalTrialStatus] = useState<TrialStatusInfo | null>(trialStatus);
  const baseAddressInputRef = useRef<HTMLInputElement>(null);
  const [tempAddress, setTempAddress] = useState("");
  const [isTodayOnly, setIsTodayOnly] = useState(false);
  const [isBaseAddressValid, setIsBaseAddressValid] = useState<boolean | null>(true);
  const [baseAddressError, setBaseAddressError] = useState("");
  const [isValidatingBaseAddress, setIsValidatingBaseAddress] = useState(false);
  const [isTempAddressValid, setIsTempAddressValid] = useState<boolean | null>(true);
  const [tempAddressError, setTempAddressError] = useState("");
  const [isValidatingTempAddress, setIsValidatingTempAddress] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState("");
  const [isMobileDevice, setIsMobileDevice] = useState<boolean>(() => checkIsMobileDevice());

  // 모바일/스마트폰 디바이스 감지 (GPS가 탑재된 모바일 기기에서만 '현재위치로 등록' 제공)
  useEffect(() => {
    const handleDeviceChange = () => {
      setIsMobileDevice(checkIsMobileDevice());
    };
    handleDeviceChange();
    window.addEventListener("resize", handleDeviceChange);
    return () => window.removeEventListener("resize", handleDeviceChange);
  }, []);
  const [tmapKey, setTmapKey] = useState(tmapApiKey);
  const [showTmapKey, setShowTmapKey] = useState(false);
  const [geminiKey, setGeminiKey] = useState(geminiApiKey);
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [editingTmapKey, setEditingTmapKey] = useState(false);
  const [editingGeminiKey, setEditingGeminiKey] = useState(false);
  const [explicitDeleteGemini, setExplicitDeleteGemini] = useState(false);
  const [isTransferChoiceOpen, setIsTransferChoiceOpen] = useState(false);
  const [isTransferring, setIsTransferring] = useState(false);
  const [transferDialog, setTransferDialog] = useState<
    | null
    | { type: "redeem" }
    | { type: "created"; code: string }
    | { type: "success"; title: string; message: string }
    | { type: "error"; title: string; message: string }
  >(null);
  const [transferCodeInput, setTransferCodeInput] = useState("");
  const [transferError, setTransferError] = useState("");
  const [isCodeCopied, setIsCodeCopied] = useState(false);
  const transferCodeInputRef = useRef<HTMLInputElement>(null);
  const [btnNotice, setBtnNotice] = useState<{
    text: string;
    type: "info" | "success" | "error";
  } | null>(null);
  const [isBtnTextFading, setIsBtnTextFading] = useState(false);
  const btnFadeTimerRef = useRef<NodeJS.Timeout | null>(null);
  const btnResetTimerRef = useRef<NodeJS.Timeout | null>(null);

  // 버튼 내부 텍스트를 페이드아웃 -> 교체 페이드인 -> 2.2초 후 원래 텍스트로 복귀시키는 헬퍼
  const triggerBtnNotice = (text: string, type: "info" | "success" | "error") => {
    if (btnFadeTimerRef.current) clearTimeout(btnFadeTimerRef.current);
    if (btnResetTimerRef.current) clearTimeout(btnResetTimerRef.current);

    // 1단계: 기존 텍스트 페이드아웃 (150ms)
    setIsBtnTextFading(true);
    btnFadeTimerRef.current = setTimeout(() => {
      setBtnNotice({ text, type });
      setIsBtnTextFading(false); // 새 안내 문구 페이드인

      // 2단계: 2.2초 동안 선명하게 유지 후 원래 텍스트로 페이드 복구
      btnFadeTimerRef.current = setTimeout(() => {
        setIsBtnTextFading(true); // 페이드아웃 시작
        btnResetTimerRef.current = setTimeout(() => {
          setBtnNotice(null); // 원래 기본 버튼 문구로 복원
          setIsBtnTextFading(false); // 기본 문구 페이드인
        }, 200);
      }, 2200);
    }, 150);
  };

  useEffect(() => {
    setTmapKey(tmapApiKey);
    setShowTmapKey(false);
    setIsTransferChoiceOpen(false);
    setTransferDialog(null);
    setTransferCodeInput("");
    setTransferError("");
    setIsCodeCopied(false);
    setEditingTmapKey(false);
    setEditingGeminiKey(false);
    setGeminiKey(geminiApiKey);
    setShowGeminiKey(false);
    setExplicitDeleteGemini(false);
    setLocalTrialStatus(trialStatus);
    setBtnNotice(null);
    setIsBtnTextFading(false);
    setLocationError("");

    if (typeof window !== "undefined") {
      const savedBase = localStorage.getItem("user_origin_address_base") || localStorage.getItem("user_origin_address") || originAddress;
      if (alertMode === "onboarding" && (!savedBase || savedBase === "서울시청")) {
        setBaseAddress("");
      } else {
        setBaseAddress(savedBase || "서울시청");
      }
      const tempDate = localStorage.getItem("user_origin_address_temp_date");
      const tempOrigin = localStorage.getItem("user_origin_address_temp");
      const todayStr = new Date().toLocaleDateString("en-CA");
      if (tempDate === todayStr && tempOrigin) {
        setTempAddress(tempOrigin);
        setIsTodayOnly(true);
      } else {
        setTempAddress("");
        setIsTodayOnly(false);
      }
    }
    if (btnFadeTimerRef.current) clearTimeout(btnFadeTimerRef.current);
    if (btnResetTimerRef.current) clearTimeout(btnResetTimerRef.current);

    // 💡 모달이 열렸을 때 내 PC/Vercel 저장소(/api/settings/user-config)에서 최신 설정 및 3일 체험 상태 동기화
    if (isOpen) {
      if (alertMode === "onboarding") {
        setTimeout(() => {
          baseAddressInputRef.current?.focus();
        }, 180);
      }
      fetch("/api/settings/user-config", { cache: "no-store" })
        .then((res) => res.json())
        .then((data) => {
          if (data?.trialStatus) {
            setLocalTrialStatus(data.trialStatus);
          }
          if (data?.success && data?.config) {
            const cfg = data.config;
            if (cfg.geminiApiKey) {
              setGeminiKey((prev) => prev || normalizeGeminiApiKey(cfg.geminiApiKey));
            }
            if (cfg.originAddress) {
              setBaseAddress((prev) => (!prev || prev === "서울시청" ? cfg.originAddress : prev));
            }
            if (cfg.tmapApiKey) {
              setTmapKey((prev) => prev || cfg.tmapApiKey);
            }
            const todayStr = new Date().toLocaleDateString("en-CA");
            if (cfg.tempOriginDate === todayStr && cfg.tempOriginAddress) {
              setTempAddress(cfg.tempOriginAddress);
              setIsTodayOnly(true);
            }
          }
        })
        .catch(() => {});
    }
  }, [originAddress, tmapApiKey, geminiApiKey, isOpen, alertMode, trialStatus]);

  // 1. 기본주소 유효성 T맵 API 검증
  const validateBaseAddressAsync = async (addrToValidate: string, signal: AbortSignal) => {
    const trimmed = addrToValidate.trim();
    if (!trimmed) {
      setIsBaseAddressValid(null);
      setIsValidatingBaseAddress(false);
      return;
    }

    setIsValidatingBaseAddress(true);
    try {
      const res = await fetch("/api/traffic/validate-address", {
        signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address: trimmed,
          tmapApiKey: tmapKey.trim(),
        }),
      });
      const data = await res.json();
      if (signal.aborted) return;
      setIsBaseAddressValid(Boolean(data?.valid));
      setBaseAddressError(data?.message || "주소 확인에 실패했습니다. 잠시 후 다시 시도해 주세요.");
    } catch {
      if (signal.aborted) return;
      setIsBaseAddressValid(false);
      setBaseAddressError("주소 검증 서버에 연결하지 못했거나 응답을 읽지 못했습니다. 네트워크 상태를 확인한 후 다시 시도해 주세요.");
    } finally {
      if (!signal.aborted) setIsValidatingBaseAddress(false);
    }
  };

  // 2. 임시주소 유효성 T맵 API 검증
  const validateTempAddressAsync = async (addrToValidate: string, signal: AbortSignal) => {
    const trimmed = addrToValidate.trim();
    if (!trimmed) {
      setIsTempAddressValid(null);
      setIsValidatingTempAddress(false);
      return;
    }

    setIsValidatingTempAddress(true);
    try {
      const res = await fetch("/api/traffic/validate-address", {
        signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address: trimmed,
          tmapApiKey: tmapKey.trim(),
        }),
      });
      const data = await res.json();
      if (signal.aborted) return;
      setIsTempAddressValid(Boolean(data?.valid));
      setTempAddressError(data?.message || "주소 확인에 실패했습니다. 잠시 후 다시 시도해 주세요.");
    } catch {
      if (signal.aborted) return;
      setIsTempAddressValid(false);
      setTempAddressError("주소 검증 서버에 연결하지 못했거나 응답을 읽지 못했습니다. 네트워크 상태를 확인한 후 다시 시도해 주세요.");
    } finally {
      if (!signal.aborted) setIsValidatingTempAddress(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;

    setIsValidatingBaseAddress(false);
    setIsBaseAddressValid(null);
    const trimmed = baseAddress.trim();
    if (!trimmed) {
      setIsBaseAddressValid(null);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      validateBaseAddressAsync(trimmed, controller.signal);
    }, 300);

    return () => { clearTimeout(timer); controller.abort(); };
  }, [baseAddress, tmapKey, isOpen]);

  useEffect(() => {
    if (!isOpen || !isTodayOnly) return;

    setIsValidatingTempAddress(false);
    setIsTempAddressValid(null);
    const trimmed = tempAddress.trim();
    if (!trimmed) {
      setIsTempAddressValid(null);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      validateTempAddressAsync(trimmed, controller.signal);
    }, 300);

    return () => { clearTimeout(timer); controller.abort(); };
  }, [tempAddress, isTodayOnly, tmapKey, isOpen]);

  // 현재 브라우저 GPS 위치를 가져와 오늘 하루 출발지로 등록
  const handleRegisterCurrentLocation = () => {
    settingsEditedRef.current = true;
    if (typeof window === "undefined" || !navigator.geolocation) {
      setLocationError("이 브라우저에서는 위치 정보(GPS)를 지원하지 않습니다.");
      return;
    }

    setIsLocating(true);
    setLocationError("");

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const lat = pos.coords.latitude;
          const lon = pos.coords.longitude;

          const res = await fetch("/api/traffic/reverse-geocoding", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              lat,
              lon,
              tmapApiKey: tmapKey.trim(),
            }),
          });

          if (!res.ok) {
            let errorMsg = `서버 응답 오류 (HTTP ${res.status})`;
            try {
              const errData = await res.json();
              if (errData?.message) errorMsg = errData.message;
            } catch {}
            setLocationError(errorMsg);
            return;
          }

          const data = await res.json();
          if (data?.success && data.fullAddress) {
            setTempAddress(data.fullAddress);
            setIsTodayOnly(true);
            setLocationError("");
          } else {
            setLocationError(data?.message || "현재 위치의 도로명 주소를 확인하지 못했습니다.");
          }
        } catch {
          setLocationError("위치 정보를 주소로 변환하는 중 통신 오류가 발생했습니다.");
        } finally {
          setIsLocating(false);
        }
      },
      (err) => {
        setIsLocating(false);
        if (err.code === err.PERMISSION_DENIED) {
          setLocationError("위치 권한이 차단되어 있습니다. 브라우저 주소창 설정에서 위치 권한을 허용해 주세요.");
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setLocationError("현재 위치 정보를 확인할 수 없습니다.");
        } else if (err.code === err.TIMEOUT) {
          setLocationError("위치 확인 요청 시간이 초과되었습니다.");
        } else {
          setLocationError("위치 정보를 가져오는 중 오류가 발생했습니다.");
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 60000,
      }
    );
  };

  // 내 기기(브라우저) 및 캐시에서 저장된 기본정보 읽어와 입력칸에 채워넣기
  const handleLoadFromDevice = async () => {
    settingsEditedRef.current = true;
    try {
      setLocationError("");
      // 1. 브라우저 로컬 저장소 우선 확인
      const localOrigin =
        typeof window !== "undefined"
          ? localStorage.getItem("user_origin_address_base") || localStorage.getItem("user_origin_address") || ""
          : "";
      const localTmap = typeof window !== "undefined" ? localStorage.getItem("tmap_api_key") || "" : "";
      const localGemini = typeof window !== "undefined" ? localStorage.getItem("GEMINI_API_KEY") || "" : "";
      const localTempOrigin = typeof window !== "undefined" ? localStorage.getItem("user_origin_address_temp") || "" : "";
      const localTempDate = typeof window !== "undefined" ? localStorage.getItem("user_origin_address_temp_date") || "" : "";
      const todayStr = new Date().toLocaleDateString("en-CA");
      const hasValidTempOrigin = Boolean(localTempDate === todayStr && localTempOrigin);

      let found = false;
      if (localOrigin) {
        setBaseAddress(localOrigin);
        found = true;
      }
      if (hasValidTempOrigin) {
        setTempAddress(localTempOrigin);
        setIsTodayOnly(true);
      }
      if (localTmap) {
        setTmapKey(localTmap);
        found = true;
      }
      if (localGemini) {
        setGeminiKey(normalizeGeminiApiKey(localGemini));
        setExplicitDeleteGemini(false);
        found = true;
      }

      // 2. 만약 로컬에 비어있는 항목이 있다면 서버 캐시도 보조로 조회
      if (!localOrigin || !localTmap || !localGemini) {
        try {
          const res = await fetch("/api/settings/user-config", { cache: "no-store" });
          const data = await res.json();
          if (data?.success && data?.config) {
            const cfg = data.config;
            if (!localOrigin && cfg.originAddress) {
              setBaseAddress(cfg.originAddress);
              found = true;
            }
            if (!localTmap && cfg.tmapApiKey) {
              setTmapKey(cfg.tmapApiKey);
              found = true;
            }
            if (!localGemini && cfg.geminiApiKey) {
              setGeminiKey(normalizeGeminiApiKey(cfg.geminiApiKey));
              setExplicitDeleteGemini(false);
              found = true;
            }
          }
        } catch {}
      }

      if (found) {
        triggerBtnNotice("기기 정보로 채웠습니다!", "success");
      } else {
        triggerBtnNotice("저장된 정보를 찾을 수 없습니다", "error");
      }
    } catch {
      triggerBtnNotice("정보를 불러오지 못했습니다", "error");
    }
  };

  useEffect(() => {
    if (transferDialog?.type === "redeem") {
      const timer = setTimeout(() => transferCodeInputRef.current?.focus(), 60);
      return () => clearTimeout(timer);
    }
  }, [transferDialog]);

  const handleNumericTransfer = async (action: "create" | "redeem", submittedCode?: string) => {
    if (isTransferring) return;

    if (action === "redeem" && submittedCode === undefined) {
      setIsTransferChoiceOpen(false);
      setTransferCodeInput("");
      setTransferError("");
      setTransferDialog({ type: "redeem" });
      return;
    }

    const cleanedCode = (submittedCode || "").replace(/\D/g, "").trim();
    if (action === "redeem" && cleanedCode.length !== 6) {
      setTransferError("6자리 숫자 코드를 정확히 입력해 주세요.");
      return;
    }

    setIsTransferChoiceOpen(false);
    setTransferError("");
    setIsTransferring(true);
    try {
      const response = await fetch("/api/settings/transfer-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "redeem"
            ? { action, code: cleanedCode }
            : { action, config: { originAddress: baseAddress, tmapApiKey: tmapKey, geminiApiKey: geminiKey } }
        ),
      });
      const data = await response.json();
      if (!response.ok) {
        const errMsg = data.error || (action === "redeem" ? "코드를 확인해 주세요." : "코드 생성에 실패했습니다.");
        if (action === "redeem") {
          setTransferError(errMsg);
        } else {
          setTransferDialog({ type: "error", title: "코드 발급 실패", message: errMsg });
        }
        return;
      }
      if (action === "redeem") {
        onImportConfig(data.config);
        setTransferCodeInput("");
        setTransferDialog({
          type: "success",
          title: "기본정보 가져오기 완료",
          message: "다른 기기의 출발지 주소와 API 키 정보를 성공적으로 불러왔습니다.",
        });
      } else {
        setIsCodeCopied(false);
        setTransferDialog({ type: "created", code: String(data.code || "") });
      }
    } catch {
      if (action === "redeem") {
        setTransferError("서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.");
      } else {
        setTransferDialog({
          type: "error",
          title: "연결 오류",
          message: "연결하지 못했습니다. 잠시 후 다시 시도해 주세요.",
        });
      }
    } finally {
      setIsTransferring(false);
    }
  };

  const handleCopyTransferCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setIsCodeCopied(true);
      setTimeout(() => setIsCodeCopied(false), 2000);
    } catch {
      // 클립보드 권한이 없는 경우 무시
    }
  };

  useModalEscape(Boolean(transferDialog), () => {
    if (!isTransferring) setTransferDialog(null);
  }, 50);
  useModalEscape(isOpen && !transferDialog, onClose, 30);
  const { backdropProps, contentProps } = useBackdropClose(onClose);

  if (!isOpen) return null;

  const effectiveTrial = localTrialStatus || trialStatus;
  // 표시용 마스크는 저장하거나 API 요청에 전달하지 않습니다.
  const usingSharedTmap = !tmapKey.trim() && Boolean(effectiveTrial?.isTrialActive) && !editingTmapKey;
  const usingSharedGemini = !geminiKey.trim() && Boolean(effectiveTrial?.isTrialActive) && !editingGeminiKey;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    // A role-only save must never rewrite addresses, API keys or temporary settings.
    if (!settingsEditedRef.current) {
      setRole(draftRole);
      onClose();
      return;
    }
    if (!isTodayOnly && !baseAddress.trim()) {
      triggerBtnNotice("출발지 주소를 먼저 입력해 주세요!", "error");
      baseAddressInputRef.current?.focus();
      return;
    }
    const cleanedGeminiKey = normalizeGeminiApiKey(geminiKey);
    setGeminiKey(cleanedGeminiKey);
    setRole(draftRole);
    onSaveOriginAddress(
      baseAddress.trim(),
      tempAddress.trim(),
      isTodayOnly,
      tmapKey.trim(),
      cleanedGeminiKey,
      explicitDeleteGemini
    );
  };

  return (
    <div
      {...backdropProps}
      className="fixed inset-0 z-[70] flex items-start justify-center p-3 sm:p-4 pt-6 sm:pt-10 md:pt-12 bg-black/25 overflow-y-auto overscroll-contain cursor-pointer"
    >
      <div
        {...contentProps}
        className="relative w-full max-w-lg sm:max-w-xl max-h-[86dvh] sm:max-h-[88vh] flex flex-col bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden cursor-default"
      >
        {/* 헤더 (상단 고정: 제목 좌측, 숫자코드 연동 버튼 우측 배치) */}
        <div className="px-4 sm:px-6 py-3 sm:py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center space-x-2 shrink-0">
            <Navigation className="w-5 h-5 text-blue-600 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-slate-900 whitespace-nowrap">
              사용자 기본정보 설정
            </h2>
            {alertMode === "onboarding" && (
              <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 border border-blue-200 text-[11px] font-bold whitespace-nowrap">
                초기 설정
              </span>
            )}
            {alertMode === "expired" && (
              <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold whitespace-nowrap">
                기본 키 만료
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 ml-auto">
            <button type="button" onClick={() => setIsTransferChoiceOpen((open) => !open)}
              disabled={isTransferring}
              aria-expanded={isTransferChoiceOpen}
              aria-controls="numeric-transfer-choice" className="h-8 inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-white px-2.5 text-xs font-bold text-indigo-700 hover:bg-indigo-50 whitespace-nowrap">
              <Key className="h-3.5 w-3.5" /><span>숫자코드로 기본설정 연동하기</span>
            </button>

            <button
              onClick={onClose}
              className="p-1.5 rounded-full hover:bg-slate-200 text-slate-500 transition-colors shrink-0"
              aria-label="닫기"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {isTransferChoiceOpen && (
          <div id="numeric-transfer-choice" role="group" aria-label="기본설정 연동 방식 선택"
            className="px-4 sm:px-6 py-3 border-b border-slate-200 bg-indigo-50/50 shrink-0">
            <p className="text-xs text-slate-600 mb-2">기본설정을 다른 기기로 보내거나 숫자코드로 가져오세요.</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => handleNumericTransfer("create")} disabled={isTransferring}
                className="flex-1 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
                보내기
              </button>
              <button type="button" onClick={() => handleNumericTransfer("redeem")} disabled={isTransferring}
                className="flex-1 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50">
                받기
              </button>
            </div>
          </div>
        )}

        {/* 폼 (내부 본문 스크롤 + 하단 버튼 고정) */}
        <form onSubmit={handleSave} onChangeCapture={(e) => {
          const target = e.target as HTMLInputElement;
          if (target.name !== "userRole") settingsEditedRef.current = true;
        }} className="flex flex-col flex-1 min-h-0 overflow-hidden text-sm">
          <div
            className="p-5 sm:p-6 space-y-4 overflow-y-auto overscroll-contain touch-pan-y flex-1 min-h-0"
            style={{ WebkitOverflowScrolling: "touch" }}
          >
          {/* 🔔 1. 신규 로그인 온보딩 알림 배너 */}
          {alertMode === "onboarding" && (
            <div className="p-3.5 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-500/15 space-y-2">
              <div className="flex items-start gap-2">
                <Gift className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-xs sm:text-sm font-extrabold leading-snug">
                    환영합니다! &apos;사용자 기본정보&apos;를 입력해 주세요.
                  </p>
                  <p className="text-[11px] sm:text-xs text-blue-100 leading-relaxed">
                    • <strong className="text-white">출발지 주소</strong>{roleText("를 입력하시면 강의 장소까지의 실시간 출발시간을 자동 계산합니다. ")}</p>
                  <p className="text-[11px] sm:text-xs text-blue-100 leading-relaxed">
                    • <strong className="text-amber-200">티맵 API &amp; 제미나이 API</strong>는 <strong className="text-white underline underline-offset-2">기간 제한 없이 기본 제공 키가 자동 적용</strong>됩니다. 사용자별 하루 티맵 50회·Gemini 50회까지 이용 가능합니다.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* ⏰ 2. 3일 경과 후 API 키 만료 알림 배너 */}
          {(alertMode === "expired" || (effectiveTrial?.isTrialExpired && (!tmapKey.trim() || !geminiKey.trim()))) && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border-2 border-rose-300 text-rose-900 shadow-xs space-y-1.5">
              <div className="flex items-start gap-2">
                <Clock className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-xs sm:text-sm font-extrabold text-rose-800 leading-snug">
                    공용 API 키 이용 상태를 확인해 주세요.
                  </p>
                  <p className="text-[11px] sm:text-xs text-rose-700 leading-relaxed">
                    공용 키는 기간 제한 없이 사용자별 하루 50회씩 제공됩니다. 실시간 길찾기와 AI 일정 자동 등록을 계속 사용하시려면 아래에서 <strong>본인의 무료 API 키</strong>를 입력해 주세요.
                  </p>
                </div>
              </div>
            </div>
          )}

          <fieldset className="rounded-xl border border-blue-200 bg-blue-50 p-4 mb-4">
            <legend className="px-1 font-bold text-slate-800">사용자 신분</legend>
            <div className="flex gap-3">
              {([{ value: "lecturer", label: "강사" }, { value: "socialWorker", label: "복지사" }] as const).map((option) => (
                <label key={option.value} className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-blue-200 bg-white p-3 cursor-pointer">
                  <input type="radio" name="userRole" value={option.value} checked={draftRole === option.value} onChange={() => setDraftRole(option.value)} />
                  <span className="font-semibold">{roleText((option.label) || "")}</span>
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs text-slate-600">신분을 변경해도 저장된 출발지 주소와 API 키는 그대로 유지됩니다.</p>
          </fieldset>

          {/* 📂 상단 안내 영역: 기기별 맞춤 보관 원칙 및 동기화 팁 */}
          <div className="flex flex-col gap-2 pt-0.5 pb-1 text-center">
            <div className="leading-snug">
              <p className="text-sm font-bold text-slate-800 tracking-tight">
                {isMobileDevice
                  ? "입력하신 정보는 이 스마트폰에만 안전하게 보관됩니다."
                  : "입력하신 정보는 PC 브라우저에만 안전하게 보관됩니다."}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                상단 ‘숫자코드로 기본설정 연동하기’에서 다른 기기로 설정을 보내거나 가져올 수 있습니다.
              </p>
            </div>
            
            <button
              type="button"
              onClick={handleLoadFromDevice}
              className="w-full h-9 inline-flex items-center justify-center gap-1.5 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold shadow-xs active:scale-[0.99] transition-all cursor-pointer"
              title="기기(브라우저)에 저장된 기본정보 불러오기"
            >
              <span
                className={`inline-flex items-center justify-center gap-1.5 transition-opacity duration-200 ease-in-out ${
                  isBtnTextFading ? "opacity-0" : "opacity-100"
                }`}
              >
                {btnNotice ? (
                  <>
                    {btnNotice.type === "info" && <Info className="w-3.5 h-3.5 text-blue-500 shrink-0" />}
                    {btnNotice.type === "success" && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                    {btnNotice.type === "error" && <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />}
                    <span className={`truncate ${btnNotice.type === "error" ? "text-rose-600 font-bold" : "text-emerald-700 font-bold"}`}>
                      {roleText((btnNotice.text) || "")}
                    </span>
                  </>
                ) : (
                  <>
                    <FolderDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span>기기에 저장된 정보로 채우기</span>
                  </>
                )}
              </span>
            </button>
          </div>

          {/* 📍 출발지 주소 설정 카드 (기본 출발지 vs 임시 출발지 상호 배타적 대칭 구조) */}
          <div className="p-3 sm:p-3.5 rounded-2xl border border-blue-200 bg-blue-100/60 space-y-2.5">
            {/* 1. 기본 출발지 (위쪽 박스: 비활성 시 박스 내 어디를 클릭해도 활성화) */}
            <div
              onClick={() => {
                settingsEditedRef.current = true;
                if (isTodayOnly) {
                  setIsTodayOnly(false);
                  setLocationError("");
                }
              }}
              className={`p-3 rounded-xl transition-all duration-200 space-y-2 ${
                !isTodayOnly
                  ? "bg-white/95 shadow-xs border border-blue-300 ring-1 ring-blue-500/15"
                  : "bg-blue-50/30 border border-transparent opacity-50 cursor-pointer hover:bg-blue-100/60 hover:opacity-75"
              }`}
            >
              <label
                onClick={(e) => {
                  settingsEditedRef.current = true;
                  e.stopPropagation();
                  setIsTodayOnly(false);
                  setLocationError("");
                }}
                className="flex items-center justify-between gap-1.5 cursor-pointer select-none"
              >
                <div className="flex items-center space-x-1.5 min-w-0">
                  <MapPin
                    className={`w-4 h-4 shrink-0 transition-colors ${
                      !isTodayOnly ? "text-blue-600" : "text-slate-400"
                    }`}
                  />
                  <span
                    className={`truncate text-xs sm:text-sm font-bold transition-colors ${
                      !isTodayOnly ? "text-slate-900" : "text-slate-500"
                    }`}
                  >
                    출발지 <span className={!isTodayOnly ? "text-blue-600 font-extrabold" : ""}>주소</span>
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md border text-[10px] sm:text-[11px] font-bold select-none pointer-events-none shadow-2xs transition-colors shrink-0 ${
                      !isTodayOnly
                        ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                        : "bg-slate-100 text-slate-400 border-slate-200"
                    }`}
                  >
                    기본주소
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={!isTodayOnly}
                  onChange={() => {}}
                  className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer shrink-0"
                />
              </label>

              <div className="relative min-w-0">
                <input
                  ref={baseAddressInputRef}
                  type="text"
                  value={baseAddress}
                  onChange={(e) => {
                    setBaseAddress(e.target.value);
                    setIsBaseAddressValid(null);
                  }}
                  readOnly={isTodayOnly}
                  tabIndex={isTodayOnly ? -1 : 0}
                  placeholder="예: 경기도 화성시 동탄구 동탄대로 706"
                  className={`w-full min-w-0 px-3 py-2 border rounded-xl text-xs sm:text-sm transition-all ${
                    !isTodayOnly
                      ? "border-slate-300 bg-white text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                      : "border-slate-200/80 bg-slate-100/80 text-slate-400 pointer-events-none select-none"
                  }`}
                />
              </div>

              {/* 기본주소 유효성 검사 문구 (활성화 시 표시) */}
              {!isTodayOnly && baseAddress.trim() && (
                <div>
                  {isValidatingBaseAddress ? (
                    <div className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px] font-medium text-slate-500 flex items-center gap-1.5 animate-pulse">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400 shrink-0" />
                      <span>주소 유효성을 확인하는 중...</span>
                    </div>
                  ) : isBaseAddressValid === true ? (
                    <div className="w-full px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200/80 text-[11px] font-semibold text-emerald-700 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>유효한 형식의 주소가 인식되었습니다.</span>
                    </div>
                  ) : isBaseAddressValid === false ? (
                    <div className="w-full px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200/80 text-[11px] font-semibold text-amber-700 flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>{baseAddressError}</span>
                    </div>
                  ) : null}
                </div>
              )}
            </div>

            {/* 2. 임시 출발지 (아래쪽 박스: 비활성 시 박스 내 어디를 클릭해도 활성화) */}
            <div
              onClick={() => {
                settingsEditedRef.current = true;
                if (!isTodayOnly) {
                  setIsTodayOnly(true);
                  if (!tempAddress.trim()) {
                    setTempAddress(baseAddress || "");
                  }
                  setLocationError("");
                }
              }}
              className={`p-3 rounded-xl transition-all duration-200 space-y-2 ${
                isTodayOnly
                  ? "bg-white/95 shadow-xs border border-blue-300 ring-1 ring-blue-500/15"
                  : "bg-blue-50/30 border border-transparent opacity-50 cursor-pointer hover:bg-blue-100/60 hover:opacity-75"
              }`}
            >
              <label
                onClick={(e) => {
                  settingsEditedRef.current = true;
                  e.stopPropagation();
                  const next = !isTodayOnly;
                  setIsTodayOnly(next);
                  if (next && !tempAddress.trim()) {
                    setTempAddress(baseAddress || "");
                  }
                  setLocationError("");
                }}
                className="flex items-center justify-between gap-1.5 cursor-pointer select-none"
              >
                <div className="flex items-center space-x-1.5 min-w-0">
                  <MapPin
                    className={`w-4 h-4 shrink-0 transition-colors ${
                      isTodayOnly ? "text-blue-600" : "text-slate-400"
                    }`}
                  />
                  <span
                    className={`truncate text-xs sm:text-sm font-bold transition-colors ${
                      isTodayOnly ? "text-slate-900" : "text-slate-500"
                    }`}
                  >
                    임시 출발지 <span className={isTodayOnly ? "text-blue-600 font-extrabold" : ""}>주소</span>
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={isTodayOnly}
                  onChange={() => {}}
                  className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer shrink-0"
                />
              </label>

              <div className="relative flex items-center min-w-0">
                <input
                  type="text"
                  value={tempAddress}
                  onChange={(e) => {
                    setTempAddress(e.target.value);
                    setLocationError("");
                    setIsTempAddressValid(null);
                  }}
                  readOnly={!isTodayOnly}
                  tabIndex={!isTodayOnly ? -1 : 0}
                  placeholder="임시 출발지 주소 입력 (예: 대전역)"
                  className={`w-full min-w-0 pl-3 ${
                    isMobileDevice && isTodayOnly ? "pr-[132px]" : "pr-3"
                  } py-2 border rounded-xl text-xs sm:text-sm font-medium transition-all ${
                    isTodayOnly
                      ? "border-blue-300 bg-white text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                      : "border-slate-200/80 bg-slate-100/80 text-slate-400 pointer-events-none select-none"
                  }`}
                />
                {isMobileDevice && isTodayOnly && (
                  <button
                    type="button"
                    onClick={(e) => {
                      settingsEditedRef.current = true;
                      e.stopPropagation();
                      handleRegisterCurrentLocation();
                    }}
                    disabled={isLocating}
                    className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 active:scale-95 text-white text-[11px] font-bold shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap transition-all"
                    title="현재 스마트폰 GPS 위치를 임시 출발지로 입력"
                  >
                    {isLocating ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span>확인 중...</span>
                      </>
                    ) : (
                      <>
                        <Navigation className="w-3.5 h-3.5 shrink-0" />
                        <span>현재위치 입력</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {/* 임시주소 유효성 검사 문구 (활성화 시 표시) */}
              {isTodayOnly && tempAddress.trim() && (
                <div>
                  {isValidatingTempAddress ? (
                    <div className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px] font-medium text-slate-500 flex items-center gap-1.5 animate-pulse">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400 shrink-0" />
                      <span>임시 주소 유효성을 확인하는 중...</span>
                    </div>
                  ) : isTempAddressValid === true ? (
                    <div className="w-full px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200/80 text-[11px] font-semibold text-emerald-700 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>유효한 형식의 임시 주소가 인식되었습니다.</span>
                    </div>
                  ) : isTempAddressValid === false ? (
                    <div className="w-full px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200/80 text-[11px] font-semibold text-amber-700 flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>{tempAddressError}</span>
                    </div>
                  ) : null}
                </div>
              )}

              {/* 안내 문구 */}
              <p
                className={`text-[11px] font-semibold leading-snug pt-0.5 transition-colors ${
                  isTodayOnly ? "text-rose-600" : "text-slate-400"
                }`}
              >
                {roleText("⏱️ 내일 강의까지만 적용되며, 이후 기본 출발지로 자동 복구됩니다. ")}</p>

              {isTodayOnly && locationError && (
                <p className="text-xs font-semibold text-rose-500 leading-snug pt-0.5">
                  {locationError}
                </p>
              )}
            </div>
          </div>

          {/* 🚗 1. T맵 설정 카드 */}
          <div className="p-3.5 rounded-2xl border border-blue-200 bg-blue-100/60 space-y-2">
            <label className="flex items-center justify-between gap-1.5 font-bold text-slate-700">
              <span className="flex items-center space-x-1.5 min-w-0">
                <Key className="w-4 h-4 text-blue-600 shrink-0" />
                <span className="truncate text-xs sm:text-sm">
                  T맵 <span className="text-blue-600 font-extrabold">API 키</span>
                </span>
                {!tmapKey.trim() && effectiveTrial?.isTrialActive && (
                  <span className="px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold shrink-0">
                    기간 제한 없음 · 하루 50회
                  </span>
                )}
                {!tmapKey.trim() && effectiveTrial?.isTrialExpired && (
                  <span className="px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-700 border border-rose-300 text-[10px] font-bold shrink-0">
                    ⏰ 기본 키 만료
                  </span>
                )}
              </span>
              <a
                href="https://openapi.sk.com/"
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-semibold text-blue-600 hover:underline shrink-0 whitespace-nowrap"
              >
                무료 키 발급 ↗
              </a>
            </label>
            <div className="relative">
              <input
                type={!usingSharedTmap && showTmapKey ? "text" : "password"}
                value={usingSharedTmap ? "shared-key-applied" : tmapKey}
                aria-label={usingSharedTmap ? "운영자 Tmap API 키 자동 적용 중. 클릭하여 본인 키 입력" : "Tmap API 키"}
                onFocus={() => setEditingTmapKey(true)}
                onBlur={() => setEditingTmapKey(false)}
                onChange={(e) => setTmapKey(e.target.value)}
                placeholder={
                  effectiveTrial?.isTrialActive
                    ? "공용 키 자동 적용 · 기간 제한 없음 · 하루 50회"
                    : effectiveTrial?.isTrialExpired
                    ? "본인의 무료 API 키 입력 (선택)"
                    : "SK Open API에서 발급받은 AppKey 입력"
                }
                className="w-full pl-3 pr-16 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none font-mono text-xs bg-white"
              />
              <div className="absolute inset-y-0 right-2 flex items-center gap-1">
                {tmapKey && (
                  <button
                    type="button"
                    onClick={() => { settingsEditedRef.current = true; setTmapKey(""); }}
                    className="p-1 text-slate-400 hover:text-slate-600 rounded"
                    title="키 입력값 지우기"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowTmapKey((prev) => !prev)}
                  className="p-1 text-slate-400 hover:text-slate-600 rounded"
                  title={showTmapKey ? "API 키 숨기기" : "API 키 표시하기"}
                >
                  {showTmapKey ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
            {tmapKey.trim() ? (
              <div>
                {isValidTmapApiKey(tmapKey) ? (
                  <div className="w-full px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200/80 text-[11px] font-semibold text-emerald-700 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>유효한 형식의 T맵 API 키({tmapKey.trim().length}자)가 인식되었습니다.</span>
                  </div>
                ) : (
                  <div className="w-full px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200/80 text-[11px] font-semibold text-amber-700 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>T맵 API 키 형식을 다시 확인해 주세요 (영문/숫자 조합, 현재 {tmapKey.trim().length}자).</span>
                  </div>
                )}
              </div>
            ) : effectiveTrial?.isTrialActive ? (
              <div className="w-full px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200/90 text-[11px] font-semibold text-emerald-800 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>
                  운영자 T맵 API 키가 자동 적용되어 있습니다. 별도 입력 없이 사용 가능합니다. 사용자별 하루 50회까지 이용 가능합니다.
                </span>
              </div>
            ) : effectiveTrial?.isTrialExpired ? (
              <div className="w-full px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-[11px] font-semibold text-rose-700 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                <span>
                  공용 키는 기간 제한 없이 하루 50회 제공됩니다. 본인 키도 입력할 수 있습니다.
                </span>
              </div>
            ) : null}
            
            <p className="text-xs text-slate-500 leading-relaxed pt-0.5">
              {roleText("위 API 키로 실시간 교통상황을 반영하여 강의 장소까지의 권장 출발시간(🚗)을 계산합니다. ")}<span className="text-slate-400"> (본인 키 미등록 시 공용 키로 기간 제한 없이 하루 50회까지 이용 가능합니다.)</span>
            </p>
          </div>

          {/* ✨ 2. Gemini AI 설정 카드 */}
          <div className="p-3.5 rounded-2xl border border-blue-200 bg-blue-100/60 space-y-2">
            <label className="flex items-center justify-between gap-1.5 font-bold text-slate-700">
              <span className="flex items-center space-x-1.5 min-w-0">
                <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
                <span className="text-xs sm:text-sm">
                  Gemini <span className="text-blue-600 font-extrabold">API 키</span>
                </span>
                {!geminiKey.trim() && effectiveTrial?.isTrialActive && (
                  <span className="px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold shrink-0">
                    기간 제한 없음 · 하루 50회
                  </span>
                )}
                {!geminiKey.trim() && effectiveTrial?.isTrialExpired && (
                  <span className="px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-700 border border-rose-300 text-[10px] font-bold shrink-0">
                    ⏰ 기본 키 만료
                  </span>
                )}
              </span>
              <a
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-semibold text-blue-600 hover:underline shrink-0 whitespace-nowrap"
              >
                무료 키 발급 ↗
              </a>
            </label>
            <div className="relative">
              <input
                type={!usingSharedGemini && showGeminiKey ? "text" : "password"}
                value={usingSharedGemini ? "shared-key-applied" : geminiKey}
                aria-label={usingSharedGemini ? "운영자 Gemini API 키 자동 적용 중. 클릭하여 본인 키 입력" : "Gemini API 키"}
                onFocus={() => setEditingGeminiKey(true)}
                onBlur={() => setEditingGeminiKey(false)}
                onChange={(e) => {
                  setGeminiKey(e.target.value);
                  setExplicitDeleteGemini(false);
                }}
                placeholder={
                  effectiveTrial?.isTrialActive
                    ? "공용 키 자동 적용 · 기간 제한 없음 · 하루 50회"
                    : effectiveTrial?.isTrialExpired
                    ? "본인의 무료 API 키 입력 (선택)"
                    : "AIzaSy... 또는 AQ... (미입력 시 로컬 OCR 엔진으로 작동)"
                }
                className="w-full pl-3 pr-16 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:outline-none font-mono text-xs bg-white"
              />
              <div className="absolute inset-y-0 right-2 flex items-center gap-1">
                {geminiKey && (
                  <button
                    type="button"
                    onClick={() => {
                      settingsEditedRef.current = true;
                      setGeminiKey("");
                      setExplicitDeleteGemini(true);
                    }}
                    className="p-1 text-slate-400 hover:text-slate-600 rounded"
                    title="키 입력값 지우기"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowGeminiKey((prev) => !prev)}
                  className="p-1 text-slate-400 hover:text-slate-600 rounded"
                  title={showGeminiKey ? "API 키 숨기기" : "API 키 표시하기"}
                >
                  {showGeminiKey ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
            {geminiKey.trim() ? (
              <div>
                {isValidGeminiApiKey(geminiKey) ? (
                  <div className="w-full px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200/80 text-[11px] font-semibold text-emerald-700 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="truncate">
                      유효한 형식의 Gemini API 키({normalizeGeminiApiKey(geminiKey).length}자)가 인식되었습니다.
                    </span>
                    {geminiKey.trim() !== normalizeGeminiApiKey(geminiKey) && (
                      <span className="text-[10px] text-emerald-600 font-normal shrink-0">
                        (저장 시 자동 정리)
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="w-full px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200/80 text-[11px] font-semibold text-amber-700 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>API 키 형식을 다시 확인해 주세요 (AIza... 또는 AQ... 시작, 현재 {geminiKey.trim().length}자).</span>
                  </div>
                )}
              </div>
            ) : effectiveTrial?.isTrialActive ? (
              <div className="w-full px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200/90 text-[11px] font-semibold text-emerald-800 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>
                  운영자 Gemini API 키가 자동 적용되어 있습니다. 별도 입력 없이 사용 가능합니다. 사용자별 하루 50회까지 이용 가능합니다.
                </span>
              </div>
            ) : effectiveTrial?.isTrialExpired ? (
              <div className="w-full px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-[11px] font-semibold text-rose-700 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                <span>
                  공용 키는 기간 제한 없이 하루 50회 제공됩니다. 본인 키도 입력할 수 있습니다.
                </span>
              </div>
            ) : null}
            
            <p className="text-xs text-slate-500 leading-relaxed pt-0.5">
              {roleText("위 API 키로 강의일정(text,이미지 등)을 분석하여 캘린더에 항목별로 자동 등록합니다. ")}<span className="text-slate-400"> (본인 키 미등록 시 공용 키로 기간 제한 없이 하루 50회까지 이용 가능합니다.)</span>
            </p>
          </div>
          </div>

          <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end space-x-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-200/70 rounded-xl transition-colors"
            >
              닫기
            </button>
            <button
              type="submit"
              className="flex items-center space-x-1 px-5 py-2 text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-md shadow-blue-500/20 active:scale-95 transition-all"
            >
              <Save className="w-4 h-4" />
              <span>저장</span>
            </button>
          </div>
        </form>
      </div>

      {/* 기기 간 숫자 코드 발급 / 입력 / 안내 커스텀 중앙 팝업 */}
      {transferDialog && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget && !isTransferring) {
              setTransferDialog(null);
            }
          }}
          className="fixed inset-0 z-[85] flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-xs animate-in fade-in duration-150 cursor-default"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border border-slate-200/90 overflow-hidden animate-in zoom-in-95 duration-150"
          >
            {/* 팝업 헤더 */}
            <div className="flex items-center justify-between px-4 py-3.5 bg-gradient-to-r from-indigo-600 via-blue-600 to-indigo-700 text-white">
              <div className="flex items-center gap-2 min-w-0">
                <div className="p-1.5 rounded-lg bg-white/15 border border-white/20 shrink-0">
                  <Smartphone className="w-4 h-4 text-amber-300" />
                </div>
                <h3 className="text-sm font-black tracking-tight truncate">
                  {transferDialog.type === "created"
                    ? "다른 기기 연결 코드"
                    : transferDialog.type === "redeem"
                    ? "숫자 코드 입력"
                    : transferDialog.title}
                </h3>
              </div>
              <button
                type="button"
                disabled={isTransferring}
                onClick={() => setTransferDialog(null)}
                className="p-1 rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-40"
                title="닫기 (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 팝업 본문 */}
            {transferDialog.type === "created" && (
              <>
                <div className="p-5 space-y-4 text-center">
                  <p className="text-xs sm:text-sm text-slate-600 font-medium">
                    다른 기기에서 아래 <strong className="text-slate-800">6자리 숫자 코드</strong>를 입력하세요.
                  </p>

                  <div className="rounded-2xl bg-indigo-50/80 border-2 border-indigo-200/90 px-4 py-4 flex flex-col items-center gap-2.5">
                    <div className="text-3xl sm:text-4xl font-black tracking-[0.28em] text-indigo-700 font-mono select-all pl-[0.28em]">
                      {transferDialog.code}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyTransferCode(transferDialog.code)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold border transition-all active:scale-95 ${
                        isCodeCopied
                          ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                          : "bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-100/70"
                      }`}
                    >
                      {isCodeCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>코드가 복사되었습니다</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>코드 복사</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="inline-flex items-center justify-center gap-1.5 text-xs text-slate-500 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2 w-full">
                    <Clock className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                    <span>5분 동안 한 번만 사용할 수 있습니다.</span>
                  </div>
                </div>

                <div className="px-5 py-3 bg-slate-50 border-t border-slate-200/80 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setTransferDialog(null)}
                    className="w-full sm:w-auto px-5 py-2 rounded-xl text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 shadow-sm active:scale-95 transition-all"
                  >
                    확인
                  </button>
                </div>
              </>
            )}

            {transferDialog.type === "redeem" && (
              <>
                <div className="p-5 space-y-3.5">
                  <p className="text-xs sm:text-sm text-slate-600 text-center font-medium">
                    다른 기기에서 발급받은 <strong className="text-slate-800">6자리 숫자 코드</strong>를 입력하세요.
                  </p>

                  <input
                    ref={transferCodeInputRef}
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={transferCodeInput}
                    disabled={isTransferring}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
                      setTransferCodeInput(digits);
                      if (transferError) setTransferError("");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleNumericTransfer("redeem", transferCodeInput);
                      }
                    }}
                    placeholder="000000"
                    className="w-full py-3.5 px-4 text-center text-2xl sm:text-3xl font-black tracking-[0.3em] font-mono text-slate-800 placeholder-slate-300 bg-slate-50 border-2 border-slate-200 rounded-2xl focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-100 focus:outline-none transition-all disabled:opacity-60"
                  />

                  {transferError && (
                    <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                      <span>{transferError}</span>
                    </div>
                  )}
                </div>

                <div className="px-5 py-3 bg-slate-50 border-t border-slate-200/80 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={isTransferring}
                    onClick={() => setTransferDialog(null)}
                    className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-600 hover:bg-slate-200/70 transition-colors disabled:opacity-40"
                  >
                    취소
                  </button>
                  <button
                    type="button"
                    disabled={isTransferring || transferCodeInput.length !== 6}
                    onClick={() => handleNumericTransfer("redeem", transferCodeInput)}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 shadow-sm active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isTransferring ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>확인 중...</span>
                      </>
                    ) : (
                      <span>가져오기</span>
                    )}
                  </button>
                </div>
              </>
            )}

            {(transferDialog.type === "success" || transferDialog.type === "error") && (
              <>
                <div className="p-5 flex flex-col items-center text-center gap-3">
                  <div
                    className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
                      transferDialog.type === "success"
                        ? "bg-emerald-50 text-emerald-600 border border-emerald-200"
                        : "bg-rose-50 text-rose-600 border border-rose-200"
                    }`}
                  >
                    {transferDialog.type === "success" ? (
                      <CheckCircle2 className="w-6 h-6" />
                    ) : (
                      <AlertCircle className="w-6 h-6" />
                    )}
                  </div>
                  <p className="text-xs sm:text-sm text-slate-700 font-semibold leading-relaxed">
                    {transferDialog.message}
                  </p>
                </div>

                <div className="px-5 py-3 bg-slate-50 border-t border-slate-200/80 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setTransferDialog(null)}
                    className="w-full sm:w-auto px-5 py-2 rounded-xl text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 shadow-sm active:scale-95 transition-all"
                  >
                    확인
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
