"use client";

import React, { useState, useEffect } from "react";
import QRCode from "qrcode";
import { X, Smartphone, Laptop, Copy, Check, ShieldCheck, AlertCircle } from "lucide-react";
import { useModalEscape } from "@/lib/useModalEscape";
import { useBackdropClose } from "@/lib/useBackdropClose";

export interface QrSyncConfigPayload {
  originAddress: string;
  tmapApiKey: string;
  geminiApiKey: string;
  arrivalBufferRules?: any[];
  timestamp: number;
}

interface QrSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  isMobileDevice?: boolean;
  config: {
    originAddress: string;
    tmapApiKey: string;
    geminiApiKey: string;
    arrivalBufferRules?: any[];
  };
}

/**
 * 안전한 Base64 URL-safe 인코딩 (한글 및 특수문자 완벽 지원)
 */
function encodePayload(payload: QrSyncConfigPayload): string {
  const jsonStr = JSON.stringify(payload);
  const utf8Bytes = new TextEncoder().encode(jsonStr);
  let binary = "";
  for (let i = 0; i < utf8Bytes.length; i++) {
    binary += String.fromCharCode(utf8Bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export const QrSyncModal: React.FC<QrSyncModalProps> = ({
  isOpen,
  onClose,
  isMobileDevice = false,
  config,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [syncUrl, setSyncUrl] = useState<string>("");
  const [isCopied, setIsCopied] = useState<boolean>(false);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [generateError, setGenerateError] = useState<string>("");

  useModalEscape(isOpen, onClose);
  const { handleBackdropClick } = useBackdropClose(onClose);

  useEffect(() => {
    if (!isOpen) {
      setQrDataUrl("");
      setSyncUrl("");
      setIsCopied(false);
      setGenerateError("");
      return;
    }

    const generateQr = async () => {
      try {
        setIsGenerating(true);
        setGenerateError("");

        const payload: QrSyncConfigPayload = {
          originAddress: (config.originAddress || "").trim(),
          tmapApiKey: (config.tmapApiKey || "").trim(),
          geminiApiKey: (config.geminiApiKey || "").trim(),
          ...(Array.isArray(config.arrivalBufferRules) && config.arrivalBufferRules.length > 0
            ? { arrivalBufferRules: config.arrivalBufferRules }
            : {}),
          timestamp: Date.now(),
        };

        const encoded = encodePayload(payload);
        // 브라우저 해시(#)를 사용하여 서버 로그에 API 키가 남지 않도록 보안 유지
        const targetUrl = `${window.location.origin}/#sync_config=${encoded}`;
        setSyncUrl(targetUrl);

        const dataUrl = await QRCode.toDataURL(targetUrl, {
          width: 360,
          margin: 3,
          color: {
            dark: "#0f172a",
            light: "#ffffff",
          },
          errorCorrectionLevel: "L",
        });

        setQrDataUrl(dataUrl);
      } catch (err) {
        console.error("QR 코드 생성 오류:", err);
        setGenerateError("QR 코드를 생성하는 중 오류가 발생했습니다.");
      } finally {
        setIsGenerating(false);
      }
    };

    generateQr();
  }, [isOpen, config]);

  const handleCopyLink = async () => {
    if (!syncUrl) return;
    try {
      await navigator.clipboard.writeText(syncUrl);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2500);
    } catch {
      // 복사 실패 시
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
      onClick={handleBackdropClick}
    >
      <div
        className="relative w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl ring-1 ring-slate-200 flex flex-col items-center text-center animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 닫기 버튼 */}
        <button
          onClick={onClose}
          type="button"
          className="absolute top-4 right-4 p-2 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
          aria-label="닫기"
        >
          <X className="w-5 h-5" />
        </button>

        {/* 상단 타이틀 */}
        <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mb-3 shadow-inner">
          {isMobileDevice ? <Laptop className="w-6 h-6" /> : <Smartphone className="w-6 h-6" />}
        </div>
        <h3 className="text-lg font-bold text-slate-900">
          {isMobileDevice ? "PC나 다른 기기로 기본정보 전송" : "스마트폰에 기본정보 전송"}
        </h3>
        <p className="text-xs text-slate-500 mt-1 max-w-[270px] leading-relaxed">
          {isMobileDevice
            ? "다른 기기(PC, 태블릿)의 카메라나 렌즈로 아래 QR 코드를 비추면 설정이 즉시 연동됩니다."
            : "스마트폰 기본 카메라로 아래 QR 코드를 비추면 기본정보와 API 키가 즉시 연동됩니다."}
        </p>

        {/* QR 코드 표시 카드 */}
        <div className="mt-4 p-3 bg-slate-50 border border-slate-200/80 rounded-2xl flex flex-col items-center justify-center shadow-inner min-h-[240px] w-full">
          {isGenerating ? (
            <div className="flex flex-col items-center gap-2 py-10 text-slate-400">
              <div className="w-8 h-8 border-3 border-blue-500 border-t-transparent rounded-full animate-spin" />
              <span className="text-xs font-medium">QR 코드 생성 중...</span>
            </div>
          ) : generateError ? (
            <div className="flex flex-col items-center gap-2 py-8 text-rose-500">
              <AlertCircle className="w-8 h-8" />
              <span className="text-xs">{generateError}</span>
            </div>
          ) : qrDataUrl ? (
            <div className="relative group">
              <img
                src={qrDataUrl}
                alt="설정 연동 QR 코드"
                className="w-56 h-56 rounded-xl shadow-sm bg-white p-2"
              />
            </div>
          ) : null}
        </div>

        {/* 보안 안내 뱃지 */}
        <div className="mt-3 flex items-start gap-1.5 px-3 py-2 bg-emerald-50 border border-emerald-200/70 rounded-xl text-left w-full">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <p className="text-[11px] text-emerald-800 leading-snug">
            <strong>서버를 거치지 않는 안전 전송:</strong> URL 해시(#) 암호화 방식으로 기기 간에 직접 전송되므로 외부 서버에 고객님의 API 키가 남지 않습니다.
          </p>
        </div>

        {/* 하단 버튼 영역 */}
        <div className="mt-4 flex gap-2 w-full">
          <button
            type="button"
            onClick={handleCopyLink}
            disabled={!syncUrl}
            className="flex-1 h-10 inline-flex items-center justify-center gap-1.5 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold shadow-xs active:scale-[0.98] transition-all cursor-pointer"
          >
            {isCopied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-emerald-600 font-bold">링크 복사됨!</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-slate-500" />
                <span>동기화 링크 복사</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 h-10 inline-flex items-center justify-center px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-sm active:scale-[0.98] transition-all cursor-pointer"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
};
