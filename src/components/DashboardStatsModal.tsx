"use client";

import React, { useState, useEffect, useMemo } from "react";
import { formatCurrency } from "@/lib/utils";
import { useModalEscape } from "@/lib/useModalEscape";
import { useBackdropClose } from "@/lib/useBackdropClose";
import { LectureItem, MonthlyStats } from "@/types/lecture";
import {
  Wallet,
  CheckCircle,
  Clock,
  TrendingUp,
  X,
  BarChart3,
  Calendar,
  MapPin,
  User,
  ChevronLeft,
  ChevronRight,
  Search,
  Check,
} from "lucide-react";

interface DashboardStatsModalProps {
  isOpen: boolean;
  onClose: () => void;
  stats: MonthlyStats;
  currentYearMonth: string;
  lectures?: LectureItem[];
  onSelectLecture?: (lecture: LectureItem) => void;
  onPrevMonth?: () => void;
  onNextMonth?: () => void;
}

type TabType = "none" | "unpaid" | "paid" | "all";

/**
 * 날짜 및 시간을 간단한 한국어 형식으로 포맷팅
 * 예: 12월 18일(목) 10:00 ~ 12:00
 */
function formatDateSimple(startIso: string, endIso?: string) {
  if (!startIso) return "";
  const d = new Date(startIso);
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const days = ["일", "월", "화", "수", "목", "금", "토"];
  const dayName = days[d.getDay()];
  const startHour = String(d.getHours()).padStart(2, "0");
  const startMin = String(d.getMinutes()).padStart(2, "0");

  let timeStr = `${startHour}:${startMin}`;
  if (endIso) {
    const end = new Date(endIso);
    timeStr += ` ~ ${String(end.getHours()).padStart(2, "0")}:${String(end.getMinutes()).padStart(2, "0")}`;
  }
  return `${month}월 ${day}일(${dayName}) ${timeStr}`;
}

/**
 * 정산 및 강의 현황 모달 팝업 컴포넌트
 * 파란색 탭(필터/요약 바)을 클릭했을 때 나타나는 상세 정산 팝업
 * 3. 미수납 금액을 클릭하면 해당 월의 미수납 강의 일정 목록(날짜, 강의기관, 미수납금액 등)을 펼쳐서 확인 가능
 */
