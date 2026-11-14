"use client";

import React, { useState, useEffect, useRef } from "react";
import { LectureItem } from "@/types/lecture";
import { useModalEscape } from "@/lib/useModalEscape";
import { useBackdropClose } from "@/lib/useBackdropClose";
import { normalizeGeminiApiKey, isValidGeminiApiKey } from "@/lib/traffic";
import {
  Sparkles,
  X,
  Send,
  Loader2,
  ClipboardPaste,
  Key,
  AlertCircle,
  Lightbulb,
  CheckCircle2,
  Calendar,
} from "lucide-react";

interface AiPromptModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (items: Partial<LectureItem>[], meta?: any) => void;
  geminiApiKey?: string;
  onOpenSettings?: () => void;
}

export const AiPromptModal: React.FC<AiPromptModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  geminiApiKey,
  onOpenSettings,
}) => {
  const [promptText, setPromptText] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const cleanedApiKey = normalizeGeminiApiKey(geminiApiKey);
  const hasValidKey = isValidGeminiApiKey(cleanedApiKey);

  // Esc 키 입력 시 모달 닫기
  useModalEscape(isOpen, onClose);

  // 배경 클릭 시 닫기 및 팝업 내부 텍스트 드래그 시 닫힘 방지
  const { backdropProps, contentProps } = useBackdropClose(onClose);

  // 모달이 열릴 때 자동 포커스 및 초기화
  useEffect(() => {
    if (isOpen) {
      setErrorMessage(null);
      // 약간의 지연 후 textarea에 포커스
      const timer = setTimeout(() => {
        textareaRef.current?.focus();
      }, 100);
      return () => clearTimeout(timer);
    } else {
      setPromptText("");
      setIsLoading(false);
      setErrorMessage(null);
    }
  }, [isOpen]);

  // 클립보드 붙여넣기 핸들러
  const handlePasteClipboard = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        if (text) {
          setPromptText(text);
          setErrorMessage(null);
          textareaRef.current?.focus();
        }
      } else {
        alert("브라우저 클립보드 접근 권한이 없습니다. 직접 Ctrl+V로 붙여넣어 주세요.");
      }
    } catch {
      alert("클립보드 내용을 읽어오지 못했습니다. 직접 Ctrl+V로 붙여넣어 주세요.");
    }
  };

  // 빠른 예시 입력 칩
  const samplePrompts = [
    {
      label: "자연어 문장 예시",
      text: "내일 오전 10시부터 12시까지 서울화성초등학교 4학년 1반 사이버폭력 예방교육 등록해줘. 담당자 김선생님 010-1234-5678, 강사료 20만원이야.",
    },
    {
      label: "배정 안내문 예시",
      text: "[강의배정안내]\n- 일시: 다음 주 화요일 14:00~16:00\n- 기관: 판교고등학교 (강당)\n- 대상: 1학년 전체 (120명)\n- 담당: 박민호 교사 010-9876-5432\n- 강사료: 250,000원\n- 주제: 청소년 AI 윤리 특강",
    },
    {
      label: "연속강의 예시",
      text: "11월 25일 수원중학교 1교시(09:00~09:45), 2교시(09:55~10:40) 2개 반 연속 도박예방교육 (장소: 2층 시청각실)",
    },
  ];

  // AI 분석 요청 실행
  const handleSubmit = async () => {
    const trimmed = promptText.trim();
    if (!trimmed) {
      setErrorMessage("분석할 일정 문장이나 안내문을 입력해 주세요.");
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/parse-prompt", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          prompt: trimmed,
          apiKey: cleanedApiKey,
          clientNow: new Date().toISOString(),
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        setErrorMessage(
          data.message || data.errorReason || "일정 분석에 실패했습니다. 내용을 다시 확인해 주세요."
        );
        setIsLoading(false);
        return;
      }

      if (!data.items || data.items.length === 0) {
        setErrorMessage("입력하신 문장에서 일정 정보를 찾지 못했습니다. 날짜와 기관명을 포함해 주세요.");
        setIsLoading(false);
        return;
      }

      // 성공 시 모달 닫고 결과 전달
      onClose();
      onSuccess(data.items, {
        source: data.source,
        hasApiKey: data.hasApiKey,
        model: data.model,
      });
    } catch (err: any) {
      console.error("[AiPromptModal] 분석 요청 오류:", err);
      setErrorMessage(err?.message || "서버 통신 중 오류가 발생했습니다.");
    } finally {
      setIsLoading(false);
    }
  };

  // Ctrl+Enter 또는 Cmd+Enter 단축키로 즉시 분석 실행
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      handleSubmit();
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
      {...backdropProps}
    >
      <div
        className="w-full max-w-xl bg-white rounded-2xl shadow-2xl border border-slate-200/90 overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-150"
        {...contentProps}
      >
        {/* 1. 모달 헤더 */}
        <div className="flex items-center justify-between px-5 py-4 bg-gradient-to-r from-indigo-600 via-blue-600 to-indigo-700 text-white shrink-0 shadow-sm">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-xl bg-white/15 backdrop-blur-xs border border-white/20">
              <Sparkles className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h2 className="text-base sm:text-lg font-black tracking-tight">
                  AI 프롬프트로 강의 등록
                </h2>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/20 text-white font-bold tracking-wide">
                  Gemini AI
                </span>
              </div>
              <p className="text-xs text-blue-100/90 mt-0.5">
                자연어 문장이나 카톡/문자 안내문을 입력하면 AI가 일정을 자동으로 분석합니다.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-white/80 hover:text-white hover:bg-white/10 transition-colors"
            title="닫기 (Esc)"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 2. 본문 영역 */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-3.5">
          {/* Gemini API 키 상태 배너 */}
          <div
            className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
              hasValidKey
                ? "bg-emerald-50/80 border-emerald-200 text-emerald-800"
                : "bg-amber-50/90 border-amber-200 text-amber-900"
            }`}
          >
            <div className="flex items-center space-x-2 min-w-0">
              {hasValidKey ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="truncate">
                    <strong className="font-semibold text-emerald-900">Gemini AI 연동 활성화</strong>: 자연어 문맥과 상대 날짜를 완벽하게 분석합니다.
                  </span>
                </>
              ) : (
                <>
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span className="truncate">
                    <strong className="font-semibold text-amber-900">Gemini API 키 미등록</strong>: 기본 텍스트 파서로 동작합니다.
                  </span>
                </>
              )}
            </div>
            {onOpenSettings && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
                className={`text-[11px] font-bold px-2.5 py-1 rounded-lg shrink-0 border transition-all ${
                  hasValidKey
                    ? "bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                    : "bg-amber-500 text-white border-amber-600 hover:bg-amber-600"
                }`}
              >
                <div className="flex items-center space-x-1">
                  <Key className="w-3 h-3" />
                  <span>{hasValidKey ? "키 확인" : "키 등록하기"}</span>
                </div>
              </button>
            )}
          </div>

          {/* 텍스트 입력창 영역 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700">
              <label htmlFor="ai-prompt-input" className="flex items-center space-x-1.5">
                <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                <span>강의 일정 문장 또는 안내문 텍스트</span>
              </label>
              <button
                type="button"
                onClick={handlePasteClipboard}
                className="flex items-center space-x-1 px-2 py-0.5 rounded-md text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50 transition-colors"
                title="클립보드 복사 내용 붙여넣기"
              >
                <ClipboardPaste className="w-3 h-3" />
                <span>클립보드 붙여넣기</span>
              </button>
            </div>

            <div className="relative">
              <textarea
                ref={textareaRef}
                id="ai-prompt-input"
                rows={6}
                value={promptText}
                onChange={(e) => {
                  setPromptText(e.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                onKeyDown={handleKeyDown}
                disabled={isLoading}
                placeholder="예시 1) 다음 주 수요일 오후 2시부터 4시까지 판교고등학교 강당에서 IT 진로특강, 강사료 25만원, 담당 박민호 010-9876-5432&#10;예시 2) 내일 10시 성남초등학교 5학년 1반 사이버폭력 예방교육 등록해줘&#10;예시 3) 배정받은 카카오톡 메시지나 안내 공문 전체를 그대로 복사해서 붙여넣으셔도 됩니다."
                className="w-full p-3.5 rounded-xl border border-slate-300 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 text-xs sm:text-sm text-slate-800 placeholder-slate-400 resize-none transition-all outline-hidden leading-relaxed shadow-inner disabled:bg-slate-50 disabled:text-slate-400"
              />
              <div className="absolute right-3 bottom-3 text-[11px] text-slate-400 pointer-events-none">
                {promptText.length}자 | <span className="font-semibold text-slate-500">Ctrl + Enter</span> 즉시 실행
              </div>
            </div>
          </div>

          {/* 빠른 예시 칩 */}
          <div className="space-y-1.5 pt-0.5">
            <div className="flex items-center space-x-1 text-[11px] font-semibold text-slate-500">
              <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
              <span>자주 쓰는 예시 문장 클릭하여 채우기:</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {samplePrompts.map((s, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setPromptText(s.text);
                    setErrorMessage(null);
                    textareaRef.current?.focus();
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-200 border border-slate-200 transition-all active:scale-95"
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {/* AI 분석 진행 중 안내 박스 */}
          {isLoading && (
            <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-700 text-xs flex items-center space-x-2 animate-in fade-in duration-150">
              <Loader2 className="w-4 h-4 text-indigo-600 shrink-0 animate-spin" />
              <div className="flex-1 font-medium">
                AI가 일정을 분석하고 있습니다...
              </div>
            </div>
          )}

          {/* 에러 메시지 알림 박스 */}
          {errorMessage && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-start space-x-2 animate-in fade-in duration-150">
              <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <div className="flex-1 leading-relaxed">
                <span className="font-bold">분석 안내: </span>
                {errorMessage}
              </div>
            </div>
          )}
        </div>

        {/* 3. 모달 하단 버튼 바 */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200/80 flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isLoading}
            className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-200/70 active:scale-95 transition-all"
          >
            취소
          </button>

          <button
            type="button"
            onClick={handleSubmit}
            disabled={isLoading || !promptText.trim()}
            className="flex items-center space-x-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-indigo-600 via-blue-600 to-indigo-700 hover:from-indigo-700 hover:to-blue-700 active:scale-95 transition-all shadow-md disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-white" />
                <span>AI 일정 분석 중...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4 text-amber-300" />
                <span>AI로 일정 생성 및 등록</span>
                <Send className="w-3.5 h-3.5 opacity-80" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
