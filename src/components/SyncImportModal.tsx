"use client";

import React, { useState, useEffect } from "react";
import { CheckCircle2, ShieldCheck, MapPin, Key, X, Smartphone } from "lucide-react";
import { useModalEscape } from "@/lib/useModalEscape";
import { useBackdropClose } from "@/lib/useBackdropClose";

export interface SyncImportData {
  originAddress: string;
  tmapApiKey: string;
  geminiApiKey: string;
  arrivalBufferRules?: any[];
}

interface SyncImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  data: SyncImportData | null;
  onApply: (data: SyncImportData) => void;
}

export const SyncImportModal: React.FC<SyncImportModalProps> = ({
  isOpen,
  onClose,
  data,
  onApply,
}) => {
  const [isFadingOut, setIsFadingOut] = useState(false);

  // 모달이 닫히면 페이드아웃 상태를 초기화
  useEffect(() => {
    if (!isOpen) {
      setIsFadingOut(false);
    }
  }, [isOpen]);

  const handleCancelClick = () => {
    if (isFadingOut) return;
    setIsFadingOut(true);
    setTimeout(() => {
      onClose();
    }, 280);
  };

  const handleApplyClick = () => {
    if (isFadingOut || !data) return;
    setIsFadingOut(true);
    setTimeout(() => {
      onApply(data);
    }, 280);
  };

  useModalEscape(isOpen, handleCancelClick, 75);
  const { handleBackdropClick } = useBackdropClose(handleCancelClick);

  if (!isOpen || !data) return null;

  const maskKey = (key?: string) => {
    if (!key) return "미등록";
    if (key.length <= 8) return "••••••••";
    return key.slice(0, 4) + "••••••••" + key.slice(-4);
  };

  return (
    <div
      className={`fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs transition-opacity duration-300 ${
        isFadingOut ? "opacity-0 pointer-events-none" : "opacity-100 animate-in fade-in duration-200"
      }`}
      onClick={handleBackdropClick}
    >
      <div
        className={`relative w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl ring-1 ring-slate-200 flex flex-col items-center transition-all duration-300 ${
          isFadingOut ? "opacity-0 scale-95" : "opacity-100 animate-in zoom-in-95 duration-200"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={handleCancelClick}
          type="button"
          className="absolute top-4 right-4 p-2 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
          aria-label="닫기"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mb-3 shadow-inner">
          <Smartphone className="w-6 h-6" />
        </div>

        <h3 className="text-lg font-bold text-slate-900 text-center">기기 설정 동기화</h3>
        <p className="text-xs text-slate-500 mt-1 text-center leading-relaxed">
          인식된 기본정보와 API 키를 이 기기에 저장하시겠습니까?
        </p>

        {/* 수신 정보 요약 카드 */}
        <div className="w-full mt-4 p-3.5 bg-slate-50 border border-slate-200/80 rounded-2xl space-y-2.5 text-xs text-slate-700">
          <div className="flex items-start gap-2">
            <MapPin className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <span className="font-semibold text-slate-500 block text-[11px]">기본 출발지 주소</span>
              <p className="font-medium text-slate-800 truncate">
                {data.originAddress || "(설정된 주소 없음)"}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2 pt-1 border-t border-slate-200/60">
            <Key className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <span className="font-semibold text-slate-500 block text-[11px]">T맵 API 키</span>
              <p className="font-mono text-slate-700 text-[11px]">
                {maskKey(data.tmapApiKey)}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2 pt-1 border-t border-slate-200/60">
            <Key className="w-4 h-4 text-purple-500 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <span className="font-semibold text-slate-500 block text-[11px]">Gemini AI API 키</span>
              <p className="font-mono text-slate-700 text-[11px]">
                {maskKey(data.geminiApiKey)}
              </p>
            </div>
          </div>
        </div>

        <div className="mt-3 flex items-start gap-1.5 px-3 py-2 bg-emerald-50 border border-emerald-200/70 rounded-xl text-left w-full">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <p className="text-[11px] text-emerald-800 leading-snug">
            동기화된 키는 현재 스마트폰 브라우저 로컬 저장소에 안전하게 저장됩니다.
          </p>
        </div>

        {/* 액션 버튼 */}
        <div className="mt-4 flex gap-2 w-full">
          <button
            type="button"
            onClick={handleCancelClick}
            className="flex-1 h-10 inline-flex items-center justify-center px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-semibold shadow-xs active:scale-[0.98] transition-all cursor-pointer"
          >
            취소
          </button>
          <button
            type="button"
            onClick={handleApplyClick}
            className="flex-1 h-10 inline-flex items-center justify-center gap-1.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-md shadow-blue-500/20 active:scale-[0.98] transition-all cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>이 기기에 적용하기</span>
          </button>
        </div>
      </div>
    </div>
  );
};
