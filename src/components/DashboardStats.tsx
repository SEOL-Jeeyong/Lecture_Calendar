"use client";
import { useUserRole } from "@/components/UserRoleProvider";

import React from "react";
import { formatCurrency } from "@/lib/utils";
import { MonthlyStats } from "@/types/lecture";
import { Wallet, CheckCircle, Clock, TrendingUp } from "lucide-react";

interface DashboardStatsProps {
  stats: MonthlyStats;
  currentYearMonth: string;
}

export const DashboardStats: React.FC<DashboardStatsProps> = ({ stats, currentYearMonth }) => {
  const { roleText } = useUserRole();
  const collectionRate =
    stats.totalFee > 0 ? Math.round((stats.paidFee / stats.totalFee) * 100) : 0;
  const completionRate =
    stats.totalCount > 0 ? Math.round((stats.completedCount / stats.totalCount) * 100) : 0;

  return (
    <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-sm transition-all">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-500">
            {currentYearMonth} 정산 현황
          </h2>
          <div className="text-xl font-extrabold text-slate-900 tracking-tight mt-0.5">
            총 {stats.totalCount}건의 일정
          </div>
        </div>
        <div className="flex items-center space-x-2 text-xs font-semibold px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-100">
          <TrendingUp className="w-3.5 h-3.5" />
          <span>수납률 {collectionRate}%</span>
        </div>
      </div>

      {/* 3대 핵심 지표 그리드 */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        {/* 1. 총 예정 강사료 */}
        <div className="bg-gradient-to-br from-blue-50/70 to-indigo-50/50 border border-blue-100 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-blue-700">
            <span className="text-xs font-bold">{roleText("1. 총 예정 강의료")}</span>
            <div className="p-1.5 bg-blue-100 rounded-lg">
              <Wallet className="w-4 h-4 text-blue-600" />
            </div>
          </div>
          <div className="mt-2.5">
            <span className="text-2xl font-black text-slate-900">
              {formatCurrency(stats.totalFee)}
            </span>
            <p className="text-[11px] text-blue-600 font-medium mt-0.5">
              총 {stats.totalCount}{roleText("회 강의 합계 ")}</p>
          </div>
        </div>

        {/* 2. 수납 완료 금액 */}
        <div className="bg-gradient-to-br from-emerald-50/70 to-teal-50/50 border border-emerald-100 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-emerald-700">
            <span className="text-xs font-bold">2. 수납 완료 금액</span>
            <div className="p-1.5 bg-emerald-100 rounded-lg">
              <CheckCircle className="w-4 h-4 text-emerald-600" />
            </div>
          </div>
          <div className="mt-2.5">
            <span className="text-2xl font-black text-emerald-700">
              {formatCurrency(stats.paidFee)}
            </span>
            <p className="text-[11px] text-emerald-600 font-medium mt-0.5">
              {stats.paidCount}건 입금 확인 ({collectionRate}%)
            </p>
          </div>
        </div>

        {/* 3. 미수납 금액 */}
        <div className="bg-gradient-to-br from-amber-50/70 to-rose-50/50 border border-amber-100 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-amber-700">
            <span className="text-xs font-bold">3. 미수납 금액</span>
            <div className="p-1.5 bg-amber-100 rounded-lg">
              <Clock className="w-4 h-4 text-amber-600" />
            </div>
          </div>
          <div className="mt-2.5">
            <span className="text-2xl font-black text-rose-600">
              {formatCurrency(stats.unpaidFee)}
            </span>
            <p className="text-[11px] text-amber-600 font-medium mt-0.5">
              {stats.totalCount - stats.paidCount}건 수납 대기중
            </p>
          </div>
        </div>
      </div>

      {/* 강의 완료율 및 수납 완료율 진행 바 */}
      <div className="mt-4 pt-3 border-t border-slate-100 space-y-2.5">
        {/* 1. 강의 완료율 진행상황 bar (파란색 계통) */}
        <div>
          <div className="flex justify-between items-center text-xs text-slate-500 mb-1.5">
            <span>
              {roleText("강의 완료율: ")}<b className="text-slate-800">{stats.completedCount}/{stats.totalCount}건</b>
            </span>
            <span className="font-bold text-blue-600">{completionRate}%</span>
          </div>
          <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden flex">
            <div
              className="bg-blue-500 h-full transition-all duration-500 rounded-full"
              style={{ width: `${completionRate}%` }}
            />
          </div>
        </div>

        {/* 2. 수납 완료율 진행상황 bar (초록색 계통) */}
        <div>
          <div className="flex justify-between items-center text-xs text-slate-500 mb-1.5">
            <span>
              수납 완료율: <b className="text-slate-800">{stats.paidCount}/{stats.totalCount}건</b>
            </span>
            <span className="font-bold text-emerald-600">{collectionRate}%</span>
          </div>
          <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden flex">
            <div
              className="bg-emerald-500 h-full transition-all duration-500 rounded-full"
              style={{ width: `${collectionRate}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
