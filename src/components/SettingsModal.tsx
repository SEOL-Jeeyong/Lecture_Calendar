"use client";

import React, { useState, useEffect, useRef } from "react";
import { X, Navigation, MapPin, Clock, Save, Key, Sparkles, SlidersHorizontal, Trash2, CheckCircle2, Eye, EyeOff } from "lucide-react";
import { ArrivalBufferModal } from "@/components/ArrivalBufferModal";
import {
  getSavedAutoDeletePassedTravel,
  getSavedTravelDeleteCriterion,
  AUTO_DELETE_PASSED_TRAVEL_STORAGE_KEY,
  TRAVEL_DELETE_CRITERION_STORAGE_KEY,
  normalizeGeminiApiKey,
} from "@/lib/traffic";
import {
  useModalEscape,
  pushModalHistoryStep,
  markModalClosedNow,
} from "@/lib/useModalEscape";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  originAddress: string;
  tmapApiKey?: string;
  geminiApiKey?: string;
  onSaveOriginAddress: (address: string, tmapKey?: string, geminiKey?: string) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  originAddress,
  tmapApiKey = "",
  geminiApiKey = "",
  onSaveOriginAddress,
}) => {
  const [address, setAddress] = useState(originAddress);
  const [tmapKey, setTmapKey] = useState(tmapApiKey);
  const [geminiKey, setGeminiKey] = useState(geminiApiKey);
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [isBufferModalOpen, setIsBufferModalOpen] = useState(false);
  const [autoDeleteTravel, setAutoDeleteTravel] = useState<boolean>(true);
  const [travelDeleteCriterion, setTravelDeleteCriterion] = useState<"start" | "end">("start");

  useEffect(() => {
    setAddress(originAddress);
    setTmapKey(tmapApiKey);
    setGeminiKey(geminiApiKey);
    setShowGeminiKey(false);
    setAutoDeleteTravel(getSavedAutoDeletePassedTravel());
    setTravelDeleteCriterion(getSavedTravelDeleteCriterion());
  }, [originAddress, tmapApiKey, geminiApiKey, isOpen]);

  const lastBufferClosedAtRef = useRef<number>(0);

  // Esc 키 및 스마트폰 뒤로가기를 누르면 내부 팝업(도착 여유시간 설정 등)이 열려 있을 때는 최신 팝업만 닫고, 없을 때만 현재 모달 닫기
  useEffect(() => {
    if (!isOpen) {
      setIsBufferModalOpen(false);
    }
  }, [isOpen]);

  useModalEscape(
    isOpen,
    () => {
      if (isBufferModalOpen) {
        lastBufferClosedAtRef.current = Date.now();
        markModalClosedNow();
        setIsBufferModalOpen(false);
        return;
      }
      if (Date.now() - lastBufferClosedAtRef.current < 400) {
        return;
      }
      onClose();
    },
    30
  );

  if (!isOpen) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (typeof window !== "undefined") {
      localStorage.setItem(AUTO_DELETE_PASSED_TRAVEL_STORAGE_KEY, String(autoDeleteTravel));
      localStorage.setItem(TRAVEL_DELETE_CRITERION_STORAGE_KEY, travelDeleteCriterion);
    }
    const cleanedGeminiKey = normalizeGeminiApiKey(geminiKey);
    setGeminiKey(cleanedGeminiKey);
    onSaveOriginAddress(address, tmapKey.trim(), cleanedGeminiKey);
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-black/25 overflow-hidden overscroll-contain cursor-pointer"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-md max-h-[88dvh] sm:max-h-[90vh] flex flex-col bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden cursor-default"
      >
        {/* 헤더 (상단 고정) */}
        <div className="px-5 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
          <div className="flex items-center space-x-2">
            <Navigation className="w-5 h-5 text-blue-600" />
            <h2 className="text-base font-bold text-slate-900">
              교통(T맵) 및 AI 기본 설정
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-slate-200 text-slate-500 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 폼 (내부 본문 스크롤 + 하단 버튼 고정) */}
        <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0 overflow-hidden text-sm">
          <div
            className="p-5 sm:p-6 space-y-4 overflow-y-auto overscroll-contain touch-pan-y flex-1 min-h-0"
            style={{ WebkitOverflowScrolling: "touch" }}
          >
          <div>
            <label className="flex items-center space-x-1.5 font-bold text-slate-700 mb-1.5">
              <MapPin className="w-4 h-4 text-blue-600" />
              <span>내 기본 출발지 주소 (자택/연구실)</span>
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="예: ***REDACTED_ORIGIN_ADDRESS***"
              className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
            <p className="text-xs text-slate-500 mt-1">
              이 주소를 기준으로 강의 장소까지의 실시간 소요시간과 권장 출발시간을 계산합니다.
            </p>
          </div>

          <div>
            <label className="flex items-center justify-between font-bold text-slate-700 mb-1.5">
              <span className="flex items-center space-x-1.5">
                <Key className="w-4 h-4 text-blue-600" />
                <span>T맵 API 키 (SK Open API AppKey)</span>
              </span>
              <a
                href="https://openapi.sk.com/"
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-semibold text-blue-600 hover:underline"
              >
                무료 키 발급 ↗
              </a>
            </label>
            <input
              type="password"
              value={tmapKey}
              onChange={(e) => setTmapKey(e.target.value)}
              placeholder="SK Open API에서 발급받은 AppKey 입력"
              className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none font-mono text-xs"
            />
            <p className="text-xs text-slate-500 mt-1">
              T맵 실시간 교통상황 반영 소요시간 계산에 사용됩니다.
            </p>
          </div>

          <div>
            <label className="flex items-center justify-between font-bold text-slate-700 mb-1.5">
              <span className="flex items-center space-x-1.5">
                <Sparkles className="w-4 h-4 text-indigo-600" />
                <span>Gemini API Key (배정표 이미지 정밀 AI 분석용)</span>
              </span>
              <a
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-semibold text-blue-600 hover:underline"
              >
                무료 키 발급 ↗
              </a>
            </label>
            <div className="relative">
              <input
                type={showGeminiKey ? "text" : "password"}
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder="AIzaSy... (미입력 시 로컬 OCR 엔진으로 자동 작동)"
                className="w-full pl-3 pr-16 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:outline-none font-mono text-xs"
              />
              <div className="absolute inset-y-0 right-2 flex items-center gap-1">
                {geminiKey && (
                  <button
                    type="button"
                    onClick={() => setGeminiKey("")}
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
            {geminiKey.trim() && (
              <div className="mt-1">
                {/^AIza[0-9A-Za-z_-]{35}$/.test(normalizeGeminiApiKey(geminiKey)) ? (
                  <p className="text-[11px] font-semibold text-emerald-600">
                    ✓ 유효한 형식의 Gemini API 키(39자)가 인식되었습니다.
                    {geminiKey.trim() !== normalizeGeminiApiKey(geminiKey) &&
                      " (저장 시 앞뒤 불필요한 문자가 자동 정리됩니다)"}
                  </p>
                ) : (
                  <p className="text-[11px] font-semibold text-amber-600">
                    ⚠️ 표준 Gemini API 키 형식(AIza... 39자, 현재 {geminiKey.trim().length}자)과 다릅니다. 우측 눈 아이콘을 눌러 오타나 중복 붙여넣기 여부를 확인해 주세요.
                  </p>
                )}
              </div>
            )}
            <p className="text-xs text-slate-500 mt-1">
              키를 등록하면 표 레이아웃·주소·교실까지 AI가 정밀 분리하며, 미등록 시에는 로컬 OCR이 작동합니다.
            </p>
          </div>

          <div className="p-3.5 bg-blue-50/70 rounded-xl border border-blue-100 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2 text-xs font-bold text-blue-800">
                <Clock className="w-4 h-4 text-blue-600" />
                <span>도착 기준 설정</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  pushModalHistoryStep();
                  setIsBufferModalOpen(true);
                }}
                className="flex items-center space-x-1 px-2.5 py-1 text-xs font-bold text-blue-700 bg-white hover:bg-blue-100/80 border border-blue-200 rounded-lg shadow-2xs transition-colors"
              >
                <SlidersHorizontal className="w-3 h-3 text-blue-600" />
                <span>구간별 설정 변경</span>
              </button>
            </div>
            <p className="text-xs text-blue-700 leading-relaxed">
              이동 소요시간(10분 미만~150분 이상)에 따라 <b>20분~70분 전 도착</b>으로 맞춤 계산되며, 이동 일정이 회색 칼럼으로 캘린더에 자동 생성됩니다.
            </p>
          </div>

          {/* 지난 강의 출발일정 자동 삭제 설정 */}
          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="flex items-center space-x-2 text-xs font-bold text-slate-800 cursor-pointer">
                <Trash2 className="w-4 h-4 text-red-500" />
                <span>지난 강의 출발일정표(🚗) 자동 삭제</span>
              </label>
              <input
                type="checkbox"
                checked={autoDeleteTravel}
                onChange={(e) => setAutoDeleteTravel(e.target.checked)}
                className="w-4 h-4 text-blue-600 rounded focus:ring-blue-500 cursor-pointer"
              />
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              강의시간이 지난 강의의 출발/이동 일정표는 캘린더와 구글 캘린더에서 자동으로 안전하게 삭제됩니다.
            </p>

            {autoDeleteTravel && (
              <div className="pt-2 border-t border-slate-200/80 space-y-1.5">
                <span className="text-[11px] font-bold text-slate-600 block">자동 삭제 기준 시점</span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTravelDeleteCriterion("start")}
                    className={`flex items-center justify-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                      travelDeleteCriterion === "start"
                        ? "bg-blue-50 border-blue-400 text-blue-700 shadow-2xs font-bold"
                        : "bg-white border-slate-200 text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    <span>강의 시작 시</span>
                    {travelDeleteCriterion === "start" && <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTravelDeleteCriterion("end")}
                    className={`flex items-center justify-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                      travelDeleteCriterion === "end"
                        ? "bg-blue-50 border-blue-400 text-blue-700 shadow-2xs font-bold"
                        : "bg-white border-slate-200 text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    <span>강의 종료 시</span>
                    {travelDeleteCriterion === "end" && <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />}
                  </button>
                </div>
                <p className="text-[10px] text-slate-400">
                  {travelDeleteCriterion === "start"
                    ? "• 강의 시작 시간에 도달하면 해당 출발일정표가 즉시 삭제됩니다. (권장)"
                    : "• 강의가 끝날 때까지 유지된 후 종료 시간에 도달하면 삭제됩니다."}
                </p>
              </div>
            )}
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

      {/* 도착 여유시간 구간 설정 모달 */}
      <ArrivalBufferModal
        isOpen={isBufferModalOpen}
        onClose={() => {
          lastBufferClosedAtRef.current = Date.now();
          markModalClosedNow();
          setIsBufferModalOpen(false);
        }}
      />
    </div>
  );
};
