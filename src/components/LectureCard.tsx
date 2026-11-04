"use client";

import React from "react";
import { LectureItem } from "@/types/lecture";
import { formatCurrency, formatDateTimeRange } from "@/lib/utils";
import { resolveEventColors } from "@/lib/googleColors";
import { isAcheongCenter } from "@/lib/traffic";
import {
  Calendar,
  MapPin,
  User,
  CheckCircle2,
  Circle,
  CreditCard,
  Building,
  ChevronRight,
  Car,
  Navigation,
  Clock,
  GraduationCap,
  Users,
} from "lucide-react";

interface LectureCardProps {
  item: LectureItem;
  onClick: () => void;
  onToggleCompleted: (e: React.MouseEvent) => void;
  onTogglePaid: (e: React.MouseEvent) => void;
}

export const LectureCard: React.FC<LectureCardProps> = ({
  item,
  onClick,
  onToggleCompleted,
  onTogglePaid,
}) => {
  const colors = resolveEventColors(item);

  // 아청센터의 경우 주소가 기록되어 있다면 주소지 우선으로 티맵 검색
  const tmapSearchKeyword =
    isAcheongCenter(item) && item.orgAddress
      ? item.orgAddress
      : (item.organization || item.orgAddress);

  const tmapNavUrl = tmapSearchKeyword
    ? `tmap://search?name=${encodeURIComponent(tmapSearchKeyword)}`
    : null;

  return (
    <div
      onClick={onClick}
      style={{
        backgroundColor: item.isLecture ? "#eff6ff" : item.isTravelItem ? "#f1f5f9" : "#ffffff",
        borderColor: colors.bg,
      }}
      className={`group relative rounded-2xl border p-4 sm:p-5 shadow-sm hover:shadow-md transition-all cursor-pointer ${
        item.isTravelItem ? "border-dashed" : ""
      }`}
    >
      {/* 상단 뱃지 및 카테고리 헤더 */}
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
        <div className="flex items-center space-x-2">
          {/* 일정 구분 뱃지 */}
          <span
            style={{ backgroundColor: colors.bg, color: colors.text }}
            className="text-[11px] font-bold px-2.5 py-0.5 rounded-full flex items-center gap-1 shadow-xs"
          >
            {item.isTravelItem ? (
              <>
                <Car className="w-3 h-3" />
                출발·이동 (회색)
              </>
            ) : item.isLecture ? (
              <>
                <GraduationCap className="w-3 h-3" />
                강의 일정 (파란색)
              </>
            ) : (
              <>
                <Calendar className="w-3 h-3" />
                일반 일정
              </>
            )}
          </span>

          {item.organization && (
            <span className="text-xs font-bold text-slate-700 bg-white px-2 py-0.5 rounded-md flex items-center gap-1 border border-slate-200">
              <Building className="w-3 h-3 text-slate-500" />
              {item.organization}
            </span>
          )}
        </div>

        {/* 티맵 바로가기 */}
        {tmapNavUrl && (
          <a
            href={tmapNavUrl}
            onClick={(e) => e.stopPropagation()}
            className="px-2 py-0.5 rounded-md bg-white text-blue-600 hover:bg-blue-600 hover:text-white border border-blue-200 text-[10px] font-bold flex items-center gap-1 transition-colors"
          >
            <Navigation className="w-3 h-3" />
            티맵안내
          </a>
        )}
      </div>

      {/* 일정 일시 및 제목 */}
      <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-slate-500" />
            <span className="font-bold">
              {formatDateTimeRange(item.startDateTime, item.endDateTime)}
            </span>
          </div>

          <h3 className="text-base font-extrabold text-slate-900 tracking-tight whitespace-pre-line">
            {item.summary || (item.organization ? `${item.organization} 출강` : "일정")}
          </h3>
          {item.isLecture && (item.lectureTopic || item.targetAgeOrGrade || item.targetHeadcount) && (
            <div className="flex flex-wrap items-center gap-1.5 mt-1">
              {item.lectureTopic && (
                <div className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200/80 px-2 py-0.5 rounded-md">
                  <GraduationCap className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                  <span>강의 주제: {item.lectureTopic}</span>
                </div>
              )}
              {(item.targetAgeOrGrade || item.targetHeadcount) && (
                <div className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-md">
                  <Users className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>
                    대상: {[item.targetAgeOrGrade, item.targetHeadcount].filter(Boolean).join(" · ")}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 강사료 */}
        {item.isLecture && (
          <div className="text-right sm:shrink-0">
            <span className="text-xs text-slate-500 font-medium">강사료</span>
            <div className="text-lg font-black text-slate-900">
              {formatCurrency(item.fee)}
            </div>
          </div>
        )}
      </div>

      {/* 장소 및 담당자 */}
      <div className="py-2 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-600">
        <div className="flex items-center space-x-1.5 truncate">
          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="truncate">
            {item.lectureLocation || item.visitLocation || item.orgAddress || "장소 미기재"}
          </span>
        </div>
        <div className="flex items-center space-x-1.5 truncate">
          <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="truncate font-medium text-slate-700">
            {item.contactPerson || "담당자 미기재"}
            {item.contactPhone1 && ` (${item.contactPhone1})`}
          </span>
        </div>
      </div>

      {/* 하단 액션 버튼 */}
      {item.isLecture && (
        <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={onToggleCompleted}
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all active:scale-95 ${
                item.isCompleted
                  ? "bg-blue-600 text-white shadow-sm"
                  : "bg-white text-slate-700 hover:bg-slate-100 border border-slate-200"
              }`}
            >
              {item.isCompleted ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : (
                <Circle className="w-3.5 h-3.5" />
              )}
              <span>{item.isCompleted ? "강의 완료" : "진행 예정"}</span>
            </button>

            <button
              type="button"
              onClick={onTogglePaid}
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all active:scale-95 ${
                item.isPaid
                  ? "bg-emerald-600 text-white shadow-sm"
                  : "bg-white text-rose-600 border border-rose-200 hover:bg-rose-50"
              }`}
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>{item.isPaid ? "수납 완료" : "미수납"}</span>
            </button>
          </div>

          <div className="flex items-center text-xs text-slate-500 group-hover:text-blue-600 font-semibold transition-colors">
            <span>상세/수정</span>
            <ChevronRight className="w-4 h-4 ml-0.5" />
          </div>
        </div>
      )}
    </div>
  );
};
