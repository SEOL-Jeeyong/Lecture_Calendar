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
 * 수납확인 요약 컴포넌트
 * - '수납확인 0/23' 형태로 간결하게 요약 표시
 * - 클릭 시 상세 정산 및 강의 현황 팝업(DashboardStatsModal) 오픈
 */
export const FilterTabs: React.FC<FilterTabsProps> = ({
  currentDate = new Date(),
  paidCount = 0,
  totalCount = 0,
  onOpenStats,
}) => {
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth() + 1;
  const yearMonthText = `${year}년 ${month}월`;

  return (
    <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl text-xs font-medium border border-slate-200/70 shadow-2xs select-none">
      {/* '수납확인 0/23' 요약 뱃지 (클릭 시 상세 모달 오픈, 얇은 빨간색 외곽선 적용) */}
      <button
        type="button"
        onClick={() => onOpenStats?.()}
        title={`클릭하여 ${yearMonthText} 정산 및 강의 현황 상세 팝업 보기`}
        className="flex items-center justify-center w-[148px] h-9 space-x-1.5 px-2.5 bg-white hover:bg-blue-50 text-slate-700 hover:text-blue-700 rounded-lg shadow-2xs border border-red-500 hover:border-red-600 transition-all font-semibold group cursor-pointer active:scale-95 whitespace-nowrap"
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
