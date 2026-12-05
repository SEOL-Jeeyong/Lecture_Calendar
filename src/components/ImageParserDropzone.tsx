"use client";
import { useUserRole } from "@/components/UserRoleProvider";

import React, { useState, useEffect, useRef, forwardRef, useImperativeHandle } from "react";
import { UploadCloud, Sparkles, Loader2 } from "lucide-react";
import { LectureItem } from "@/types/lecture";
import { GEMINI_API_KEY_STORAGE_KEY, normalizeGeminiApiKey } from "@/lib/traffic";

export interface ParseImageMeta {
  source?: string;
  message?: string;
  hasApiKey?: boolean;
  errorReason?: string;
  model?: string;
}

export interface ImageParserDropzoneHandle {
  openFilePicker: () => void;
  processFile: (file: File) => void;
}

interface ImageParserDropzoneProps {
  onParsed: (items: Partial<LectureItem>[], meta?: ParseImageMeta) => void;
  compact?: boolean;
  hidden?: boolean;
  disabled?: boolean;
  geminiApiKey?: string;
  detailsOnly?: boolean;
}

// OCR 엔진은 탭에서 재사용하고 작업을 직렬화해 반복 초기화와 결과 혼선을 막는다.
let ocrWorkerPromise: Promise<any> | null = null;
let ocrQueue: Promise<unknown> = Promise.resolve();
let activeOcrProgress: ((msg: string) => void) | undefined;

// 브라우저에서 동적으로 Tesseract.js CDN 스크립트를 로드하여 한글+영문 OCR 수행
export async function runBrowserOcr(
  fileOrBase64: File | string,
  onProgress?: (msg: string) => void
): Promise<string> {
  if (typeof window === "undefined") return "";

  const win = window as any;
  if (!win.Tesseract) {
    onProgress?.("로컬 OCR 엔진(Tesseract)을 불러오는 중...");
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("OCR 스크립트 로드에 실패했습니다."));
      document.head.appendChild(script);
    });
  }

  const task = ocrQueue.then(async () => {
    activeOcrProgress = onProgress;
    onProgress?.("이미지에서 기관·주소·연락처를 읽는 중...");
    if (!ocrWorkerPromise) {
      ocrWorkerPromise = win.Tesseract.createWorker("kor+eng", 1, {
        logger: (m: any) => {
          if (m?.status === "recognizing text" && typeof m.progress === "number") {
            activeOcrProgress?.(`이미지 글자 인식 중... (${Math.round(m.progress * 100)}%)`);
          }
        },
      }).catch((error: unknown) => {
        ocrWorkerPromise = null;
        throw error;
      });
    }
    try {
      const worker = await ocrWorkerPromise;
      const result = await worker.recognize(fileOrBase64);
      return result?.data?.text || "";
    } finally {
      activeOcrProgress = undefined;
    }
  });
  ocrQueue = task.catch(() => undefined);
  return task;
}