export const DashboardStatsModal: React.FC<DashboardStatsModalProps> = ({
  isOpen,
  onClose,
  stats,
  currentYearMonth,
  lectures = [],
  onSelectLecture,
  onPrevMonth,
  onNextMonth,
}) => {
  // 현재 펼쳐진 목록 탭 ('none' | 'unpaid' | 'paid' | 'all')
  const [activeTab, setActiveTab] = useState<TabType>("none");
  // 목록 내 검색어
  const [searchQuery, setSearchQuery] = useState("");

  const { backdropProps, contentProps } = useBackdropClose(onClose);

  // 모달 닫힐 때 탭 및 검색어 초기화
  useEffect(() => {
    if (!isOpen) {
      setActiveTab("none");
      setSearchQuery("");
    }
  }, [isOpen]);

  // ESC 키 입력 시 상위 팝업(상세 모달 등)이 없을 때만 현재 모달 닫기
  useModalEscape(isOpen, onClose, 10);

  // 강의 데이터 분류 및 정렬 (시작일시 기준 오름차순)
  const { allLectures, unpaidLectures, paidLectures } = useMemo(() => {
    const validLectures = lectures
      .filter((it) => !it.isTravelItem && it.isLecture)
      .sort((a, b) => new Date(a.startDateTime).getTime() - new Date(b.startDateTime).getTime());

    return {
      allLectures: validLectures,
      unpaidLectures: validLectures.filter((it) => !it.isPaid),
      paidLectures: validLectures.filter((it) => it.isPaid),
    };
  }, [lectures]);

  if (!isOpen) return null;

  const collectionRate =
    stats.totalFee > 0 ? Math.round((stats.paidFee / stats.totalFee) * 100) : 0;
  const completionRate =
    stats.totalCount > 0 ? Math.round((stats.completedCount / stats.totalCount) * 100) : 0;

  // 현재 선택된 목록 데이터
  const currentList =
    activeTab === "unpaid"
      ? unpaidLectures
      : activeTab === "paid"
      ? paidLectures
      : activeTab === "all"
      ? allLectures
      : [];

  // 검색어 필터링 적용
  const filteredList = currentList.filter((item) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase().trim();
    return (
      item.organization?.toLowerCase().includes(q) ||
      item.summary?.toLowerCase().includes(q) ||
      item.lectureTopic?.toLowerCase().includes(q) ||
      item.contactPerson?.toLowerCase().includes(q) ||
      item.lectureLocation?.toLowerCase().includes(q) ||
      item.visitLocation?.toLowerCase().includes(q)
    );
  });

  return (
    <div
      {...backdropProps}
      // 수납완료(소수 건수), 미수납, 총 예정 등 어떤 탭을 선택하거나 월을 이동하더라도 팝업창 상단 위치가 '위쪽'에 항상 고정되도록 설정
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 backdrop-blur-xs px-2.5 sm:px-4 pt-3 sm:pt-16 md:pt-20 lg:pt-28 pb-4 sm:pb-8 overflow-hidden overscroll-contain animate-in fade-in duration-150 cursor-pointer"
    >
      <div
        {...contentProps}
        className="bg-white rounded-2xl shadow-2xl border border-slate-200/90 max-w-3xl w-full p-4 sm:p-6 flex flex-col max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100vh-6rem)] md:max-h-[calc(100vh-7.5rem)] lg:max-h-[calc(100vh-9.5rem)] overflow-hidden animate-in zoom-in-95 duration-150 cursor-default"
      >
        {/* 모달 상단 헤더 */}
        <div className="flex items-center justify-between pb-3.5 border-b border-slate-100 shrink-0">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center border border-blue-100 shadow-2xs">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                {/* 월 이동 컨트롤 (모달 내부) */}
                <div className="flex items-center space-x-0.5 bg-slate-100 rounded-lg p-0.5 border border-slate-200/80">
                  {onPrevMonth && (
                    <button
                      type="button"
                      onClick={onPrevMonth}
                      title="이전 달 정산 현황"
                      className="p-1 text-slate-500 hover:text-blue-600 hover:bg-white rounded transition-colors"
                    >
                      <ChevronLeft className="w-3.5 h-3.5 stroke-[2.5]" />
                    </button>
                  )}
                  <h2 className="text-sm sm:text-base font-bold text-slate-800 px-1.5 whitespace-nowrap">
                    {currentYearMonth} 정산 및 강의 현황
                  </h2>
                  {onNextMonth && (
                    <button
                      type="button"
                      onClick={onNextMonth}
                      title="다음 달 정산 현황"
                      className="p-1 text-slate-500 hover:text-blue-600 hover:bg-white rounded transition-colors"
                    >
                      <ChevronRight className="w-3.5 h-3.5 stroke-[2.5]" />
                    </button>
                  )}
                </div>

                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-100 whitespace-nowrap">
                  총 {stats.totalCount}건
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                월별 강의료 정산 내역 및 수납 현황 요약입니다. 각 항목을 클릭하여 목록을 조회하세요.
              </p>
            </div>
          </div>
          <div className="flex items-center space-x-2">
            <div className="hidden sm:flex items-center space-x-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-100">
              <TrendingUp className="w-3.5 h-3.5" />
              <span>수납률 {collectionRate}%</span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              title="닫기 (ESC)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* 스마트폰 및 PC 모두 세로 스크롤이 부드럽게 되도록 본문 전체 스크롤 컨테이너 적용 */}
        <div
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y pr-0.5 space-y-3 my-2"
          style={{ WebkitOverflowScrolling: "touch" }}
        >
        {/* 3대 핵심 지표 그리드 (클릭하여 해당 목록 조회 가능) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
          {/* 1. 총 예정 강의료 */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => setActiveTab((prev) => (prev === "all" ? "none" : "all"))}
            className={`bg-gradient-to-br from-blue-50/70 to-indigo-50/50 border rounded-xl p-3.5 flex flex-col justify-between cursor-pointer transition-all duration-200 select-none hover:-translate-y-0.5 hover:shadow-md ${
              activeTab === "all"
                ? "ring-2 ring-blue-500 border-blue-400 shadow-md bg-blue-50/90"
                : "border-blue-100 hover:border-blue-300"
            }`}
            title="클릭하여 전체 강의 일정 목록 보기"
          >
            <div className="flex items-center justify-between text-blue-700">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold">1. 총 예정 강의료</span>
                <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-blue-100 text-blue-700">
                  {activeTab === "all" ? "접기 ▲" : "목록 ▼"}
                </span>
              </div>
              <div className="p-1.5 bg-blue-100 rounded-lg">
                <Wallet className="w-4 h-4 text-blue-600" />
              </div>
            </div>
            <div className="mt-2.5">
              <span className="text-2xl font-black text-slate-900 tracking-tight">
                {formatCurrency(stats.totalFee)}
              </span>
              <p className="text-[11px] text-blue-600 font-medium mt-0.5 flex items-center justify-between">
                <span>총 {stats.totalCount}회 강의 합계</span>
                <span className="text-[10px] font-semibold underline">목록 확인</span>
              </p>
            </div>
          </div>

          {/* 2. 수납 완료 금액 */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => setActiveTab((prev) => (prev === "paid" ? "none" : "paid"))}
            className={`bg-gradient-to-br from-emerald-50/70 to-teal-50/50 border rounded-xl p-3.5 flex flex-col justify-between cursor-pointer transition-all duration-200 select-none hover:-translate-y-0.5 hover:shadow-md ${
              activeTab === "paid"
                ? "ring-2 ring-emerald-500 border-emerald-400 shadow-md bg-emerald-50/90"
                : "border-emerald-100 hover:border-emerald-300"
            }`}
            title="클릭하여 수납 완료 강의 목록 보기"
          >
            <div className="flex items-center justify-between text-emerald-700">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold">2. 수납 완료 금액</span>
                <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-700">
                  {activeTab === "paid" ? "접기 ▲" : "목록 ▼"}
                </span>
              </div>
              <div className="p-1.5 bg-emerald-100 rounded-lg">
                <CheckCircle className="w-4 h-4 text-emerald-600" />
              </div>
            </div>
            <div className="mt-2.5">
              <span className="text-2xl font-black text-emerald-700 tracking-tight">
                {formatCurrency(stats.paidFee)}
              </span>
              <p className="text-[11px] text-emerald-600 font-medium mt-0.5 flex items-center justify-between">
                <span>
                  {stats.paidCount}건 입금 확인 ({collectionRate}%)
                </span>
                <span className="text-[10px] font-semibold underline">목록 확인</span>
              </p>
            </div>
          </div>

          {/* 3. 미수납 금액 (클릭 시 미수납 강의 일정 목록 펼침) */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => setActiveTab((prev) => (prev === "unpaid" ? "none" : "unpaid"))}
            className={`bg-gradient-to-br from-amber-50/70 to-rose-50/50 border rounded-xl p-3.5 flex flex-col justify-between cursor-pointer transition-all duration-200 select-none hover:-translate-y-0.5 hover:shadow-md ${
              activeTab === "unpaid"
                ? "ring-2 ring-rose-500 border-rose-300 shadow-md bg-amber-50/90"
                : "border-amber-200/90 hover:border-amber-400"
            }`}
            title="클릭하여 미수납 강의 일정 목록 보기"
          >
            <div className="flex items-center justify-between text-amber-700">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold">3. 미수납 금액</span>
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.2 rounded ${
                    activeTab === "unpaid"
                      ? "bg-rose-100 text-rose-700"
                      : "bg-amber-200/70 text-amber-800"
                  }`}
                >
                  {activeTab === "unpaid" ? "목록 닫기 ▲" : "목록 보기 ▼"}
                </span>
              </div>
              <div className="p-1.5 bg-amber-100 rounded-lg">
                <Clock className="w-4 h-4 text-amber-600" />
              </div>
            </div>
            <div className="mt-2.5">
              <span className="text-2xl font-black text-rose-600 tracking-tight">
                {formatCurrency(stats.unpaidFee)}
              </span>
              <p className="text-[11px] text-amber-700 font-medium mt-0.5 flex items-center justify-between">
                <span>{unpaidLectures.length}건 수납 대기중</span>
                <span className="text-[10px] text-rose-600 font-bold underline">클릭 시 목록 확인</span>
              </p>
            </div>
          </div>
        </div>

        {/* 📋 클릭 시 표시되는 강의 일정 목록 섹션 */}
        {activeTab !== "none" && (
          <div className="border border-slate-200 rounded-xl bg-slate-50/70 p-3 sm:p-4 my-2 flex flex-col animate-in fade-in slide-in-from-top-2 duration-200">
            {/* 목록 헤더 & 검색바 */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2.5 border-b border-slate-200 shrink-0">
              <div className="flex items-center gap-2">
                {activeTab === "unpaid" ? (
                  <div className="flex items-center gap-1.5">
                    <div className="p-1 bg-rose-100 text-rose-700 rounded-md">
                      <Clock className="w-4 h-4" />
                    </div>
                    <span className="text-sm font-bold text-slate-800">
                      미수납 강의 일정 목록
                    </span>
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
                      총 {unpaidLectures.length}건
                    </span>
                    <span className="text-xs font-semibold text-rose-600 ml-1">
                      ({formatCurrency(stats.unpaidFee)})
                    </span>
                  </div>
                ) : activeTab === "paid" ? (
                  <div className="flex items-center gap-1.5">
                    <div className="p-1 bg-emerald-100 text-emerald-700 rounded-md">
                      <CheckCircle className="w-4 h-4" />
                    </div>
                    <span className="text-sm font-bold text-slate-800">
                      수납 완료 강의 일정 목록
                    </span>
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                      총 {paidLectures.length}건
                    </span>
                    <span className="text-xs font-semibold text-emerald-600 ml-1">
                      ({formatCurrency(stats.paidFee)})
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <div className="p-1 bg-blue-100 text-blue-700 rounded-md">
                      <Wallet className="w-4 h-4" />
                    </div>
                    <span className="text-sm font-bold text-slate-800">
                      전체 강의 일정 목록
                    </span>
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">
                      총 {allLectures.length}건
                    </span>
                    <span className="text-xs font-semibold text-blue-600 ml-1">
                      ({formatCurrency(stats.totalFee)})
                    </span>
                  </div>
                )}
              </div>

              {/* 검색창 및 목록 닫기 */}
              <div className="flex items-center gap-2">
                <div className="relative flex-1 sm:w-48">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="기관명/강의명 검색..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full text-xs pl-8 pr-2.5 py-1 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("none")}
                  className="px-2.5 py-1 text-xs text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg font-medium transition-colors shrink-0 cursor-pointer"
                >
                  접기 ▲
                </button>
              </div>
            </div>

              {/* 강의 목록 리스트 (1건 등 소수 항목일 때도 급격한 크기 축소 방지를 위해 최소 높이 min-h-[140px] 확보) */}
            <div className="space-y-2 mt-2.5 pr-0.5 min-h-[140px] sm:max-h-[42vh] sm:overflow-y-auto scrollbar-thin">
              {filteredList.length === 0 ? (
                <div className="text-center py-8 text-slate-500 text-xs">
                  {searchQuery ? (
                    <p>검색어와 일치하는 일정이 없습니다.</p>
                  ) : activeTab === "unpaid" ? (
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-emerald-700">
                        🎉 미수납된 강의 일정이 없습니다!
                      </p>
                      <p className="text-xs text-slate-500">
                        모든 강의료가 정상 수납 확인되었습니다.
                      </p>
                    </div>
                  ) : (
                    <p>표시할 강의 일정이 없습니다.</p>
                  )}
                </div>
              ) : (
                filteredList.map((item) => {
                  const displayOrg = item.organization || item.summary || "강의 기관명 없음";
                  const subTitle =
                    item.organization && item.summary && item.organization !== item.summary
                      ? item.summary
                      : "";

                  return (
                    <div
                      key={item.id}
                      onClick={() => onSelectLecture?.(item)}
                      className={`p-3 bg-white border rounded-xl transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 group shadow-2xs ${
                        !item.isPaid
                          ? "border-slate-200 hover:border-rose-400 hover:bg-rose-50/20"
                          : "border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/20"
                      }`}
                      title="클릭하여 상세 정보 조회 및 수납 상태 변경"
                    >
                      {/* 좌측: 날짜 & 미수납 강의기관 */}
                      <div className="flex-1 min-w-0">
                        {/* 1행: 날짜 뱃지 & 상태 뱃지 */}
                        <div className="flex items-center gap-1.5 flex-wrap mb-1">
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200">
                            <Calendar className="w-3 h-3 text-slate-500" />
                            {formatDateSimple(item.startDateTime, item.endDateTime)}
                          </span>

                          {/* 강의 완료 여부 */}
                          {item.isCompleted ? (
                            <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 rounded">
                              강의완료
                            </span>
                          ) : (
                            <span className="text-[10px] font-medium text-slate-500 bg-slate-50 border border-slate-200 px-1.5 py-0.2 rounded">
                              진행예정
                            </span>
                          )}

                          {/* 수납 상태 */}
                          {!item.isPaid ? (
                            <span className="text-[10px] font-extrabold text-rose-600 bg-rose-50 border border-rose-200 px-1.5 py-0.2 rounded">
                              미수납
                            </span>
                          ) : (
                            <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 rounded flex items-center gap-0.5">
                              <Check className="w-2.5 h-2.5" />{" "}
                              {item.paidDate ? `수납완료 (${item.paidDate})` : "수납완료"}
                            </span>
                          )}
                        </div>

                        {/* 2행: 미수납 강의기관 & 일정명 & 강의 주제 */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h4 className="text-sm font-bold text-slate-900 group-hover:text-blue-600 transition-colors truncate">
                            {displayOrg}
                          </h4>
                          {item.lectureTopic && item.lectureTopic !== displayOrg && (
                            <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200/80 px-1.5 py-0.5 rounded-md truncate max-w-full">
                              주제: {item.lectureTopic}
                            </span>
                          )}
                          {subTitle && subTitle !== item.lectureTopic && (
                            <span className="text-xs text-slate-500 truncate hidden sm:inline">
                              {subTitle}
                            </span>
                          )}
                        </div>

                        {/* 3행: 장소 및 담당자 정보 */}
                        {(item.lectureLocation || item.visitLocation || item.contactPerson) && (
                          <div className="text-[11px] text-slate-500 flex items-center gap-3 mt-1 truncate">
                            {(item.lectureLocation || item.visitLocation) && (
                              <span className="flex items-center gap-1 truncate">
                                <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                                <span className="truncate">
                                  {item.lectureLocation || item.visitLocation}
                                </span>
                              </span>
                            )}
                            {item.contactPerson && (
                              <span className="flex items-center gap-1 shrink-0">
                                <User className="w-3 h-3 text-slate-400 shrink-0" />
                                <span>
                                  {item.contactPerson}
                                  {item.contactPhone1 ? ` (${item.contactPhone1})` : ""}
                                </span>
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* 우측: 미수납금액 & 상세보기 링크 */}
                      <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center border-t sm:border-t-0 pt-1.5 sm:pt-0 border-slate-100 shrink-0">
                        <div className="text-right">
                          <span className="text-[10px] text-slate-500 font-medium sm:block hidden">
                            {!item.isPaid ? "미수납금액" : "수납금액"}
                          </span>
                          <span
                            className={`text-base font-black tracking-tight ${
                              !item.isPaid ? "text-rose-600" : "text-emerald-700"
                            }`}
                          >
                            {formatCurrency(item.fee || 0)}
                          </span>
                        </div>
                        <div className="text-[11px] font-semibold text-slate-400 group-hover:text-blue-600 flex items-center gap-0.5 mt-0.5">
                          <span>상세보기</span>
                          <ChevronRight className="w-3 h-3" />
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* 강의 완료율 및 수납 완료율 진행 바 */}
        <div className="bg-slate-50 border border-slate-100 rounded-xl p-3 sm:p-3.5 my-2 space-y-2.5">
          {/* 1. 강의 완료율 진행상황 bar (파란색 계통) */}
          <div>
            <div className="flex justify-between items-center text-xs text-slate-600 mb-1.5">
              <span>
                강의 완료율:{" "}
                <b className="text-slate-800">
                  {stats.completedCount}/{stats.totalCount}건
                </b>
              </span>
              <span className="font-bold text-blue-600">{completionRate}%</span>
            </div>
            <div className="w-full h-2.5 bg-slate-200/80 rounded-full overflow-hidden flex">
              <div
                className="bg-blue-500 h-full transition-all duration-500 rounded-full"
                style={{ width: `${completionRate}%` }}
              />
            </div>
          </div>

          {/* 2. 수납 완료율 진행상황 bar (초록색 계통) */}
          <div>
            <div className="flex justify-between items-center text-xs text-slate-600 mb-1.5">
              <span>
                수납 완료율:{" "}
                <b className="text-slate-800">
                  {stats.paidCount}/{stats.totalCount}건
                </b>
              </span>
              <span className="font-bold text-emerald-600">{collectionRate}%</span>
            </div>
            <div className="w-full h-2.5 bg-slate-200/80 rounded-full overflow-hidden flex">
              <div
                className="bg-emerald-500 h-full transition-all duration-500 rounded-full"
                style={{ width: `${collectionRate}%` }}
              />
            </div>
          </div>
        </div>
        </div>

        {/* 하단 닫기 버튼 */}
        <div className="flex justify-between items-center pt-2 border-t border-slate-100 shrink-0">
          <div className="text-[11px] text-slate-400">
            {activeTab === "none"
              ? "💡 위 카드를 클릭하면 상세 목록이 표시됩니다."
              : "💡 항목을 클릭하면 일정 상세 정보 수정 및 수납 여부 변경이 가능합니다."}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
};
