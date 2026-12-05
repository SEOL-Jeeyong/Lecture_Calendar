"use client";
import { useUserRole } from "@/components/UserRoleProvider";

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
  const { roleText } = useUserRole();
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth() + 1;
  const yearMonthText = `${year}년 ${month}월`;

  return (
    <button
      type="button"
      onClick={() => onOpenStats?.()}
      title={roleText(`클릭하여 ${yearMonthText} 정산 및 강의 현황 상세 팝업 보기`)}
      className="inline-flex items-center justify-center h-9 space-x-1.5 px-3 bg-emerald-50/85 hover:bg-emerald-100/80 text-emerald-800 hover:text-emerald-900 rounded-xl shadow-2xs border border-emerald-200/90 hover:border-emerald-300 transition-all text-xs font-bold group cursor-pointer active:scale-95 whitespace-nowrap select-none shrink-0"
    >
      <BarChart3 className="w-3.5 h-3.5 text-emerald-600 group-hover:scale-110 transition-transform shrink-0" />
      <span>수납확인</span>
      <span
        className={`text-[11px] px-2 py-0.5 rounded-full font-extrabold border leading-none transition-colors ${
          totalCount > 0 && paidCount === totalCount
            ? "bg-emerald-600 text-white border-emerald-600 shadow-2xs"
            : "bg-white/95 text-emerald-700 border-emerald-200"
        }`}
      >
        {paidCount}/{totalCount}
      </span>
    </button>
  );
};