export const ImageParserDropzone = forwardRef<ImageParserDropzoneHandle, ImageParserDropzoneProps>(({
  onParsed,
  compact = false,
  hidden = false,
  disabled = false,
  geminiApiKey,
  detailsOnly = false,
}, ref) => {
  const { roleText } = useUserRole();
  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const processingRef = useRef(false);

  useImperativeHandle(ref, () => ({
    processFile: (file: File) => { if (!isLoading) void processImage(file); },
    openFilePicker: () => {
      fileInputRef.current?.click();
    },
  }));

  // 이미지(또는 클립보드 텍스트) 전송 및 파싱 API 호출
  const processImage = async (fileOrBase64: File | string, pastedPlainText?: string) => {
    if (processingRef.current) return;
    processingRef.current = true;
    setIsLoading(true);
    setStatusMessage("AI 멀티모달 엔진이 배정표/강의 일정을 분석 중입니다...");

    try {
      const rawKey =
        geminiApiKey ||
        (typeof window !== "undefined"
          ? localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY) || ""
          : "");
      const savedGeminiKey = normalizeGeminiApiKey(rawKey);

      const buildFormData = (
        ocrText?: string,
        extra?: { skipGemini?: boolean; prevErrorReason?: string; prevErrorDetail?: string }
      ) => {
        const fd = new FormData();
        if (detailsOnly) fd.append("mode", "details");
        if (typeof fileOrBase64 === "string") {
          if (fileOrBase64) fd.append("base64", fileOrBase64);
        } else {
          fd.append("image", fileOrBase64);
        }
        if (savedGeminiKey) {
          fd.append("apiKey", savedGeminiKey);
        }
        if (ocrText) {
          fd.append("ocrText", ocrText);
        }
        if (extra?.skipGemini) {
          fd.append("skipGemini", "true");
        }
        if (extra?.prevErrorReason) {
          fd.append("prevErrorReason", extra.prevErrorReason);
        }
        if (extra?.prevErrorDetail) {
          fd.append("prevErrorDetail", extra.prevErrorDetail);
        }
        return fd;
      };

      // 세부정보는 날짜 없는 연락처 이미지도 로컬에서 먼저 처리한다.
      // 읽을 수 없는 사진/복잡한 배정표만 Vision으로 넘긴다.
      let localOcrText: string | undefined;
      if (detailsOnly && fileOrBase64) {
        try {
          localOcrText = await runBrowserOcr(fileOrBase64, setStatusMessage);
          if (localOcrText.trim()) {
            setStatusMessage("인식한 기관·주소·담당자 정보를 정리 중...");
            const localBody = new FormData();
            localBody.set("mode", "details");
            localBody.set("skipGemini", "true");
            localBody.set("ocrText", localOcrText);
            if (savedGeminiKey) localBody.set("apiKey", savedGeminiKey);
            const localResponse = await fetch("/api/parse-image", { method: "POST", body: localBody });
            const localData = await localResponse.json();
            if (localData.success && localData.items?.length) {
              onParsed(localData.items, { source: localData.source, message: localData.message });
              return;
            }
          }
        } catch {
          // OCR 리소스 로딩 실패 시 기존 Vision 분석 경로를 사용한다.
        }
        setStatusMessage("AI가 이미지의 세부정보를 확인 중...");
      }

      // 1차 요청: Gemini API 키가 서버(.env.local)나 로컬스토리지에 있으면 즉시 Vision 분석
      const res = await fetch("/api/parse-image", {
        method: "POST",
        body: buildFormData(pastedPlainText),
      });

      const data = await res.json();

      if (data.success && data.items && data.items.length > 0) {
        setStatusMessage(`총 ${data.items.length}건의 일정이 추출되었습니다!`);
        onParsed(data.items, {
          source: data.source,
          message: data.message,
          hasApiKey: data.hasApiKey ?? Boolean(savedGeminiKey),
          errorReason: data.errorReason,
          model: data.model,
        });
        return;
      }

      // 2차 폴백: Gemini API 키가 없거나 호출 실패하여 OCR이 필요한 경우 브라우저 OCR 작동
      if (data.needsOcr && fileOrBase64) {
        const ocrText = localOcrText ?? await runBrowserOcr(fileOrBase64, (msg) => setStatusMessage(msg));
        if (ocrText && ocrText.trim()) {
          setStatusMessage("추출된 텍스트에서 강의 일정을 구조화하는 중...");
          const ocrRes = await fetch("/api/parse-image", {
            method: "POST",
            body: buildFormData(ocrText, {
              skipGemini: true,
              prevErrorReason: data.errorReason,
              prevErrorDetail: data.message,
            }),
          });
          const ocrData = await ocrRes.json();

          if (ocrData.success && ocrData.items && ocrData.items.length > 0) {
            setStatusMessage(`총 ${ocrData.items.length}건의 일정이 추출되었습니다!`);
            onParsed(ocrData.items, {
              source: ocrData.source,
              message: ocrData.message || data.message,
              hasApiKey: ocrData.hasApiKey ?? Boolean(savedGeminiKey),
              errorReason: ocrData.errorReason || data.errorReason,
              model: ocrData.model,
            });
            return;
          }
        }
      }

      alert(
        roleText(String(data.message ||
          "이미지에서 일정을 추출하지 못했습니다. 상단 설정에서 Gemini API 키를 등록하시면 더 정확하게 인식됩니다."))
      );
    } catch (err) {
      console.error(err);
      alert(roleText(String("이미지 분석 중 오류가 발생했습니다.")));
    } finally {
      processingRef.current = false;
      setIsLoading(false);
      setTimeout(() => setStatusMessage(null), 3000);
    }
  };

  const processImageRef = useRef(processImage);
  processImageRef.current = processImage;

  // 전역 클립보드 Ctrl+V 감지 (입력창 내부 붙여넣기 및 disabled 상태는 방해하지 않음)
  useEffect(() => {
    if (disabled) return;

    const handlePaste = (e: ClipboardEvent) => {
      if (document.querySelector('[data-ai-prompt-modal="open"]')) {
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      const items = e.clipboardData?.items;
      if (!items) return;

      const plainText = e.clipboardData?.getData("text/plain") || "";

      for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf("image") !== -1) {
          const blob = items[i].getAsFile();
          if (blob) {
            processImageRef.current(blob, plainText || undefined);
            return;
          }
        }
      }

      // 만약 이미지 없이 엑셀/표 행 텍스트만 복사해서 Ctrl+V 한 경우에도 일정 파싱 지원
      if (plainText && plainText.trim().length >= 6) {
        processImageRef.current("", plainText);
      }
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [disabled]);

  // 드래그 앤 드롭 핸들러
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const file = e.dataTransfer.files[0];
      if (file.type.startsWith("image/")) {
        processImage(file);
      }
    }
  };

  // 숨김 모드: 화면에 박스를 표시하지 않고 파일 업로드 input 및 분석 중 상태 배너만 제공
  if (hidden) {
    return (
      <>
        <input
          type="file"
          ref={fileInputRef}
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files[0]) {
              processImage(e.target.files[0]);
              e.target.value = "";
            }
          }}
        />
        {isLoading && (
          <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[75] px-4 py-2.5 rounded-full bg-blue-600 text-white text-xs sm:text-sm font-bold shadow-xl flex items-center gap-2 whitespace-nowrap animate-in fade-in slide-in-from-bottom-2 duration-150">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>{roleText(statusMessage || "AI가 파일을 분석하여 강의 일정을 추출 중입니다...")}</span>
          </div>
        )}
      </>
    );
  }

  // 컴팩트 모드: 상단 네비게이션 바 우측에 쏙 들어가는 인라인 슬림 드롭존
  if (compact) {
    return (
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        className={`relative rounded-xl border border-dashed px-2.5 sm:px-3 py-1.5 h-9 sm:h-10 flex items-center gap-1.5 sm:gap-2 transition-all cursor-pointer select-none shrink-0 ${
          isDragging
            ? "border-blue-500 bg-blue-50/90 text-blue-700 shadow-sm"
            : "border-slate-300 hover:border-blue-400 bg-slate-50/80 hover:bg-blue-50/40 text-slate-700"
        }`}
        title="카카오톡/엑셀 배정표 캡처 후 Ctrl+V로 붙여넣거나 이미지를 드래그하세요."
      >
        <input
          type="file"
          ref={fileInputRef}
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files[0]) {
              processImage(e.target.files[0]);
              e.target.value = "";
            }
          }}
        />

        <div className="flex items-center space-x-1.5 text-blue-600 shrink-0">
          {isLoading ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Sparkles className="w-4 h-4" />
          )}
        </div>

        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-xs font-bold text-slate-700 whitespace-nowrap">
            {isLoading ? (
              <span className="text-blue-600 animate-pulse">
                {roleText(statusMessage || "AI 분석 중...")}
              </span>
            ) : (
              "배정표 파싱"
            )}
          </span>
          {!isLoading && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 font-semibold border border-amber-200 hidden lg:inline whitespace-nowrap">
              Ctrl+V
            </span>
          )}
        </div>

        {!isLoading && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
            disabled={isLoading}
            className="flex items-center space-x-1 px-2 py-1 rounded-lg text-xs font-semibold text-blue-700 bg-blue-100/80 hover:bg-blue-200/80 transition-colors shrink-0 ml-0.5"
          >
            <UploadCloud className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">이미지 선택</span>
          </button>
        )}
      </div>
    );
  }

  // 기본 배너 모드 (단독 사용 시)
  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative rounded-2xl border-2 border-dashed p-4 transition-all text-center ${
        isDragging
          ? "border-blue-500 bg-blue-50/70"
          : "border-slate-300 hover:border-blue-400 bg-white"
      }`}
    >
      <input
        type="file"
        ref={fileInputRef}
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files[0]) {
            processImage(e.target.files[0]);
            e.target.value = "";
          }
        }}
      />

      <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center space-x-3 text-left">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            {isLoading ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <Sparkles className="w-5 h-5" />
            )}
          </div>
          <div>
            <div className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
              <span>캡처 이미지 / 배정표 표 자동 파싱</span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-amber-50 text-amber-700 font-semibold border border-amber-200">
                Ctrl + V 지원
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              카카오톡/엑셀 배정표를 캡처 후 <b>Ctrl+V</b>로 붙여넣거나 이미지를 드래그하세요.
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2 shrink-0">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isLoading}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 transition-colors"
          >
            <UploadCloud className="w-4 h-4" />
            <span>이미지 선택</span>
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="mt-2 text-xs font-semibold text-blue-600 animate-pulse">
          {roleText(statusMessage || "")}
        </div>
      )}
    </div>
  );
});

ImageParserDropzone.displayName = "ImageParserDropzone";
