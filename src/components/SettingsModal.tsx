"use client";

import React, { useState, useEffect } from "react";
import { X, Navigation, MapPin, Save, Key, Sparkles, Eye, EyeOff, FolderDown, CheckCircle2 } from "lucide-react";
import {
  normalizeGeminiApiKey,
} from "@/lib/traffic";
import {
  useModalEscape,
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
  const [jsonLoadMsg, setJsonLoadMsg] = useState<string>("");

  useEffect(() => {
    setAddress(originAddress);
    setTmapKey(tmapApiKey);
    setGeminiKey(geminiApiKey);
    setShowGeminiKey(false);
    setJsonLoadMsg("");
  }, [originAddress, tmapApiKey, geminiApiKey, isOpen]);

  // 프로젝트 폴더 내 data/user_settings.json에서 설정값 읽어와 입력칸에 즉시 채워넣기
  const handleLoadFromJsonFile = async () => {
    try {
      const res = await fetch("/api/settings/user-config", { cache: "no-store" });
      const data = await res.json();
      if (data?.success && data?.config) {
        const cfg = data.config;
        if (cfg.originAddress) setAddress(cfg.originAddress);
        if (cfg.tmapApiKey) setTmapKey(cfg.tmapApiKey);
        if (cfg.geminiApiKey !== undefined) {
          setGeminiKey(normalizeGeminiApiKey(cfg.geminiApiKey));
        }
        setJsonLoadMsg("data/user_settings.json 파일에서 설정과 API 키를 채워 넣었습니다!");
        setTimeout(() => setJsonLoadMsg(""), 3500);
      }
    } catch {
      setJsonLoadMsg("JSON 파일을 불러오지 못했습니다.");
    }
  };

  useModalEscape(isOpen, onClose, 30);

  if (!isOpen) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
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
              사용자 기본정보 설정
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
          {/* 폴더 내 JSON 파일 자동 백업 및 수동 불러오기 안내 배너 */}
          <div className="p-3 bg-blue-50/80 border border-blue-200/80 rounded-xl flex items-center justify-between gap-2">
            <div className="text-xs text-slate-700 leading-snug">
              <p className="font-bold text-blue-900">📂 폴더 내 JSON 파일 영구 보관 연동됨</p>
              <p className="text-[11px] text-slate-600 mt-0.5">
                <code className="text-blue-700 font-mono">data/user_settings.json</code>에 자동 저장되어 쿠키/캐시 삭제 시에도 자동 복원됩니다.
              </p>
            </div>
            <button
              type="button"
              onClick={handleLoadFromJsonFile}
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-blue-100 text-blue-700 border border-blue-300 text-xs font-bold shadow-2xs active:scale-95 transition-all"
              title="data/user_settings.json 파일에서 API 키 및 주소를 즉시 채워넣기"
            >
              <FolderDown className="w-3.5 h-3.5" />
              <span>JSON에서 채우기</span>
            </button>
          </div>
          {jsonLoadMsg && (
            <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>{jsonLoadMsg}</span>
            </div>
          )}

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
    </div>
  );
};
