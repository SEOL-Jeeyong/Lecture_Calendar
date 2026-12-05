"use client";
import { useUserRole } from "@/components/UserRoleProvider";

import React, { useMemo, useState, useEffect, useRef } from "react";
import { LectureItem } from "@/types/lecture";
import { resolveEventColors } from "@/lib/googleColors";
import { getKstNow, getEventDateRange } from "@/lib/utils";
import {
  startOfMonth,
  endOfMonth,
  startOfWeek,
  endOfWeek,
  startOfDay,
  eachDayOfInterval,
  format,
  isSameMonth,
  isSameDay,
  isValid,
} from "date-fns";
import { GraduationCap } from "lucide-react";

interface MonthlyCalendarViewProps {
  currentDate: Date;
  lectures: LectureItem[];
  onSelectLecture: (lecture: LectureItem) => void;
  onlyLectures?: boolean;
  onPrevMonth?: () => void;
  onNextMonth?: () => void;
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

function parseSafeDate(dateStr?: string): Date | null {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  return isValid(d) ? d : null;
}

/**
 * 출발/이동 일정표 여부 판별 (월간 캘린더에서는 필수적으로 숨김 처리)
 */
function isTravelScheduleItem(item: LectureItem): boolean {
  const summary = (item.summary || "").trim();
  return (
    Boolean(item.isTravelItem) ||
    (item.id || "").startsWith("travel_") ||
    summary.startsWith("🚗") ||
    summary.startsWith("[출발]") ||
    summary.includes("출발 (권장)")
  );
}

export const MonthlyCalendarView: React.FC<MonthlyCalendarViewProps> = ({
  currentDate,
  lectures,
  onSelectLecture,
  onlyLectures = false,
  onPrevMonth,
  onNextMonth,
}) => {
  const { isSocialWorker, roleText } = useUserRole();
  const containerRef = useRef<HTMLDivElement>(null);
  const swipeStateRef = useRef<{
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    startTime: number;
  } | null>(null);

  // 실시간 한국 표준시(KST) 기준 현재 시각 상태 (PC/스마트폰 오늘 날짜 자동 강조용)
  const [currentTime, setCurrentTime] = useState<Date | null>(null);

  useEffect(() => {
    const updateNow = () => {
      setCurrentTime(getKstNow());
    };
    updateNow();
    const timer = setInterval(updateNow, 30000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        updateNow();
      }
    };
    window.addEventListener("focus", updateNow);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", updateNow);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  // 📱 스마트폰 좌우 스와이프(슬라이딩)로 이전달 / 다음달 넘기기 제스처
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onTouchStartSwipe = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        swipeStateRef.current = null;
        return;
      }
      const t = e.touches[0];
      swipeStateRef.current = {
        startX: t.clientX,
        startY: t.clientY,
        lastX: t.clientX,
        lastY: t.clientY,
        startTime: Date.now(),
      };
    };

