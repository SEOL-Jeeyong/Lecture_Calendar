"use client";

import React from "react";
import { ChevronLeft, ChevronRight, Calendar as CalIcon, LayoutGrid, CalendarRange, Undo2 } from "lucide-react";
import { startOfWeek, endOfWeek, getWeekOfMonth, format } from "date-fns";
import { ko } from "date-fns/locale";

export type ViewMode = "week" | "month";

interface MonthNavigatorProps {
  currentDate: Date;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  canUndo?: boolean;
  undoLabel?: string;
  onUndo?: () => void;
  rightAction?: React.ReactNode; // 우측에 배치될 액션 (예: 캡처 이미지 파싱 창)
}

export const MonthNavigator: React.FC<MonthNavigatorProps> = ({
  currentDate,
  viewMode,
  onChangeViewMode,
  onPrev,
  onNext,
  onToday,
  canUndo = false,
  undoLabel,
  onUndo,
  rightAction,
}) => {
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth() + 1;
  const weekOfMonth = getWeekOfMonth(currentDate, { weekStartsOn: 0 });
  const navLabelText = viewMode === "week" ? `${month}월${weekOfMonth}주` : `${month}월`;

  // 주간 범위 계산 (예: 11.15 ~ 11.21)
  const weekStart = startOfWeek(currentDate, { weekStartsOn: 0 });
  const weekEnd = endOfWeek(currentDate, { weekStartsOn: 0 });
  const weekRangeText = `${format(weekStart, "M.d", { locale: ko })} ~ ${format(weekEnd, "M.d", { locale: ko })}`;

  return (
    <div className="flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 sm:gap-3 bg-white rounded-xl px-2.5 sm:px-4 py-1.5 sm:py-2 border border-slate-200/80 shadow-xs">
      {/* 1. 좌측 영역: 날짜 제목 및 주간 범위 */}
      <div className="flex items-center space-x-1.5 sm:space-x-2.5 shrink-0">
        <div className="flex items-center space-x-1.5 sm:space-x-2">
          <CalIcon className="w-4 h-4 sm:w-5 sm:h-5 text-blue-600 shrink-0" />
          <h2 suppressHydrationWarning className="text-sm sm:text-lg font-bold text-slate-800 tracking-tight whitespace-nowrap">
            {year}년 {month}월
          </h2>
        </div>
        {viewMode === "week" && (
          <span suppressHydrationWarning className="text-[11px] sm:text-xs font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-100 whitespace-nowrap">
            {weekRangeText}
          </span>
        )}
      </div>

      {/* 2. 중앙 영역: 뷰 모드 토글(주간 캘린더/월간 캘린더), 오늘 버튼, 이전/다음 화살표 */}
      <div className="flex items-center justify-between sm:justify-center gap-1.5 sm:space-x-2 w-full sm:w-auto sm:mx-auto">
        {/* 주간 캘린더 vs 월간 캘린더 토글 */}
        <div className="flex bg-slate-100 p-0.5 sm:p-1 rounded-xl h-8 sm:h-9 items-center text-[11px] sm:text-xs font-semibold border border-slate-200/50">
          <button
            type="button"
            onClick={() => onChangeViewMode("week")}
            className={`flex items-center space-x-1 px-2.5 sm:px-3 h-full rounded-lg transition-all whitespace-nowrap ${
              viewMode === "week"
                ? "bg-white text-blue-600 shadow-xs font-bold"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <CalendarRange className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span>주간</span>
            <span className="hidden sm:inline">캘린더</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode("month")}
            className={`flex items-center space-x-1 px-2.5 sm:px-3 h-full rounded-lg transition-all whitespace-nowrap ${
              viewMode === "month"
                ? "bg-white text-blue-600 shadow-xs font-bold"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span>월간</span>
            <span className="hidden sm:inline">캘린더</span>
          </button>
        </div>

        <div className="flex items-center space-x-1">
          {/* 일정표 수정 1단계 되돌리기(뒤로가기) 버튼 (PC/스마트폰 공통) */}
          {onUndo && (
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              title={
                canUndo
                  ? `방금 수정한 작업 한 칸 되돌리기${undoLabel ? ` (${undoLabel})` : ""}`
                  : "되돌릴 최근 일정 수정 내역이 없습니다"
              }
              className={`flex items-center space-x-1 px-2 sm:px-3 h-8 sm:h-9 text-xs sm:text-sm font-bold rounded-xl transition-all border whitespace-nowrap ${
                canUndo
                  ? "text-amber-800 bg-amber-50 hover:bg-amber-100 border-amber-300 shadow-2xs active:scale-95 cursor-pointer"
                  : "text-slate-300 bg-slate-50 border-slate-200/60 cursor-not-allowed"
              }`}
            >
              <Undo2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="hidden xs:inline sm:inline">되돌리기</span>
            </button>
          )}

          {/* 오늘 버튼 */}
          <button
            type="button"
            onClick={onToday}
            className="px-2.5 sm:px-3.5 h-8 sm:h-9 text-xs sm:text-sm font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-all active:scale-95 border border-slate-200/50 whitespace-nowrap"
          >
            오늘
          </button>

          {/* 주간/월간 이동 네비게이션 단추 (주간: '11월1주', 월간: '11월') */}
          <div className="inline-flex items-center p-0.5 sm:p-1 bg-slate-100 rounded-xl border border-slate-200/70 shadow-2xs select-none">
            <div className="relative flex items-center w-[124px] sm:w-[148px] h-7 sm:h-8 bg-white rounded-lg border border-slate-200/80 shadow-2xs overflow-hidden">
              {/* 왼쪽 절반 전체 클릭 영역: 이전 주/달 이동 */}
              <button
                type="button"
                onClick={onPrev}
                title={viewMode === "week" ? "이전 주" : "이전 달"}
                className="flex-1 h-full flex items-center justify-start pl-2 sm:pl-2.5 text-slate-500 hover:text-blue-600 hover:bg-slate-100/80 active:bg-slate-200/70 transition-colors cursor-pointer group"
              >
                <ChevronLeft className="w-3.5 h-3.5 stroke-[2.5] group-active:scale-90 transition-transform" />
              </button>

              {/* 오른쪽 절반 전체 클릭 영역: 다음 주/달 이동 */}
              <button
                type="button"
                onClick={onNext}
                title={viewMode === "week" ? "다음 주" : "다음 달"}
                className="flex-1 h-full flex items-center justify-end pr-2 sm:pr-2.5 text-slate-500 hover:text-blue-600 hover:bg-slate-100/80 active:bg-slate-200/70 transition-colors cursor-pointer group"
              >
                <ChevronRight className="w-3.5 h-3.5 stroke-[2.5] group-active:scale-90 transition-transform" />
              </button>

              {/* 중앙 주/월 표시 라벨 (pointer-events-none으로 좌/우 절반 버튼 터치 방해 없음) */}
              <div
                suppressHydrationWarning
                className="pointer-events-none absolute inset-0 flex items-center justify-center space-x-1 font-bold text-slate-700 whitespace-nowrap text-xs"
              >
                <CalIcon className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span suppressHydrationWarning>{navLabelText}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 3. 우측 영역: 캡처 이미지 파싱 창 슬롯 (데스크톱에서 표시, 모바일은 접이식 도구함으로 이동) */}
      {rightAction && (
        <div className="hidden sm:flex items-center justify-end shrink-0">
          {rightAction}
        </div>
      )}
    </div>
  );
};
