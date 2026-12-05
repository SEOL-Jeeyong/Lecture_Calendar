"use client";
import { useUserRole } from "@/components/UserRoleProvider";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { LectureItem } from "@/types/lecture";
import { useModalEscape } from "@/lib/useModalEscape";
import { useBackdropClose } from "@/lib/useBackdropClose";
import { normalizeGeminiApiKey, isValidGeminiApiKey } from "@/lib/traffic";
import { runBrowserOcr } from "@/components/ImageParserDropzone";
import {
  Sparkles,
  X,
  Send,
  Loader2,
  Key,
  AlertCircle,
  Lightbulb,
  Calendar,
  ImagePlus,
  UploadCloud,
  Trash2,
} from "lucide-react";

const MAX_IMAGES = 5;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB

interface AttachedImage {
  id: string;
  file: File;
  previewUrl: string;
  name: string;
  size: number;
}

interface AiPromptModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (items: Partial<LectureItem>[], meta?: any) => void;
  geminiApiKey?: string;
  sharedGeminiAvailable?: boolean;
  userName?: string;
  onOpenSettings?: () => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

export const AiPromptModal: React.FC<AiPromptModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  geminiApiKey,
  sharedGeminiAvailable = false,
  userName,
  onOpenSettings,
}) => {
  const { roleText } = useUserRole();
  const [promptText, setPromptText] = useState("");
  const [attachedImages, setAttachedImages] = useState<AttachedImage[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState("AI가 일정을 분석하고 있습니다.");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);
  const attachedImagesRef = useRef<AttachedImage[]>([]);
  attachedImagesRef.current = attachedImages;

  const cleanedApiKey = normalizeGeminiApiKey(geminiApiKey);
  const hasValidKey = isValidGeminiApiKey(cleanedApiKey) || sharedGeminiAvailable;

  // Esc 키 입력 시 모달 닫기
  useModalEscape(isOpen, onClose);

  // 배경 클릭 시 닫기 및 팝업 내부 텍스트 드래그 시 닫힘 방지
  const { backdropProps, contentProps } = useBackdropClose(onClose);

  // 이미지 파일 추가 공통 핸들러 (Ctrl+V, 드래그&드롭, 파일 선택 공용)
  const addImageFiles = useCallback((files: FileList | File[]) => {
    const incoming = Array.from(files);
    if (incoming.length === 0) return;

    const validFiles: File[] = [];
    let rejectedType = 0;
    let rejectedSize = 0;

    for (const file of incoming) {
      if (!file.type.startsWith("image/")) {
        rejectedType += 1;
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        rejectedSize += 1;
        continue;
      }
      validFiles.push(file);
    }

    if (validFiles.length === 0) {
      if (rejectedSize > 0) {
        setErrorMessage("이미지 파일 크기는 10MB 이하만 업로드할 수 있습니다.");
      } else if (rejectedType > 0) {
        setErrorMessage("이미지 파일(PNG, JPG, WEBP 등)만 업로드할 수 있습니다.");
      }
      return;
    }

    setAttachedImages((prev) => {
      const remainingSlots = MAX_IMAGES - prev.length;
      if (remainingSlots <= 0) {
        setErrorMessage(`이미지는 최대 ${MAX_IMAGES}장까지 첨부할 수 있습니다.`);
        return prev;
      }

      const toAdd = validFiles.slice(0, remainingSlots);
      const nextItems: AttachedImage[] = toAdd.map((file, idx) => {
        const ext = (file.type.split("/")[1] || "png").replace("jpeg", "jpg");
        const fallbackName = `이미지_${prev.length + idx + 1}.${ext}`;
        const displayName =
          file.name && file.name !== "image.png" ? file.name : fallbackName;
        return {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${idx}`,
          file,
          previewUrl: URL.createObjectURL(file),
          name: displayName,
          size: file.size,
        };
      });

      if (validFiles.length > remainingSlots) {
        setErrorMessage(`이미지는 최대 ${MAX_IMAGES}장까지만 첨부됩니다. (${toAdd.length}장 추가됨)`);
      } else if (rejectedSize > 0) {
        setErrorMessage("10MB를 초과한 이미지는 제외되었습니다.");
      } else if (rejectedType > 0) {
        setErrorMessage("이미지가 아닌 파일은 제외하고 업로드했습니다.");
      } else {
        setErrorMessage(null);
      }

      return [...prev, ...nextItems];
    });
  }, []);

  // 개별 이미지 삭제
  const handleRemoveImage = useCallback((id: string) => {
    setAttachedImages((prev) => {
      const target = prev.find((img) => img.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((img) => img.id !== id);
    });
  }, []);

  // 전체 이미지 삭제
  const clearAllImages = useCallback(() => {
    setAttachedImages((prev) => {
      prev.forEach((img) => URL.revokeObjectURL(img.previewUrl));
      return [];
    });
  }, []);

  // 모달이 열릴 때 자동 포커스 및 닫힐 때 초기화 + ObjectURL 정리
  useEffect(() => {
    if (isOpen) {
      setErrorMessage(null);
      dragCounterRef.current = 0;
      setIsDragging(false);
      const timer = setTimeout(() => {
        textareaRef.current?.focus();
      }, 100);
      return () => clearTimeout(timer);
    } else {
      setPromptText("");
      setIsLoading(false);
      setLoadingMessage("AI가 일정을 분석하고 있습니다.");
      setErrorMessage(null);
      dragCounterRef.current = 0;
      setIsDragging(false);
      clearAllImages();
    }
  }, [isOpen, clearAllImages]);

  // 언마운트 시 ObjectURL 정리
  useEffect(() => {
    return () => {
      attachedImagesRef.current.forEach((img) => URL.revokeObjectURL(img.previewUrl));
    };
  }, []);

  // 모달이 열려 있을 때 Ctrl+V 이미지 붙여넣기 전역 감지 (textarea 포커스 여부와 무관하게 동작)
  useEffect(() => {
    if (!isOpen) return;

    const handleWindowPaste = (e: ClipboardEvent) => {
      if (isLoading) return;
      const items = e.clipboardData?.items;
      if (!items) return;

      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          const file = items[i].getAsFile();
          if (file) {
            imageFiles.push(file);
          }
        }
      }

      if (imageFiles.length > 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
        addImageFiles(imageFiles);
      }
    };

    window.addEventListener("paste", handleWindowPaste, true);
    return () => window.removeEventListener("paste", handleWindowPaste, true);
  }, [isOpen, isLoading, addImageFiles]);

  // 드래그 앤 드롭 핸들러
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.dataTransfer.types.includes("Files")) return;
    dragCounterRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.types.includes("Files")) {
      e.dataTransfer.dropEffect = "copy";
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragging(false);
    if (isLoading) return;

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addImageFiles(e.dataTransfer.files);
      textareaRef.current?.focus();
    }
  };

  // 빠른 예시 입력 칩
  const trimmedUserName = (userName || "").trim();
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
    {
      label: "배정표 내 이름 필터 예시",
      text: trimmedUserName
        ? `첨부한 강의배정표에서 '${trimmedUserName}' 이름이 매칭된 강의들만 일정표에 추가해줘.`
        : "첨부한 강의배정표에서 내 이름(홍길동)이 매칭된 강의들만 일정표에 추가해줘.",
    },
  ];

  // AI 분석 요청 실행
  const handleSubmit = useCallback(async () => {
    const trimmed = promptText.trim();
    const currentImages = attachedImagesRef.current;

    if (!trimmed && currentImages.length === 0) {
      setErrorMessage("분석할 일정 문장이나 이미지를 입력해 주세요.");
      return;
    }

    setIsLoading(true);
    setLoadingMessage(
      currentImages.length > 0
        ? "AI가 첨부 이미지와 내용을 분석하고 있습니다."
        : "AI가 일정을 분석하고 있습니다."
    );
    setErrorMessage(null);

    const buildFormData = (extra?: {
      ocrText?: string;
      skipGemini?: boolean;
      prevErrorReason?: string;
      prevErrorDetail?: string;
    }) => {
      const fd = new FormData();
      if (trimmed) fd.append("prompt", trimmed);
      if (cleanedApiKey) fd.append("apiKey", cleanedApiKey);
      fd.append("clientNow", new Date().toISOString());
      for (const img of currentImages) {
        fd.append("images", img.file, img.name);
      }
      if (extra?.ocrText) fd.append("ocrText", extra.ocrText);
      if (extra?.skipGemini) fd.append("skipGemini", "true");
      if (extra?.prevErrorReason) fd.append("prevErrorReason", extra.prevErrorReason);
      if (extra?.prevErrorDetail) fd.append("prevErrorDetail", extra.prevErrorDetail);
      return fd;
    };

    try {
      const res = await fetch("/api/parse-prompt", {
        method: "POST",
        body: buildFormData(),
      });

      const data = await res.json();

      if (res.ok && data.success && data.items && data.items.length > 0) {
        onClose();
        onSuccess(data.items, {
          source: data.source,
          message: data.message,
          hasApiKey: data.hasApiKey,
          errorReason: data.errorReason,
          model: data.model,
        });
        return;
      }

      // 이미지가 첨부되었으나 Gemini 사용 불가/실패 시 브라우저 로컬 OCR 폴백
      if (data.needsOcr && currentImages.length > 0) {
        const extractedTexts: string[] = [];
        for (let i = 0; i < currentImages.length; i++) {
          const prefix = currentImages.length > 1 ? `(${i + 1}/${currentImages.length}) ` : "";
          const text = await runBrowserOcr(currentImages[i].file, (msg) =>
            setLoadingMessage(`${prefix}${msg}`)
          );
          if (text && text.trim()) {
            extractedTexts.push(text.trim());
          }
        }

        const combinedOcr = extractedTexts.join("\n");
        if (combinedOcr) {
          setLoadingMessage(roleText("추출된 텍스트에서 강의 일정을 구조화하는 중..."));
          const ocrRes = await fetch("/api/parse-prompt", {
            method: "POST",
            body: buildFormData({
              ocrText: combinedOcr,
              skipGemini: true,
              prevErrorReason: data.errorReason,
              prevErrorDetail: data.message,
            }),
          });
          const ocrData = await ocrRes.json();

          if (ocrRes.ok && ocrData.success && ocrData.items && ocrData.items.length > 0) {
            onClose();
            onSuccess(ocrData.items, {
              source: ocrData.source,
              message: ocrData.message || data.message,
              hasApiKey: ocrData.hasApiKey,
              errorReason: ocrData.errorReason || data.errorReason,
              model: ocrData.model,
            });
            return;
          }
        }
      }

      setErrorMessage(
        data.message ||
          data.errorReason ||
          "일정 분석에 실패했습니다. 내용을 다시 확인해 주세요."
      );
    } catch (err: any) {
      console.error("[AiPromptModal] 분석 요청 오류:", err);
      setErrorMessage(err?.message || "서버 통신 중 오류가 발생했습니다.");
    } finally {
      setIsLoading(false);
      setLoadingMessage("AI가 일정을 분석하고 있습니다.");
    }
  }, [promptText, cleanedApiKey, onClose, onSuccess]);

  // 모달이 열려 있을 때 Ctrl+Enter / Cmd+Enter로 즉시 실행 (이미지만 첨부한 상태에서도 동작)
  useEffect(() => {
    if (!isOpen) return;
    const handleWindowKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !isLoading) {
        if (promptText.trim() || attachedImagesRef.current.length > 0) {
          e.preventDefault();
          handleSubmit();
        }
      }
    };
    window.addEventListener("keydown", handleWindowKeyDown);
    return () => window.removeEventListener("keydown", handleWindowKeyDown);
  }, [isOpen, isLoading, promptText, handleSubmit]);

  const canSubmit = !isLoading && (Boolean(promptText.trim()) || attachedImages.length > 0);

  if (!isOpen) return null;

  return (
    <div
      data-ai-prompt-modal="open"
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
      {...backdropProps}
    >
      <div
        className="relative w-full max-w-xl bg-white rounded-2xl shadow-2xl border border-slate-200/90 overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-150"
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        {...contentProps}
      >
        {/* 드래그 앤 드롭 오버레이 */}
        {isDragging && (
          <div className="absolute inset-0 z-30 bg-indigo-600/15 backdrop-blur-[2px] flex items-center justify-center p-5 pointer-events-none animate-in fade-in duration-100">
            <div className="w-full h-full rounded-2xl border-2 border-dashed border-indigo-500 bg-white/90 flex flex-col items-center justify-center gap-2 shadow-lg">
              <div className="p-3 rounded-2xl bg-indigo-50 text-indigo-600">
                <UploadCloud className="w-8 h-8" />
              </div>
              <p className="text-sm sm:text-base font-bold text-indigo-900">
                여기에 이미지를 놓아 업로드하세요
              </p>
              <p className="text-xs text-slate-500">
                배정표, 카톡 캡처, 공문 이미지 (최대 {MAX_IMAGES}장, 각 10MB 이하)
              </p>
            </div>
          </div>
        )}

        {/* 숨김 이미지 파일 선택 input */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              addImageFiles(e.target.files);
              e.target.value = "";
            }
          }}
        />

        {/* 1. 모달 헤더 */}
        <div className="flex items-center justify-between gap-2 px-5 py-4 bg-gradient-to-r from-indigo-600 via-blue-600 to-indigo-700 text-white shrink-0 shadow-sm">
          <div className="flex items-center space-x-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-white/15 backdrop-blur-xs border border-white/20 shrink-0">
              <Sparkles className="w-5 h-5 text-amber-300" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center space-x-2">
                <h2 className="text-base sm:text-lg font-black tracking-tight truncate">
                  {roleText("AI 프롬프트로 강의 등록\n                ")}</h2>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/20 text-white font-bold tracking-wide shrink-0">
                  Gemini AI
                </span>
              </div>
              <p className="text-xs text-blue-100/90 mt-0.5 truncate">
                배정표 이미지나 자연어 문장을 입력하면 AI가 일정을 분석합니다.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenSettings && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
                className={`flex items-center space-x-1 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border transition-all ${
                  hasValidKey
                    ? "bg-white/15 hover:bg-white/25 text-white border-white/25"
                    : "bg-amber-400 hover:bg-amber-300 text-slate-900 border-amber-300 shadow-xs"
                }`}
                title={hasValidKey ? "Gemini API 키 확인" : "Gemini API 키 등록하기"}
              >
                <Key className="w-3 h-3" />
                <span>{sharedGeminiAvailable && !cleanedApiKey ? "공용 키 자동 적용" : hasValidKey ? "키 확인" : "키 등록하기"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-white/80 hover:text-white hover:bg-white/10 transition-colors"
              title="닫기 (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* 2. 본문 영역 */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-3.5">
          {/* Gemini API 키 미등록 시에만 안내 배너 표시 */}
          {!hasValidKey && (
            <div className="p-2.5 rounded-xl border text-xs flex items-center gap-2 bg-amber-50/90 border-amber-200 text-amber-900">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              <span className="truncate">
                <strong className="font-semibold text-amber-900">Gemini API 키 미등록</strong>: 기본 텍스트/OCR 파서로 동작합니다. 우측 상단에서 키를 등록해 주세요.
              </span>
            </div>
          )}

          {/* 단일 통합 카드 (상단: 이미지 드래그&드롭 / 하단: 텍스트 입력) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-700">
              <label htmlFor="ai-prompt-input" className="flex items-center space-x-1.5 min-w-0">
                <Calendar className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                <span className="truncate">{roleText("강의 일정 이미지 & 텍스트")}</span>
              </label>
            </div>

            <div
              className={`rounded-xl border transition-all overflow-hidden bg-white shadow-inner ${
                isDragging
                  ? "border-indigo-500 ring-2 ring-indigo-200"
                  : "border-slate-300 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-100"
              }`}
            >
              {/* 상단: 이미지 드래그&드롭 또는 첨부 이미지 미리보기 영역 */}
              {attachedImages.length > 0 ? (
                <div className="px-3.5 py-3 bg-slate-50/90 border-b border-dashed border-slate-300 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-indigo-700 flex items-center gap-1.5">
                      <ImagePlus className="w-3.5 h-3.5" />
                      첨부된 이미지 ({attachedImages.length}/{MAX_IMAGES})
                    </span>
                    <button
                      type="button"
                      onClick={clearAllImages}
                      disabled={isLoading}
                      className="flex items-center gap-1 text-slate-500 hover:text-red-600 font-medium transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>전체 삭제</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {attachedImages.map((img) => (
                      <div
                        key={img.id}
                        className="group relative w-20 h-20 rounded-lg border border-slate-200 bg-white overflow-hidden shadow-xs shrink-0"
                        title={`${img.name} (${formatFileSize(img.size)})`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={img.previewUrl}
                          alt={img.name}
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-x-0 bottom-0 bg-slate-900/65 px-1 py-0.5 text-[9px] text-white truncate">
                          {img.name}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveImage(img.id)}
                          disabled={isLoading}
                          className="absolute top-1 right-1 p-0.5 rounded-full bg-slate-900/75 text-white hover:bg-red-600 transition-colors shadow-xs"
                          title="이미지 제거"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}

                    {attachedImages.length < MAX_IMAGES && (
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isLoading}
                        className="w-20 h-20 rounded-lg border border-dashed border-slate-300 hover:border-indigo-400 hover:bg-indigo-50/50 text-slate-400 hover:text-indigo-600 flex flex-col items-center justify-center gap-1 transition-colors shrink-0"
                        title="이미지 추가 업로드"
                      >
                        <ImagePlus className="w-4 h-4" />
                        <span className="text-[10px] font-semibold">추가</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-3.5 bg-slate-50/85 hover:bg-indigo-50/50 border-b border-dashed border-slate-300 flex items-center gap-3 cursor-pointer transition-colors group"
                >
                  <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200/80 text-indigo-600 group-hover:bg-indigo-100/80 flex items-center justify-center shrink-0 transition-colors">
                    <ImagePlus className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs sm:text-sm font-extrabold text-slate-800 group-hover:text-indigo-800 transition-colors">
                      여기로 이미지를 드래그&amp;드롭
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      또는 클릭해서 파일 선택 · <strong className="font-semibold text-slate-600">Ctrl+V</strong> 붙여넣기 (최대 {MAX_IMAGES}장)
                    </div>
                  </div>
                  <span className="hidden sm:inline-flex text-[10px] font-bold text-indigo-600 bg-white border border-indigo-200/80 px-2 py-0.5 rounded-md shrink-0">
                    Ctrl+V
                  </span>
                </div>
              )}

              {/* 하단: 텍스트 프롬프트 입력 영역 */}
              <div className="relative">
                <textarea
                  ref={textareaRef}
                  id="ai-prompt-input"
                  rows={attachedImages.length > 0 ? 4 : 5}
                  value={promptText}
                  onChange={(e) => {
                    setPromptText(e.target.value);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  disabled={isLoading}
                  placeholder={roleText("자연어 일정 문장이나 이미지 분석 추가 지시사항을 입력하세요.\n예시 1) 첨부한 강의배정표에서 내 이름이 매칭된 강의들만 일정표에 추가해줘.\n예시 2) 다음 주 수요일 오후 2시부터 4시까지 판교고등학교 강당에서 IT 진로특강, 강사료 25만원")}
                  className="w-full p-3.5 pb-7 text-xs sm:text-sm text-slate-800 placeholder-slate-400 resize-none outline-hidden leading-relaxed bg-transparent disabled:bg-slate-50 disabled:text-slate-400 block"
                />
                <div className="absolute right-3 bottom-2 text-[11px] text-slate-400 pointer-events-none">
                  {promptText.length}자
                  {attachedImages.length > 0 ? ` · 이미지 ${attachedImages.length}장` : ""} |{" "}
                  <span className="font-semibold text-slate-500">Ctrl + Enter</span> 즉시 실행
                </div>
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
                    setPromptText(roleText(s.text));
                    setErrorMessage(null);
                    textareaRef.current?.focus();
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-200 border border-slate-200 transition-all active:scale-95"
                >
                  {roleText(s.label)}
                </button>
              ))}
            </div>
          </div>

          {/* 에러 메시지 알림 박스 */}
          {errorMessage && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-start space-x-2 animate-in fade-in duration-150">
              <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <div className="flex-1 leading-relaxed">
                <span className="font-bold">분석 안내: </span>
                {roleText(errorMessage || "")}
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
            disabled={!canSubmit}
            className="flex items-center space-x-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-indigo-600 via-blue-600 to-indigo-700 hover:from-indigo-700 hover:to-blue-700 active:scale-95 transition-all shadow-md disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-white" />
                <span>{roleText(loadingMessage || "")}</span>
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
