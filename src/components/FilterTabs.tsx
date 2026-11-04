"use client";

import React from "react";
import { BarChart3, ChevronLeft, ChevronRight, Calendar } from "lucide-react";

export type FilterType = "all" | "completed" | "uncompleted" | "unpaid" | "paid";

export interface FilterTabsProps {
  /** 현재 통계 기준 날짜 */
  currentDate?: Date;
  /** 이전 달 이동 콜백 */
  onPrevMonth?: () => void;
  /** 다음 달 이동 콜백 */
  onNextMonth?: () => void;
  /** 오늘(이번 달)로 이동 콜백 */
  onResetToday?: () => void;
  /** 수납 완료 건수 */
  paidCount?: number;
  /** 해당 월 총 강의 건수 */
  totalCount?: number;
  /** 정산 및 강의 현황 팝업 열기 콜백 */
  onOpenStats?: () => void;

  // 하위 호환성 유지용 옵셔널 props
  currentFilter?: FilterType;
  onChangeFilter?: (filter: FilterType) => void;
  counts?: {
    all: number;
    completed: number;
    uncompleted: number;
    unpaid: number;
    paid: number;
  };
}

/**
 * 월 이동 옵션 및 수납확인 요약 컴포넌트
 * - 월 이동(<, >, 연월 클릭 시 이번 달 복귀)으로 월단위 통계 조회 가능
 * - '수납확인 0/23' 형태로 간결하게 요약 표시
 * - 클릭 시 상세 정산 및 강의 현황 팝업(DashboardStatsModal) 오픈
 */
export const FilterTabs: React.FC<FilterTabsProps> = ({
  currentDate = new Date(),
  onPrevMonth,
  onNextMonth,
  onResetToday,
  paidCount = 0,
  totalCount = 0,
  onOpenStats,
}) => {
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth() + 1;
  const yearMonthText = `${year}년 ${month}월`;

  return (
    <div className="flex items-center space-x-1.5 p-1 bg-slate-100 rounded-xl text-xs font-medium border border-slate-200/70 shadow-2xs select-none">
      {/* 1. 월 이동 네비게이션 옵션 (수납확인 박스와 동일한 세로 높이 h-9 적용) */}
      <div className="flex items-center h-9 space-x-0.5 bg-white rounded-lg px-1 border border-slate-200/80 shadow-2xs">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPrevMonth?.();
          }}
          title="이전 달 통계로 이동"
          className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-slate-100 rounded transition-colors active:scale-90"
        >
          <ChevronLeft className="w-3.5 h-3.5 stroke-[2.5]" />
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onResetToday?.();
          }}
          title="클릭 시 오늘(이번 달)로 이동"
          className="flex items-center space-x-1 px-2 py-1 font-bold text-slate-700 hover:text-blue-600 hover:bg-blue-50/60 rounded transition-colors whitespace-nowrap text-xs active:scale-95"
        >
          <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
          <span>{yearMonthText}</span>
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onNextMonth?.();
          }}
          title="다음 달 통계로 이동"
          className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-slate-100 rounded transition-colors active:scale-90"
        >
          <ChevronRight className="w-3.5 h-3.5 stroke-[2.5]" />
        </button>
      </div>

      {/* 구분 세로선 */}
      <div className="h-5 w-px bg-slate-300 mx-0.5 shrink-0" />

      {/* 2. '수납확인 0/23' 요약 뱃지 (클릭 시 상세 모달 오픈, 월 표시 박스와 동일한 세로 높이 h-9 및 얇은 빨간색 외곽선 적용) */}
      <button
        type="button"
        onClick={() => onOpenStats?.()}
        title={`클릭하여 ${yearMonthText} 정산 및 강의 현황 상세 팝업 보기`}
        className="flex items-center h-9 space-x-1.5 px-3 bg-white hover:bg-blue-50 text-slate-700 hover:text-blue-700 rounded-lg shadow-2xs border border-red-500 hover:border-red-600 transition-all font-semibold group cursor-pointer active:scale-95 whitespace-nowrap"
      >
        <BarChart3 className="w-3.5 h-3.5 text-blue-600 group-hover:scale-110 transition-transform shrink-0" />
        <span className="font-bold">수납확인</span>
        <span
          className={`text-xs px-2 py-0.5 rounded-full font-bold border transition-colors ${
            totalCount > 0 && paidCount === totalCount
              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
              : "bg-blue-50 text-blue-600 border-blue-100"
          }`}
        >
          {paidCount}/{totalCount}
        </span>
      </button>
    </div>
  );
};
