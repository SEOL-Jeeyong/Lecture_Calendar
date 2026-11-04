"use client";

import React from "react";
import {
  ChevronLeft,
  ChevronRight,
  Calendar as CalIcon,
  LayoutGrid,
  CalendarRange,
  Undo2,
  History,
  GraduationCap,
} from "lucide-react";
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
  onOpenVersionHistory?: () => void;
  monthlyLectureOnly?: boolean;
  onToggleMonthlyLectureOnly?: (checked: boolean) => void;
  rightAction?: React.ReactNode;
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
  onOpenVersionHistory,
  monthlyLectureOnly = false,
  onToggleMonthlyLectureOnly,
  rightAction,
}) => {
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth() + 1;
  const weekOfMonth = getWeekOfMonth(currentDate, { weekStartsOn: 0 });
  const navLabelText = viewMode === "week" ? `${month}월${weekOfMonth}주` : `${month}월`;

  // 주간 범위 계산 (예: 11.1 ~ 11.7)
  const weekStart = startOfWeek(currentDate, { weekStartsOn: 0 });
  const weekEnd = endOfWeek(currentDate, { weekStartsOn: 0 });
  const weekRangeText = `${format(weekStart, "M.d", { locale: ko })} ~ ${format(weekEnd, "M.d", { locale: ko })}`;

  return (
    <div className="flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 sm:gap-3 bg-white rounded-xl px-2.5 sm:px-4 py-1.5 sm:py-2 border border-slate-200/80 shadow-xs">
      {/* 1. 좌측 영역: 날짜 확인 + 날짜 이동 그룹 (현재 연월 + [< 11월1주 (11.1~11.7) >] + [오늘] 통합 배치) */}
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
        {/* 현재 연월 표시 (월 자리수 변화나 주간/월간 전환 시에도 우측 버튼이 흔들리지 않도록 최소 너비 고정) */}
        <div className="flex items-center space-x-1.5 sm:space-x-2 min-w-[105px] sm:min-w-[132px] shrink-0">
          <CalIcon className="w-4 h-4 sm:w-5 sm:h-5 text-blue-600 shrink-0" />
          <h2 suppressHydrationWarning className="text-sm sm:text-lg font-bold text-slate-800 tracking-tight whitespace-nowrap">
            {year}년 {month}월
          </h2>
        </div>

        {/* 주간/월간 이동 네비게이션 단추 + 오늘 버튼 (주간/월간 전환 시에도 가로·세로 크기 100% 고정) */}
        <div className="flex items-center space-x-1 sm:space-x-1.5 shrink-0">
          <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-xl border border-slate-200/70 shadow-2xs select-none">
            <div className="relative flex items-center w-[128px] sm:w-[152px] h-8 sm:h-9 bg-white rounded-[10px] border border-slate-200/80 shadow-2xs overflow-hidden">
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

              {/* 중앙 주/월 표시 라벨 (주간: '11월1주' 아래에 '11.1 ~ 11.7' 2단 표시 / 월간: '11월' 단독 중앙 표시) */}
              <div
                suppressHydrationWarning
                className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center whitespace-nowrap"
              >
                {viewMode === "week" ? (
                  <>
                    <div className="flex items-center space-x-1 leading-none">
                      <CalIcon className="w-3 h-3 text-blue-600 shrink-0" />
                      <span suppressHydrationWarning className="font-bold text-slate-800 text-[11px] sm:text-xs tracking-tight">
                        {navLabelText}
                      </span>
                    </div>
                    <span
                      suppressHydrationWarning
                      className="mt-0.5 px-1.5 py-[1px] rounded-full bg-blue-50/90 text-[10px] sm:text-[10.5px] font-extrabold text-blue-600 leading-none tracking-tight"
                    >
                      {weekRangeText}
                    </span>
                  </>
                ) : (
                  <div className="flex items-center space-x-1">
                    <CalIcon className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span suppressHydrationWarning className="font-bold text-slate-700 text-xs sm:text-sm">
                      {navLabelText}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 오늘 버튼 */}
          <button
            type="button"
            onClick={onToday}
            className="px-2.5 sm:px-3 h-8 sm:h-9 text-xs sm:text-sm font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-all active:scale-95 border border-slate-200/50 whitespace-nowrap"
          >
            오늘
          </button>
        </div>
      </div>

      {/* 2. 중앙 영역: 화면 보기(View) 그룹 ([주간/월간 캘린더] + [강의 일정만 보기]) */}
      <div className="flex items-center gap-1.5 sm:gap-2">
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

        {/* 강의 일정만 보기 체크박스 (데스크톱에서 보기 그룹과 나란히 배치) */}
        {onToggleMonthlyLectureOnly && (
          <label
            className={`hidden sm:flex items-center space-x-1.5 px-3 h-8 sm:h-9 rounded-xl text-xs font-bold border cursor-pointer select-none transition-all whitespace-nowrap ${
              monthlyLectureOnly
                ? "bg-blue-600 text-white border-blue-600 shadow-sm"
                : "bg-slate-50 text-slate-700 border-slate-200/80 hover:bg-blue-50 hover:border-blue-300"
            }`}
            title="체크 시 개인/일반 일정을 숨기고 강의 일정만 표시합니다"
          >
            <input
              type="checkbox"
              checked={monthlyLectureOnly}
              onChange={(e) => onToggleMonthlyLectureOnly(e.target.checked)}
              className="w-3.5 h-3.5 rounded accent-blue-600 cursor-pointer"
            />
            <GraduationCap className="w-3.5 h-3.5 shrink-0" />
            <span>강의 일정만 보기</span>
          </label>
        )}
      </div>

      {/* 3. 우측 영역: 되돌리기 & 버전 관리 그룹 ([↩ 되돌리기] + [🕒 버전기록]) */}
      <div className="flex items-center space-x-1.5 shrink-0 ml-auto lg:ml-0">
        {/* 일정표 수정 1단계 되돌리기(실행취소) 버튼 */}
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
            className={`flex items-center space-x-1 px-2.5 sm:px-3 h-8 sm:h-9 text-xs sm:text-sm font-bold rounded-xl transition-all border whitespace-nowrap ${
              canUndo
                ? "text-amber-800 bg-amber-50 hover:bg-amber-100 border-amber-300 shadow-2xs active:scale-95 cursor-pointer"
                : "text-slate-300 bg-slate-50 border-slate-200/60 cursor-not-allowed"
            }`}
          >
            <Undo2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="hidden xs:inline sm:inline">되돌리기</span>
          </button>
        )}

        {/* 버전 기록 및 특정 시점 복원 버튼 */}
        {onOpenVersionHistory && (
          <button
            type="button"
            onClick={onOpenVersionHistory}
            className="flex items-center space-x-1.5 px-2.5 sm:px-3 h-8 sm:h-9 rounded-xl text-xs sm:text-sm font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200/80 active:scale-95 transition-all shadow-2xs whitespace-nowrap cursor-pointer"
            title="일정 수정 버전 기록 조회 및 특정 시점으로 복원"
          >
            <History className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-indigo-600 shrink-0" />
            <span className="hidden sm:inline">버전기록</span>
          </button>
        )}

        {rightAction && (
          <div className="hidden sm:flex items-center justify-end shrink-0">
            {rightAction}
          </div>
        )}
      </div>
    </div>
  );
};