    const onTouchMoveSwipe = (e: TouchEvent) => {
      if (e.touches.length !== 1 || !swipeStateRef.current) return;
      const st = swipeStateRef.current;
      const t = e.touches[0];
      st.lastX = t.clientX;
      st.lastY = t.clientY;

      const dx = t.clientX - st.startX;
      const dy = t.clientY - st.startY;

      // 가로 스와이프 의도가 뚜렷할 때 브라우저 기본 세로 스크롤 및 제스처 간섭 방지
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        if (e.cancelable) {
          e.preventDefault();
        }
      }
    };

    const finishSwipe = (e: TouchEvent) => {
      const st = swipeStateRef.current;
      swipeStateRef.current = null;
      if (!st) return;

      const endTouch = e.changedTouches && e.changedTouches.length > 0 ? e.changedTouches[0] : null;
      const endX = endTouch ? endTouch.clientX : st.lastX;
      const endY = endTouch ? endTouch.clientY : st.lastY;

      const dx = endX - st.startX;
      const dy = endY - st.startY;
      const dt = Date.now() - st.startTime;

      // 1초 이내 35px 이상 수평 이동 & 가로 이동량이 세로 이동량의 1.15배 이상일 때
      if (dt < 1000 && Math.abs(dx) > 35 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        if (dx < 0) {
          onNextMonth?.();
        } else {
          onPrevMonth?.();
        }
      }
    };

    container.addEventListener("touchstart", onTouchStartSwipe, { passive: true });
    container.addEventListener("touchmove", onTouchMoveSwipe, { passive: false });
    container.addEventListener("touchend", finishSwipe, { passive: true });
    container.addEventListener("touchcancel", finishSwipe, { passive: true });

    return () => {
      container.removeEventListener("touchstart", onTouchStartSwipe);
      container.removeEventListener("touchmove", onTouchMoveSwipe);
      container.removeEventListener("touchend", finishSwipe);
      container.removeEventListener("touchcancel", finishSwipe);
    };
  }, [onPrevMonth, onNextMonth]);

  const safeCurrentDate = useMemo(() => {
    return isValid(currentDate) ? currentDate : getKstNow();
  }, [currentDate]);

  // 해당 월의 첫 주 일요일부터 마지막 주 토요일까지 전체 날짜 배열 생성
  const calendarDays = useMemo(() => {
    const monthStart = startOfMonth(safeCurrentDate);
    const monthEnd = endOfMonth(safeCurrentDate);
    const calendarStart = startOfWeek(monthStart, { weekStartsOn: 0 });
    const calendarEnd = endOfWeek(monthEnd, { weekStartsOn: 0 });

    return eachDayOfInterval({ start: calendarStart, end: calendarEnd });
  }, [safeCurrentDate]);

  // 주 단위로 행 개수 계산 (보통 5주 또는 6주)
  const weeksCount = Math.ceil(calendarDays.length / 7);

  // 시작 시간 순으로 정렬된 유효 일정 목록
  const sortedLectures = useMemo(() => {
    return [...(lectures || [])]
      .filter((it) => {
        if (!it || !it.startDateTime || !parseSafeDate(it.startDateTime)) return false;
        if (isTravelScheduleItem(it)) return false;
        if (onlyLectures && !it.isLecture) return false;
        return true;
      })
      .sort((a, b) => {
        const tA = new Date(a.startDateTime).getTime();
        const tB = new Date(b.startDateTime).getTime();
        return tA - tB;
      });
  }, [lectures, onlyLectures]);

  return (
    <div
      ref={containerRef}
      className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden sm:flex-1 sm:flex sm:flex-col touch-pan-y"
    >
      {/* 1. 상단 요일 헤더 (일~토) */}
      <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50/95 shrink-0">
        {WEEKDAYS.map((dayName, idx) => (
          <div
            key={dayName}
            className={`py-2 sm:py-2.5 text-center text-xs font-extrabold border-r last:border-r-0 border-slate-200 ${
              idx === 0
                ? "text-rose-500"
                : idx === 6
                ? "text-blue-500"
                : "text-slate-600"
            }`}
          >
            {dayName}
          </div>
        ))}
      </div>

      {/* 2. 월간 날짜 그리드 (7열 고정 너비 보장) */}
      <div
        className="grid grid-cols-[repeat(7,minmax(0,1fr))] sm:flex-1"
        style={{
          gridTemplateRows: `repeat(${weeksCount}, minmax(105px, 1fr))`,
        }}
      >
        {calendarDays.map((day, idx) => {
          const isCurrentMonth = isSameMonth(day, safeCurrentDate);
          const isCurrentToday = currentTime ? isSameDay(day, currentTime) : false;
          const todayStart = startOfDay(currentTime || getKstNow());
          const isPastDate = startOfDay(day).getTime() < todayStart.getTime();
          const dayOfWeek = day.getDay();

          // 해당 날짜의 일정 필터링 (다일 일정은 시작일~종료일 모든 날짜에 표시)
          const dayStr = format(day, "yyyy-MM-dd");
          const dayEvents = sortedLectures.filter((item) => {
            const range = getEventDateRange(item.startDateTime, item.endDateTime);
            if (!range) return false;
            return dayStr >= range.startDayStr && dayStr <= range.endDayStr;
          });

          return (
            <div
              key={`${idx}-${isCurrentToday ? "today" : "day"}`}
              className={`min-h-[105px] sm:min-h-[135px] p-0.5 sm:p-1.5 border-b border-r last:border-r-0 border-slate-200/80 flex flex-col min-w-0 transition-colors ${
                (idx + 1) % 7 === 0 ? "border-r-0" : ""
              } ${
                isCurrentMonth
                  ? isCurrentToday
                    ? "bg-blue-50/30"
                    : "bg-white"
                  : "bg-slate-50/60"
              }`}
            >
              {/* 날짜 숫자 헤더 */}
              <div className="flex items-center justify-between px-0.5 sm:px-1 mb-0.5 sm:mb-1">
                <span
                  className={`text-[11px] sm:text-xs font-extrabold inline-flex items-center justify-center w-5 h-5 sm:w-6 sm:h-6 rounded-full ${
                    isCurrentToday
                      ? "bg-blue-600 text-white shadow-xs"
                      : !isCurrentMonth
                      ? "text-slate-400"
                      : dayOfWeek === 0
                      ? "text-rose-500"
                      : dayOfWeek === 6
                      ? "text-blue-500"
                      : "text-slate-700"
                  }`}
                >
                  {format(day, "d")}
                </span>

                {dayEvents.length > 0 && (
                  <span className="hidden sm:inline text-[10px] font-bold text-slate-400">
                    {dayEvents.length}건
                  </span>
                )}
              </div>

              {/* 해당 날짜의 일정 목록 */}
              <div className="space-y-0.5 sm:space-y-1 flex-1 overflow-y-auto max-h-[140px] sm:max-h-[160px] pr-0 sm:pr-0.5 scrollbar-thin">
                {dayEvents.map((item) => {
                  const sDate = parseSafeDate(item.startDateTime);
                  const eDate = parseSafeDate(item.endDateTime);
                  const isAllDay =
                    item.startDateTime.length === 10 ||
                    (item.startDateTime.includes("T00:00:00") &&
                      (item.endDateTime || "").includes("T23:59"));
                  const effectiveEnd =
                    eDate && sDate && eDate.getTime() > sDate.getTime()
                      ? eDate
                      : sDate
                        ? new Date(sDate.getTime() + 30 * 60 * 1000)
                        : null;
                  const nowMs = (currentTime || getKstNow()).getTime();
                  const isPastEvent = isAllDay
                    ? isPastDate
                    : effectiveEnd
                      ? effectiveEnd.getTime() <= nowMs
                      : isPastDate;
                  const colors = resolveEventColors(item, isPastEvent);
                  const startTimeStr =
                    !isAllDay && sDate ? format(sDate, "HH:mm") : "";

                  return (
                    <div
                      key={item.id}
                      onClick={() => onSelectLecture(item)}
                      style={{
                        backgroundColor: colors.bg,
                        color: colors.text,
                        borderColor: colors.border,
                      }}
                      title={roleText((`${item.summary}${startTimeStr ? ` (${startTimeStr})` : ""}`) || "")}
                      className="px-1 sm:px-1.5 py-0.5 sm:py-1 rounded sm:rounded-md text-[10px] sm:text-[11px] leading-tight cursor-pointer shadow-2xs hover:brightness-105 transition-all select-none border font-normal"
                    >
                      {/* 스마트폰에서는 모자 아이콘이 먼저 나오고 줄바꿈 후 일정 제목이 한 줄에 4글자까지 나오도록 세로(flex-col) 배치 */}
                      <div className="flex flex-col sm:flex-row items-start gap-0.5 sm:gap-1 min-w-0">
                        {item.isLecture ? (
                          !isSocialWorker && item.isPaid ? (
                            <div
                              className="inline-flex p-0.5 rounded shrink-0 shadow-2xs sm:mr-0.5"
                              style={{ backgroundColor: "#10b981", boxShadow: "0 0 0 1px rgba(255,255,255,0.4)" }}
                              title="수납 완료: 선명한 초록 배경 뱃지 + 흰색 모자"
                            >
                              <GraduationCap className="w-2.5 h-2.5 shrink-0 text-white" />
                            </div>
                          ) : (
                            <GraduationCap className="w-3 h-3 shrink-0 sm:mt-0.5 opacity-95" />
                          )
                        ) : null}

                        <div className="w-full sm:w-auto min-w-0 flex-1">
                          {item.isLecture && startTimeStr && (
                            <span className="hidden sm:inline font-normal opacity-90 mr-1">
                              {startTimeStr}
                            </span>
                          )}
                          <span className="whitespace-pre-line break-all sm:break-words [word-break:break-all] sm:[word-break:break-word] font-normal line-clamp-2 sm:line-clamp-none">
                            {roleText((item.summary || item.organization || "일정") || "")}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
