"use client";
import { useUserRole } from "@/components/UserRoleProvider";

import React, { useState } from "react";
import { LectureItem } from "@/types/lecture";
import { formatCurrency, formatDateTimeRange } from "@/lib/utils";
import { useModalEscape } from "@/lib/useModalEscape";
import { useBackdropClose } from "@/lib/useBackdropClose";
import {
  mergeConsecutiveLectures,
  extractLectureCountFromSummary,
  applyLectureCountToSummary,
} from "@/lib/parser";
import { ParseImageMeta } from "@/components/ImageParserDropzone";
import {
  X,
  CheckSquare,
  Square,
  CalendarPlus,
  Loader2,
  Building,
  User,
  MapPin,
  Clock,
  AlertTriangle,
} from "lucide-react";

interface BatchImportModalProps {
  items: Partial<LectureItem>[];
  isOpen: boolean;
  onClose: () => void;
  onImport: (selectedItems: Partial<LectureItem>[]) => Promise<void>;
  parseMeta?: ParseImageMeta | null;
  onOpenSettings?: () => void;
  geminiApiKey?: string;
}

export const BatchImportModal: React.FC<BatchImportModalProps> = ({
  items,
  isOpen,
  onClose,
  onImport,
  parseMeta,
  onOpenSettings,
  geminiApiKey,
}) => {
  const { roleText } = useUserRole();
  const [selectedIndices, setSelectedIndices] = useState<number[]>(
    items.map((_, i) => i)
  );
  const [editingItems, setEditingItems] = useState<Partial<LectureItem>[]>(items);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 날짜/시간 문자열에서 datetime-local 입력용(YYYY-MM-DDTHH:mm) 포맷 추출
  const toDateTimeLocalValue = (dt?: string): string => {
    if (!dt) return "";
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(dt) && !dt.endsWith("Z")) {
      return dt.substring(0, 16);
    }
    const parsed = new Date(dt);
    if (isNaN(parsed.getTime())) return dt.substring(0, 16);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
  };

  // 시작 일시 기준 기본 종료 일시(+1시간) 생성 헬퍼
  const getDefaultEndDateTime = (startDt?: string): string => {
    const startLocal = toDateTimeLocalValue(startDt);
    if (!startLocal) return "";
    const parsed = new Date(startLocal);
    if (isNaN(parsed.getTime())) return "";
    const end = new Date(parsed.getTime() + 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}T${pad(end.getHours())}:${pad(end.getMinutes())}:00`;
  };

  // 종료 일시 문자열에서 time 입력용(HH:mm) 포맷 추출
  const toEndTimeValue = (endDt?: string, startDt?: string): string => {
    const target = endDt || getDefaultEndDateTime(startDt);
    if (!target) return "10:00";
    const timeMatch = target.match(/T(\d{2}:\d{2})/);
    if (timeMatch && !target.endsWith("Z")) {
      return timeMatch[1];
    }
    const parsed = new Date(target);
    if (isNaN(parsed.getTime())) return "10:00";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
  };

  // 모달이 열릴 때 items 동기화 (종료 일시가 비어있으면 시작 일시 +1시간으로 기본값 보완, 연속강의 자동 병합 적용)
  React.useEffect(() => {
    const normalized = mergeConsecutiveLectures(
      items.map((it) => ({
        ...it,
        summary: it.summary || `[강의] ${it.organization || "출강"}`,
        endDateTime: it.endDateTime || getDefaultEndDateTime(it.startDateTime),
      }))
    );
    setEditingItems(normalized);
    setSelectedIndices(normalized.map((_, i) => i));
  }, [items]);

  // Esc 키로 닫기 (중첩 모달 스택 지원)
  useModalEscape(isOpen && items.length > 0, onClose, 10);
  const { backdropProps, contentProps } = useBackdropClose(onClose);

  if (!isOpen || items.length === 0) return null;

  const toggleSelect = (index: number) => {
    setSelectedIndices((prev) =>
      prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index]
    );
  };

  const toggleAll = () => {
    if (selectedIndices.length === editingItems.length) {
      setSelectedIndices([]);
    } else {
      setSelectedIndices(editingItems.map((_, i) => i));
    }
  };

  const handleFieldChange = (index: number, field: keyof LectureItem, value: any) => {
    setEditingItems((prev) => {
      const copy = [...prev];
      const current = copy[index];
      const nextItem: Partial<LectureItem> = { ...current, [field]: value };

      // 기관명 수정 시 일정 제목(summary)에도 반영하되, 연속강의 개수 표시 `(2)`, `(4)` 등은 그대로 유지
      if (field === "organization") {
        const count = extractLectureCountFromSummary(current.summary);
        const newOrg = String(value || "").trim();
        nextItem.summary = applyLectureCountToSummary(
          `[강의] ${newOrg || "출강"}`,
          count
        );
      }

      copy[index] = nextItem;
      return copy;
    });
  };

  // 시작 일시 변경 시: 기존 수업 소요시간(기본 1시간) 또는 종료시간 날짜를 함께 동기화
  const handleStartDateTimeChange = (index: number, newStartLocal: string) => {
    setEditingItems((prev) => {
      const copy = [...prev];
      const current = copy[index];
      if (!newStartLocal) {
        copy[index] = { ...current, startDateTime: "" };
        return copy;
      }

      const prevStartMs = current.startDateTime ? new Date(current.startDateTime).getTime() : NaN;
      const prevEndMs = current.endDateTime ? new Date(current.endDateTime).getTime() : NaN;
      const durationMs =
        !isNaN(prevStartMs) && !isNaN(prevEndMs) && prevEndMs > prevStartMs
          ? prevEndMs - prevStartMs
          : 60 * 60 * 1000;

      const newStartDate = new Date(newStartLocal);
      let nextEndDateTime = current.endDateTime || "";

      if (!isNaN(newStartDate.getTime())) {
        const nextEndDate = new Date(newStartDate.getTime() + durationMs);
        const pad = (n: number) => String(n).padStart(2, "0");
        nextEndDateTime = `${nextEndDate.getFullYear()}-${pad(nextEndDate.getMonth() + 1)}-${pad(nextEndDate.getDate())}T${pad(nextEndDate.getHours())}:${pad(nextEndDate.getMinutes())}:00`;
      }

      copy[index] = {
        ...current,
        startDateTime: newStartLocal,
        endDateTime: nextEndDateTime,
      };
      return copy;
    });
  };

  // 종료 시간(HH:mm) 변경 시: 시작 일시의 날짜(YYYY-MM-DD)와 결합하여 endDateTime 업데이트
  const handleEndTimeChange = (index: number, newEndTime: string) => {
    if (!newEndTime) return;
    setEditingItems((prev) => {
      const copy = [...prev];
      const current = copy[index];
      const startLocal = toDateTimeLocalValue(current.startDateTime);
      const datePrefix =
        startLocal && startLocal.includes("T")
          ? startLocal.split("T")[0]
          : new Date().toISOString().substring(0, 10);

      copy[index] = {
        ...current,
        endDateTime: `${datePrefix}T${newEndTime}:00`,
      };
      return copy;
    });
  };

  const handleSubmit = async () => {
    const chosen = editingItems.filter((_, idx) => selectedIndices.includes(idx));
    if (chosen.length === 0) {
      alert(roleText(String("등록할 일정을 하나 이상 선택해 주세요.")));
      return;
    }

    setIsSubmitting(true);
    try {
      await onImport(chosen);
      onClose();
    } catch (err) {
      alert(roleText(String("일괄 등록 중 오류가 발생했습니다.")));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      {...backdropProps}
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/25 overflow-hidden overscroll-contain cursor-pointer"
    >
      <div
        {...contentProps}
        className="relative w-full max-w-4xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden sm:my-8 max-h-[90dvh] sm:max-h-[90vh] flex flex-col cursor-default"
      >
        {/* 헤더 */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <CalendarPlus className="w-5 h-5 text-blue-600" />
              <span>이미지에서 추출된 일정 일괄 등록 ({editingItems.length}건)</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              추출된 항목을 검토 및 수정 후 구글 캘린더에 한 번에 등록하세요.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-slate-200 text-slate-500 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 일괄 선택 바 */}
        <div className="px-6 py-2.5 bg-blue-50/50 border-b border-blue-100 flex items-center justify-between text-xs font-semibold text-slate-700">
          <button
            type="button"
            onClick={toggleAll}
            className="flex items-center space-x-1.5 text-blue-600 hover:text-blue-800"
          >
            {selectedIndices.length === editingItems.length ? (
              <CheckSquare className="w-4 h-4" />
            ) : (
              <Square className="w-4 h-4" />
            )}
            <span>
              전체 선택 ({selectedIndices.length}/{editingItems.length}건)
            </span>
          </button>
          <div className="flex items-center gap-2">
            {parseMeta?.source === "local-ocr" ? (
              parseMeta?.hasApiKey || Boolean(geminiApiKey && geminiApiKey.trim().length > 5) ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSettings?.();
                  }}
                  className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300 text-[11px] font-bold hover:bg-rose-200 transition-colors flex items-center gap-1"
                  title={
                    roleText((parseMeta?.message ||
                    "Gemini API 호출에 실패하여 로컬 OCR로 대체되었습니다. 클릭하여 API 키 설정을 확인하세요.") || "")
                  }
                >
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>
                    Gemini 호출 실패({parseMeta?.errorReason || "키/할당량 확인"}) · 로컬 OCR 대체됨 →
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSettings?.();
                  }}
                  className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[11px] font-bold hover:bg-amber-200 transition-colors"
                  title="클릭하여 Gemini API 키를 등록하면 표/주소/교실 인식률이 대폭 향상됩니다"
                >
                  로컬 OCR 추출됨 · Gemini 키 설정하기 →
                </button>
              )
            ) : (
              <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 text-[11px] font-bold">
                ✨ Gemini Vision AI 정밀 추출
              </span>
            )}
            <span className="hidden sm:inline">선택된 일정만 캘린더에 생성됩니다</span>
          </div>
        </div>

        {/* Gemini API 키가 등록되어 있으나 호출 실패로 로컬 OCR 폴백된 경우 상세 안내 배너 */}
        {parseMeta?.source === "local-ocr" &&
          (parseMeta?.hasApiKey || Boolean(geminiApiKey && geminiApiKey.trim().length > 5)) &&
          parseMeta?.message && (
            <div className="px-6 py-2 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-2 text-xs text-rose-800">
              <div className="flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                <span>{roleText((parseMeta.message) || "")}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettings?.();
                }}
                className="shrink-0 font-bold underline hover:text-rose-950"
              >
                API 키 확인
              </button>
            </div>
          )}

        {/* 추출된 일정 리스트 */}
        <div
          className="p-4 sm:p-6 overflow-y-auto overscroll-contain touch-pan-y space-y-4 flex-1 min-h-0 text-sm"
          style={{ WebkitOverflowScrolling: "touch" }}
        >
          {editingItems.map((it, idx) => {
            const isChecked = selectedIndices.includes(idx);
            return (
              <div
                key={idx}
                className={`p-4 rounded-2xl border transition-all ${
                  isChecked
                    ? "border-blue-300 bg-blue-50/20"
                    : "border-slate-200 opacity-60 bg-slate-50"
                }`}
              >
                <div className="flex items-start space-x-3">
                  <button
                    type="button"
                    onClick={() => toggleSelect(idx)}
                    className="mt-1 text-blue-600 hover:text-blue-700 shrink-0"
                  >
                    {isChecked ? (
                      <CheckSquare className="w-5 h-5" />
                    ) : (
                      <Square className="w-5 h-5 text-slate-400" />
                    )}
                  </button>

                  <div className="flex-1 grid grid-cols-1 sm:grid-cols-12 gap-3">
                    {/* 일정 제목 (연속강의 개수 표시 포함) */}
                    <div className="sm:col-span-4">
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">
                        일정 제목
                      </label>
                      <input
                        type="text"
                        value={it.summary || ""}
                        onChange={(e) => handleFieldChange(idx, "summary", e.target.value)}
                        placeholder={roleText("[강의] 기관명 (연속 시 (2), (4) 등)")}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-bold text-blue-700"
                      />
                    </div>

                    {/* 기관명 & 학교 */}
                    <div className="sm:col-span-3">
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">
                        기관명 / 학교
                      </label>
                      <input
                        type="text"
                        value={it.organization || ""}
                        onChange={(e) => handleFieldChange(idx, "organization", e.target.value)}
                        placeholder="기관명"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800"
                      />
                    </div>

                    {/* 시작 일시 */}
                    <div className="sm:col-span-3">
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">
                        시작 일시
                      </label>
                      <input
                        type="datetime-local"
                        value={toDateTimeLocalValue(it.startDateTime)}
                        onChange={(e) => handleStartDateTimeChange(idx, e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800"
                      />
                    </div>

                    {/* 종료 시간 */}
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">
                        종료 시간
                      </label>
                      <input
                        type="time"
                        value={toEndTimeValue(it.endDateTime, it.startDateTime)}
                        onChange={(e) => handleEndTimeChange(idx, e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800"
                      />
                    </div>

                    {/* 담당자 & 연락처 & 강사료 & 주소 */}
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">
                        담당자
                      </label>
                      <input
                        type="text"
                        value={it.contactPerson || ""}
                        onChange={(e) => handleFieldChange(idx, "contactPerson", e.target.value)}
                        placeholder="담당자 이름"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">
                        연락처
                      </label>
                      <input
                        type="text"
                        value={it.contactPhone1 || ""}
                        onChange={(e) => handleFieldChange(idx, "contactPhone1", e.target.value)}
                        placeholder="010-0000-0000"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                      />
                    </div>

                    {/* 장소 / 주소 및 강의장소, 대상 연령/인원 */}
                    <div className="sm:col-span-5">
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">
                        기관주소
                      </label>
                      <input
                        type="text"
                        value={it.orgAddress || ""}
                        onChange={(e) => handleFieldChange(idx, "orgAddress", e.target.value)}
                        placeholder="도로명 또는 지번 주소"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                      />
                    </div>

                    {/* 강사료 */}
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">
                        강사료 (원)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={it.fee ? Number(it.fee).toLocaleString("ko-KR") : ""}
                        onChange={(e) => {
                          const rawDigits = e.target.value.replace(/[^0-9]/g, "");
                          handleFieldChange(idx, "fee", rawDigits ? parseInt(rawDigits, 10) : 0);
                        }}
                        placeholder="0"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-bold text-emerald-700"
                      />
                    </div>

                    {/* 강의장소 (교내/사내 구체적 장소) */}
                    <div className="sm:col-span-4">
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">
                        {roleText("강의장소\n                      ")}</label>
                      <input
                        type="text"
                        value={it.lectureLocation || ""}
                        onChange={(e) => handleFieldChange(idx, "lectureLocation", e.target.value)}
                        placeholder="예: 후관 1층 시청각실, 2층 방송실"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                      />
                    </div>

                    {/* 강의대상연령/학년 */}
                    <div className="sm:col-span-4">
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">
                        {roleText("강의대상연령/학년\n                      ")}</label>
                      <input
                        type="text"
                        value={it.targetAgeOrGrade || ""}
                        onChange={(e) => handleFieldChange(idx, "targetAgeOrGrade", e.target.value)}
                        placeholder="예: 초등 5학년, 전교생"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                      />
                    </div>

                    {/* 강의대상인원 */}
                    <div className="sm:col-span-4">
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">
                        {roleText("강의대상인원\n                      ")}</label>
                      <input
                        type="text"
                        value={it.targetHeadcount || ""}
                        onChange={(e) => handleFieldChange(idx, "targetHeadcount", e.target.value)}
                        placeholder="예: 64명, 1,137명"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* 하단 푸터 */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between shrink-0">
          <div className="text-xs font-semibold text-slate-600">
            총 <b className="text-blue-600">{selectedIndices.length}개</b> 일정 등록 예정
          </div>
          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-200 rounded-xl transition-colors"
            >
              취소
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={isSubmitting || selectedIndices.length === 0}
              className="flex items-center space-x-1.5 px-6 py-2.5 text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-md shadow-blue-500/20 active:scale-95 transition-all disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>등록 중...</span>
                </>
              ) : (
                <>
                  <CalendarPlus className="w-4 h-4" />
                  <span>구글 캘린더에 일괄 등록</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
