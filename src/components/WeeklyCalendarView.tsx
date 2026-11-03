"use client";

import React, { useMemo, useRef, useEffect, useState } from "react";
import { LectureItem } from "@/types/lecture";
import { resolveEventColors } from "@/lib/googleColors";
import {
  startOfWeek,
  endOfWeek,
  eachDayOfInterval,
  format,
  isSameDay,
  isToday,
  isValid,
} from "date-fns";
import { ko } from "date-fns/locale";
import { Car, GraduationCap, Clock, ZoomIn, ZoomOut, RotateCcw, Maximize2, Columns3, Grid } from "lucide-react";
import {
  getSavedAutoDeletePassedTravel,
  getSavedTravelDeleteCriterion,
  isLectureTimePassed,
  isRelatedTravelEventCommon,
} from "@/lib/traffic";

interface WeeklyCalendarViewProps {
  currentDate: Date;
  lectures: LectureItem[];
  onSelectLecture: (lecture: LectureItem) => void;
}

const HOURS = Array.from({ length: 24 }, (_, i) => i); // 0시부터 23시까지
const DEFAULT_HOUR_HEIGHT = 120; // 1시간당 세로축 기준 높이 120px (100%)
const RESET_HOUR_HEIGHT = 114; // 이동시간 일정표 내용이 전부 보이도록 조정한 최적 초기화 높이 114px (95%)
const MIN_HOUR_HEIGHT = 34; // 24시간 전체 한눈에 보기 높이 (스크롤 없이 약 800px에 쏙 들어옴)
const MAX_HOUR_HEIGHT = 240; // 최대 확대 높이 (200%)

function parseSafeDate(dateStr?: string): Date | null {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  return isValid(d) ? d : null;
}

interface PositionedEvent {
  item: LectureItem;
  top: number;
  height: number;
  colIndex: number;
  totalColumns: number;
  isTravelBlock: boolean;
}

/**
 * 특정 요일의 시간 지정 일정들을 분석하여 중첩되는 일정에 열(Column) 번호와 총 열 개수를 할당합니다.
 * (구글 캘린더 스타일 가로 N등분 Side-by-Side 레이아웃)
 */
function layoutDayEvents(
  events: LectureItem[],
  calcPos: (startIso: string, endIso?: string, isTravel?: boolean) => { top: number; height: number }
): PositionedEvent[] {
  if (events.length === 0) return [];

  // 각 일정의 시작/종료 시각(ms) 및 위치 계산
  const parsed = events.map((item) => {
    const sDate = parseSafeDate(item.startDateTime) || new Date();
    let eDate = parseSafeDate(item.endDateTime);
    if (!eDate || eDate.getTime() <= sDate.getTime()) {
      eDate = new Date(sDate.getTime() + 30 * 60 * 1000); // 종료 시간이 없거나 유효하지 않으면 30분으로 보정
    }
    const isTravelBlock =
      Boolean(item.isTravelItem) ||
      (item.summary || "").startsWith("🚗") ||
      (item.summary || "").startsWith("[출발]") ||
      (item.summary || "").includes("출발 (권장)");

    const pos = calcPos(item.startDateTime, item.endDateTime, isTravelBlock);

    return {
      item,
      startMs: sDate.getTime(),
      endMs: eDate.getTime(),
      top: pos.top,
      height: pos.height,
      isTravelBlock,
    };
  });

  // 시작 시각 오름차순, 동일 시각일 경우 긴 일정(종료 시각 내림차순) 우선 정렬
  parsed.sort((a, b) => {
    if (a.startMs !== b.startMs) return a.startMs - b.startMs;
    return b.endMs - a.endMs;
  });

  // 연속적으로 중첩되는 일정들을 클러스터(그룹)로 묶음
  const clusters: (typeof parsed)[] = [];
  let currentCluster: typeof parsed = [];
  let clusterEndMs = 0;

  for (const ev of parsed) {
    if (currentCluster.length === 0) {
      currentCluster.push(ev);
      clusterEndMs = ev.endMs;
    } else {
      // 이전 일정들의 최대 종료 시각보다 먼저 시작하면 중첩 발생
      if (ev.startMs < clusterEndMs) {
        currentCluster.push(ev);
        clusterEndMs = Math.max(clusterEndMs, ev.endMs);
      } else {
        clusters.push(currentCluster);
        currentCluster = [ev];
        clusterEndMs = ev.endMs;
      }
    }
  }
  if (currentCluster.length > 0) {
    clusters.push(currentCluster);
  }

  // 각 클러스터 내에서 그리디 방식으로 열(Column) 할당
  const positioned: PositionedEvent[] = [];

  for (const cluster of clusters) {
    const columnEnds: number[] = [];
    const eventCols: { ev: typeof parsed[0]; col: number }[] = [];

    for (const ev of cluster) {
      let assignedCol = -1;
      for (let c = 0; c < columnEnds.length; c++) {
        if (columnEnds[c] <= ev.startMs) {
          assignedCol = c;
          columnEnds[c] = ev.endMs;
          break;
        }
      }

      if (assignedCol === -1) {
        assignedCol = columnEnds.length;
        columnEnds.push(ev.endMs);
      }

      eventCols.push({ ev, col: assignedCol });
    }

    const totalColumns = columnEnds.length;

    for (const { ev, col } of eventCols) {
      positioned.push({
        item: ev.item,
        top: ev.top,
        height: ev.height,
        colIndex: col,
        totalColumns,
        isTravelBlock: ev.isTravelBlock,
      });
    }
  }

  return positioned;
}

export const WeeklyCalendarView: React.FC<WeeklyCalendarViewProps> = ({
  currentDate,
  lectures,
  onSelectLecture,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const horizontalScrollRef = useRef<HTMLDivElement>(null);
  const hasInitializedScrollRef = useRef<boolean>(false);
  // 초기값은 고정 기본값으로 설정하여 SSR과 클라이언트 간 Hydration Mismatch를 방지
  const [hourHeight, setHourHeight] = useState<number>(RESET_HOUR_HEIGHT);
  const hourHeightRef = useRef<number>(RESET_HOUR_HEIGHT);
  useEffect(() => {
    hourHeightRef.current = hourHeight;
  }, [hourHeight]);

  // 두 손가락 핀치 줌(Pinch-to-Zoom) 상태 저장 Ref
  const pinchStateRef = useRef<{
    initialDistance: number;
    initialHourHeight: number;
    centerClientY: number;
    initialScrollTop: number;
  } | null>(null);

  const [collapseDawn, setCollapseDawn] = useState<boolean>(true);
  const [isSettingsLoaded, setIsSettingsLoaded] = useState<boolean>(false);
  const [scrollbarWidth, setScrollbarWidth] = useState<number>(0);
  // 모바일 가로 폭 모드: 기본값 false(7일 한눈에 좌우 고정 모드)로 설정하여 좌우 흔들림 원천 차단
  const [mobileWideMode, setMobileWideMode] = useState<boolean>(false);

  // 실시간 현재 시각 상태 (구글 캘린더 스타일 현재 시각 빨간선 표시용)
  const [currentTime, setCurrentTime] = useState<Date | null>(null);

  useEffect(() => {
    setCurrentTime(new Date());
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 30000); // 30초마다 현재 시각 갱신
    return () => clearInterval(timer);
  }, []);

  // 스크롤바 너비 동적 측정: 일정표 세로줄과 날짜 세로줄이 완벽히 정렬되도록 헤더/종일 영역 우측에 스페이서 배치
  useEffect(() => {
    const updateScrollbarWidth = () => {
      if (scrollContainerRef.current) {
        const sbw =
          scrollContainerRef.current.offsetWidth - scrollContainerRef.current.clientWidth;
        setScrollbarWidth(Math.max(0, sbw));
      }
    };

    updateScrollbarWidth();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && scrollContainerRef.current) {
      observer = new ResizeObserver(updateScrollbarWidth);
      observer.observe(scrollContainerRef.current);
    }

    window.addEventListener("resize", updateScrollbarWidth);
    return () => {
      if (observer) observer.disconnect();
      window.removeEventListener("resize", updateScrollbarWidth);
    };
  }, [hourHeight, collapseDawn, mobileWideMode]);

  // 마운트 후 로컬스토리지에 저장된 사용자 선호 설정 복원
  useEffect(() => {
    const savedHeight = localStorage.getItem("preferred_hour_height");
    if (savedHeight) {
      const val = Number(savedHeight);
      if (!isNaN(val) && val >= MIN_HOUR_HEIGHT && val <= MAX_HOUR_HEIGHT) {
        setHourHeight(val);
        hourHeightRef.current = val;
      }
    }
    const savedDawn = localStorage.getItem("calendar_collapse_dawn");
    if (savedDawn !== null) {
      setCollapseDawn(savedDawn === "true");
    }
    setIsSettingsLoaded(true);
  }, []);

  // 🤏 스마트폰 두 손가락 핀치 줌(Pinch-to-Zoom)으로 일정표 세로 확대/축소 지원
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
        if (dist > 10) {
          pinchStateRef.current = {
            initialDistance: dist,
            initialHourHeight: hourHeightRef.current,
            centerClientY: (t1.clientY + t2.clientY) / 2,
            initialScrollTop: container.scrollTop,
          };
        }
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchStateRef.current) {
        // 두 손가락으로 벌리거나 오므릴 때 기본 스크롤을 막고 세로 시간표 배율 조절
        e.preventDefault();
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const currentDist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
        const ratio = currentDist / pinchStateRef.current.initialDistance;
        const nextHeight = Math.round(
          Math.min(
            MAX_HOUR_HEIGHT,
            Math.max(MIN_HOUR_HEIGHT, pinchStateRef.current.initialHourHeight * ratio)
          )
        );

        if (nextHeight !== hourHeightRef.current) {
          const rect = container.getBoundingClientRect();
          const offsetYInViewport = pinchStateRef.current.centerClientY - rect.top;
          const actualRatio = nextHeight / pinchStateRef.current.initialHourHeight;
          const newScrollTop = Math.max(
            0,
            (pinchStateRef.current.initialScrollTop + offsetYInViewport) * actualRatio -
              offsetYInViewport
          );

          hourHeightRef.current = nextHeight;
          setHourHeight(nextHeight);
          container.scrollTop = newScrollTop;
          localStorage.setItem("preferred_hour_height", String(nextHeight));
          localStorage.setItem("calendar_scroll_top", String(newScrollTop));
        }
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchStateRef.current = null;
      }
    };

    container.addEventListener("touchstart", handleTouchStart, { passive: true });
    container.addEventListener("touchmove", handleTouchMove, { passive: false });
    container.addEventListener("touchend", handleTouchEnd, { passive: true });
    container.addEventListener("touchcancel", handleTouchEnd, { passive: true });

    return () => {
      container.removeEventListener("touchstart", handleTouchStart);
      container.removeEventListener("touchmove", handleTouchMove);
      container.removeEventListener("touchend", handleTouchEnd);
      container.removeEventListener("touchcancel", handleTouchEnd);
    };
  }, []);

  const handleToggleMobileWideMode = (nextVal: boolean) => {
    setMobileWideMode(nextVal);
    if (!nextVal && horizontalScrollRef.current) {
      horizontalScrollRef.current.scrollLeft = 0;
    }
  };

  // 변경 시 로컬 스토리지 저장
  const handleUpdateHourHeight = (newHeight: number) => {
    const clamped = Math.min(MAX_HOUR_HEIGHT, Math.max(MIN_HOUR_HEIGHT, newHeight));
    hourHeightRef.current = clamped;
    setHourHeight(clamped);
    if (typeof window !== "undefined") {
      localStorage.setItem("preferred_hour_height", String(clamped));
    }
  };

  const handleToggleCollapseDawn = () => {
    setCollapseDawn((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") {
        localStorage.setItem("calendar_collapse_dawn", String(next));
      }
      // 새벽 시간대 접기/펼치기 시에도 현재 보고 있던 시간대 위치가 유지되도록 스크롤 보정
      if (scrollContainerRef.current) {
        const delta = 6 * hourHeight - 28; // 0~6시 높이(6 * hourHeight)와 접힘 안내 바(28px) 차이
        const nextScrollTop = Math.max(
          0,
          scrollContainerRef.current.scrollTop + (next ? -delta : delta)
        );
        requestAnimationFrame(() => {
          if (scrollContainerRef.current) {
            scrollContainerRef.current.scrollTop = nextScrollTop;
            localStorage.setItem("calendar_scroll_top", String(nextScrollTop));
          }
        });
      }
      return next;
    });
  };

  // 표시할 시간 목록 (새벽 접힘 시 6시~23시, 펼침 시 0시~23시)
  const displayedHours = useMemo(() => {
    return collapseDawn ? HOURS.filter((h) => h >= 6) : HOURS;
  }, [collapseDawn]);

  const getMorningScrollTop = (height: number, dawnCollapsed: boolean = collapseDawn) => {
    const targetHour = 8;
    const offset = dawnCollapsed ? 6 : 0;
    return Math.max(0, (targetHour - offset) * height - 20);
  };

  // 스크롤 이동 시 현재 시간대 위치(scrollTop)를 저장하여 주간 이동 및 재렌더링 시에도 유지
  const handleScroll = () => {
    if (!hasInitializedScrollRef.current || !scrollContainerRef.current) return;
    if (typeof window !== "undefined") {
      localStorage.setItem("calendar_scroll_top", String(scrollContainerRef.current.scrollTop));
    }
  };

  // 초기화 버튼 (사용자 지정 위치: 95% / 114px 및 오전 8시 위치로 복원)
  const handleResetZoom = () => {
    handleUpdateHourHeight(RESET_HOUR_HEIGHT);
    const resetTop = getMorningScrollTop(RESET_HOUR_HEIGHT);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = resetTop;
    }
    if (typeof window !== "undefined") {
      localStorage.setItem("calendar_scroll_top", String(resetTop));
    }
  };

  // 3번 위치: 전체보기 버튼 (스크롤 없이 전체가 한눈에 들어오는 34px 및 스크롤 상단 이동)
  const handleFitAllView = () => {
    handleUpdateHourHeight(MIN_HOUR_HEIGHT);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    if (typeof window !== "undefined") {
      localStorage.setItem("calendar_scroll_top", "0");
    }
  };

  // 안전한 기준 날짜
  const safeCurrentDate = useMemo(() => {
    return isValid(currentDate) ? currentDate : new Date();
  }, [currentDate]);

  // 현재 날짜가 포함된 주의 일요일~토요일 7일 계산
  const weekStart = useMemo(
    () => startOfWeek(safeCurrentDate, { weekStartsOn: 0 }),
    [safeCurrentDate]
  );
  const weekEnd = useMemo(
    () => endOfWeek(safeCurrentDate, { weekStartsOn: 0 }),
    [safeCurrentDate]
  );
  const weekDays = useMemo(
    () => eachDayOfInterval({ start: weekStart, end: weekEnd }),
    [weekStart, weekEnd]
  );

  // 최초 마운트 시에만 저장된 스크롤 위치(없으면 아침 8시 위치)로 1회 복원 (주간 이동 시에는 현재 시간대 유지)
  useEffect(() => {
    if (!isSettingsLoaded || hasInitializedScrollRef.current) return;
    if (scrollContainerRef.current) {
      hasInitializedScrollRef.current = true;
      const savedScrollTop = localStorage.getItem("calendar_scroll_top");
      if (savedScrollTop !== null && !isNaN(Number(savedScrollTop))) {
        scrollContainerRef.current.scrollTop = Math.max(0, Number(savedScrollTop));
      } else {
        scrollContainerRef.current.scrollTop = getMorningScrollTop(hourHeight, collapseDawn);
      }
    }
  }, [isSettingsLoaded, hourHeight, collapseDawn]);

  // 모바일 넓게 보기(가로 스크롤) 모드일 때 오늘 요일이 화면 중앙에 오도록 자동 가로 스크롤
  useEffect(() => {
    if (!mobileWideMode || !horizontalScrollRef.current) return;
    const todayIdx = weekDays.findIndex((d) => isToday(d));
    if (todayIdx > 1) {
      const targetLeft = Math.max(0, (todayIdx - 1) * 96);
      horizontalScrollRef.current.scrollTo({ left: targetLeft, behavior: "smooth" });
    }
  }, [mobileWideMode, weekDays]);

  // 유효한 일정만 거르고, 종일 일정과 시간 지정 일정 분리 (지난 강의 출발 일정 실시간 렌더링 배제)
  const { allDayEvents, timedEvents } = useMemo(() => {
    const allDay: LectureItem[] = [];
    const timed: LectureItem[] = [];
    const autoDeleteEnabled = getSavedAutoDeletePassedTravel();
    const deleteCriterion = getSavedTravelDeleteCriterion();
    const now = new Date();

    const validLectures = (lectures || []).filter((it) => it.isLecture && !it.isTravelItem);
    const validLectureIds = new Set(validLectures.map((l) => l.id));

    (lectures || []).forEach((it) => {
      if (!it || !it.startDateTime) return;
      const sDate = parseSafeDate(it.startDateTime);
      if (!sDate) return;

      const isTravel =
        it.isTravelItem ||
        (it.summary || "").startsWith("🚗") ||
        (it.summary || "").startsWith("[출발]") ||
        (it.summary || "").includes("출발 (권장)");

      // 💡 강의시간이 지난 강의의 출발 일정표는 주간 캘린더 화면에서도 즉시 렌더링 제외
      if (isTravel && autoDeleteEnabled) {
        const matchedLecture = validLectures.find((lec) =>
          isRelatedTravelEventCommon(it, lec, validLectureIds)
        );
        if (matchedLecture && isLectureTimePassed(matchedLecture, now, deleteCriterion)) {
          return;
        }
        if (!matchedLecture) {
          const endDt = parseSafeDate(it.endDateTime) || sDate;
          if (endDt.getTime() < now.getTime()) {
            const sameDayFutureLectures = validLectures.filter((lec) => {
              const lStart = parseSafeDate(lec.startDateTime);
              return (
                lStart &&
                lStart.toDateString() === endDt.toDateString() &&
                lStart.getTime() > now.getTime()
              );
            });
            if (sameDayFutureLectures.length === 0) {
              return;
            }
          }
        }
      }

      const isAllDayFormat =
        it.startDateTime.length === 10 ||
        (it.startDateTime.includes("T00:00:00") && (it.endDateTime || "").includes("T23:59"));

      if (isAllDayFormat) {
        allDay.push(it);
      } else {
        timed.push(it);
      }
    });

    return { allDayEvents: allDay, timedEvents: timed };
  }, [lectures]);

  // 각 일정의 그리드 위치(top, height) 계산
  const calculatePosition = (startIso: string, endIso?: string, isTravel: boolean = false) => {
    try {
      const start = parseSafeDate(startIso) || new Date();
      const end = parseSafeDate(endIso) || new Date(start.getTime() + 60 * 60 * 1000);

      const startHours = start.getHours() + start.getMinutes() / 60;
      let durationHours = (end.getTime() - start.getTime()) / (1000 * 60 * 60);

      if (isNaN(durationHours) || durationHours <= 0.2) durationHours = 0.4;

      const offsetHours = collapseDawn ? 6 : 0;
      const effectiveStartHours = collapseDawn ? Math.max(0, startHours - offsetHours) : startHours;
      const headerOffset = collapseDawn ? 28 : 0; // 접힘 안내 바 높이 (h-7 = 28px)

      const top = headerOffset + effectiveStartHours * hourHeight;
      // 이동시간 일정표는 아이콘 및 출발/도착 시간 3줄이 잘리지 않고 모두 표시되도록 최소 52px 보장
      const minHeight = isTravel ? 52 : 32;
      const height = Math.max(durationHours * hourHeight, minHeight);

      return { top, height };
    } catch {
      return { top: 0, height: hourHeight };
    }
  };

  // 구글 캘린더 스타일 현재 시각 표시선(빨간선)의 Y축 위치(px) 계산
  const getCurrentTimeTop = (date: Date) => {
    const hours = date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
    const offsetHours = collapseDawn ? 6 : 0;
    const headerOffset = collapseDawn ? 28 : 0;

    // 새벽(0~6시) 접힘 상태인 경우: 28px 높이 안내 바 영역에 비례하여 위치
    if (collapseDawn && hours < 6) {
      return (hours / 6) * 28;
    }

    const effectiveHours = collapseDawn ? Math.max(0, hours - offsetHours) : hours;
    return headerOffset + effectiveHours * hourHeight;
  };

  // 그리드 템플릿 클래스: 모바일에서는 시간축을 38px로 줄이고 minmax(0,1fr)로 헤더/본문 열 너비를 100% 일치시킴
  const gridColsClass =
    "grid grid-cols-[38px_repeat(7,minmax(0,1fr))] sm:grid-cols-[64px_repeat(7,minmax(0,1fr))]";

  return (
    <div className="flex flex-col sm:flex-row items-stretch sm:items-start gap-2 sm:gap-3">
      {/* 📱 모바일 전용 상단 초슬림 컨트롤 바 (0~6시 버튼 제거, 크게보기 줄바꿈 정리) */}
      <div className="flex sm:hidden items-center justify-between gap-2 bg-white rounded-xl border border-slate-200/90 px-2.5 py-1.5 shadow-2xs select-none">
        {/* 모바일 보기 방식 토글: 크게보기 / (좌우이동) vs 7일 한눈에 */}
        <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200/60 text-[11px] font-bold">
          <button
            type="button"
            onClick={() => handleToggleMobileWideMode(true)}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md transition-all ${
              mobileWideMode
                ? "bg-blue-600 text-white shadow-2xs"
                : "text-slate-600"
            }`}
          >
            <Columns3 className="w-3.5 h-3.5 shrink-0" />
            <span className="flex flex-col items-center leading-tight whitespace-nowrap">
              <span>크게보기</span>
              <span className="text-[9.5px] font-medium opacity-90">(좌우이동)</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => handleToggleMobileWideMode(false)}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md transition-all whitespace-nowrap ${
              !mobileWideMode
                ? "bg-blue-600 text-white shadow-2xs"
                : "text-slate-600"
            }`}
          >
            <Grid className="w-3.5 h-3.5 shrink-0" />
            <span>7일 한눈에</span>
          </button>
        </div>

        {/* 모바일 세로 배율 버튼 (두 손가락 핀치 줌도 동시 지원) */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => handleUpdateHourHeight(hourHeight - 15)}
            className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 border border-slate-200"
            title="세로 축소"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleResetZoom}
            className="px-2 h-7 rounded-lg bg-blue-50 text-blue-700 font-bold text-[11px] border border-blue-200"
            title="기본 배율 복원"
          >
            {Math.round((hourHeight / DEFAULT_HOUR_HEIGHT) * 100)}%
          </button>
          <button
            type="button"
            onClick={() => handleUpdateHourHeight(hourHeight + 15)}
            className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 border border-slate-200"
            title="세로 확대"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 🔴 PC 데스크톱 전용 좌측 세로 줌 & 뷰 컨트롤 바 (0~6시 버튼 제거) */}
      <div className="hidden sm:flex w-16 bg-white rounded-2xl border border-slate-200/90 shadow-sm p-2 flex-col items-center justify-between h-[850px] select-none shrink-0">
        {/* 상단 컨트롤 영역: 초기화 버튼 */}
        <div className="flex flex-col items-center gap-1 pt-1 w-full">
          <button
            type="button"
            onClick={handleResetZoom}
            title={`기본 크기로 초기화 (${Math.round((RESET_HOUR_HEIGHT / DEFAULT_HOUR_HEIGHT) * 100)}%)`}
            className="w-10 h-10 rounded-xl bg-slate-50 hover:bg-blue-50 text-slate-700 hover:text-blue-600 border border-slate-200 hover:border-blue-300 flex flex-col items-center justify-center transition-all active:scale-95 shadow-2xs group"
          >
            <RotateCcw className="w-4 h-4 group-hover:-rotate-45 transition-transform" />
          </button>
          <span className="text-[10px] font-black text-slate-700">초기화</span>
          <span suppressHydrationWarning className="text-[9px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded-full border border-blue-100">
            {Math.round((hourHeight / DEFAULT_HOUR_HEIGHT) * 100)}%
          </span>
        </div>

        {/* 2번 위치: 세로 bar 슬라이드 기능 */}
        <div className="flex-1 flex flex-col items-center justify-center my-2 py-1 relative gap-2.5">
          {/* 확대 (+) 단추 */}
          <button
            type="button"
            onClick={() => handleUpdateHourHeight(hourHeight + 15)}
            className="w-11 h-20 rounded-2xl bg-slate-50 hover:bg-blue-50 text-slate-700 hover:text-blue-600 border border-slate-200 hover:border-blue-300 flex items-center justify-center transition-all active:scale-95 shadow-2xs group"
            title="확대 (+)"
          >
            <ZoomIn className="w-6 h-6 group-hover:scale-110 transition-transform stroke-[2.4]" />
          </button>

          {/* 세로 슬라이더 바 */}
          <div className="h-60 flex items-center justify-center relative my-1">
            <input
              type="range"
              min={MIN_HOUR_HEIGHT}
              max={MAX_HOUR_HEIGHT}
              step={2}
              value={hourHeight}
              onChange={(e) => handleUpdateHourHeight(Number(e.target.value))}
              className="h-52 w-8 accent-blue-600 cursor-pointer appearance-none bg-slate-200 hover:bg-slate-300 rounded-full transition-colors border border-slate-300/60 shadow-inner"
              style={{
                writingMode: "vertical-lr",
                direction: "rtl",
              }}
              title={`세로 높이 조절: ${hourHeight}px (${Math.round((hourHeight / DEFAULT_HOUR_HEIGHT) * 100)}%)`}
            />
          </div>

          {/* 축소 (-) 단추 */}
          <button
            type="button"
            onClick={() => handleUpdateHourHeight(hourHeight - 15)}
            className="w-11 h-20 rounded-2xl bg-slate-50 hover:bg-blue-50 text-slate-700 hover:text-blue-600 border border-slate-200 hover:border-blue-300 flex items-center justify-center transition-all active:scale-95 shadow-2xs group"
            title="축소 (-)"
          >
            <ZoomOut className="w-6 h-6 group-hover:scale-110 transition-transform stroke-[2.4]" />
          </button>
        </div>

        {/* 3번 위치: 전체보기 버튼 */}
        <div className="flex flex-col items-center gap-1 pb-1">
          <button
            type="button"
            onClick={handleFitAllView}
            title="24시간 전체 한눈에 보기"
            className="w-10 h-10 rounded-xl bg-slate-50 hover:bg-indigo-50 text-slate-700 hover:text-indigo-600 border border-slate-200 hover:border-indigo-300 flex flex-col items-center justify-center transition-all active:scale-95 shadow-2xs group"
          >
            <Maximize2 className="w-4 h-4 group-hover:scale-110 transition-transform" />
          </button>
          <span className="text-[10px] font-black text-slate-700">전체보기</span>
        </div>
      </div>

      {/* 우측 주간 캘린더 타임테이블 (기본값: 좌우 방향 완전 고정 overflow-x-hidden) */}
      <div
        ref={horizontalScrollRef}
        className={`flex-1 bg-white rounded-2xl border border-slate-200/90 shadow-sm flex flex-col h-[72vh] sm:h-[850px] min-w-0 ${
          mobileWideMode ? "overflow-x-auto sm:overflow-hidden" : "overflow-x-hidden"
        }`}
      >
        <div
          className={`flex flex-col flex-1 min-h-0 ${
            mobileWideMode ? "min-w-[680px] sm:min-w-0" : "min-w-0 w-full"
          }`}
        >
          {/* 1. 상단 요일 & 날짜 헤더 (7열 정렬 고정) */}
          <div className="flex border-b border-slate-200 bg-slate-50/95 sticky top-0 z-20">
            <div className={`flex-1 ${gridColsClass} min-w-0`}>
              <div className="py-1.5 sm:py-2.5 text-[9px] sm:text-[11px] font-bold text-slate-400 flex items-center justify-center border-r border-slate-200">
                <span className="hidden sm:inline">GMT+9</span>
                <span className="sm:hidden">시간</span>
              </div>

              {weekDays.map((day, idx) => {
                const isCurrentToday = isToday(day);
                const dayName = format(day, "E", { locale: ko });
                const dayNumber = format(day, "d");

                return (
                  <div
                    key={idx}
                    className={`py-1.5 sm:py-2 px-0.5 sm:px-1 text-center border-r border-slate-200 flex items-center justify-center min-w-0 ${
                      isCurrentToday ? "bg-blue-50/70" : ""
                    }`}
                  >
                    <div
                      className={`inline-flex flex-col sm:flex-row items-center justify-center px-1.5 sm:px-3 py-0.5 sm:py-1 rounded-xl sm:rounded-full text-xs sm:text-lg font-bold transition-colors leading-tight ${
                        isCurrentToday
                          ? "bg-blue-600 text-white shadow-xs"
                          : idx === 0
                          ? "text-rose-600"
                          : idx === 6
                          ? "text-blue-600"
                          : "text-slate-800"
                      }`}
                    >
                      <span>{dayNumber}</span>
                      <span
                        className={`text-[10px] sm:text-sm sm:ml-1 font-medium ${
                          isCurrentToday
                            ? "text-blue-100"
                            : idx === 0
                            ? "text-rose-500"
                            : idx === 6
                            ? "text-blue-500"
                            : "text-slate-500"
                        }`}
                      >
                        ({dayName})
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
            {/* 오른쪽 스크롤바 여백 */}
            {scrollbarWidth > 0 && (
              <div
                style={{ width: `${scrollbarWidth}px` }}
                className="shrink-0 bg-slate-50/95"
              />
            )}
          </div>

          {/* 2. 종일 일정 섹션 */}
          <div className="flex border-b border-slate-200 bg-slate-50/40 text-xs">
            <div className={`flex-1 ${gridColsClass} min-w-0`}>
              <div className="p-1 sm:p-2 text-[9px] sm:text-[10px] font-bold text-slate-400 text-center border-r border-slate-200 flex items-center justify-center">
                종일
              </div>
              {weekDays.map((day, dIdx) => {
                const dayEvents = allDayEvents.filter((e) => {
                  const d = parseSafeDate(e.startDateTime);
                  return d ? isSameDay(d, day) : false;
                });
                return (
                  <div
                    key={dIdx}
                    className="p-0.5 sm:p-1 border-r border-slate-200 space-y-1 min-h-[30px] sm:min-h-[38px] min-w-0"
                  >
                    {dayEvents.map((ev) => {
                      const colors = resolveEventColors(ev);
                      return (
                        <div
                          key={ev.id}
                          onClick={() => onSelectLecture(ev)}
                          style={{
                            backgroundColor: colors.bg,
                            color: colors.text,
                          }}
                          className="px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-md font-normal text-[10px] sm:text-[11px] truncate cursor-pointer shadow-xs hover:brightness-105 transition-all"
                        >
                          {ev.summary}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
            {/* 오른쪽 스크롤바 여백 */}
            {scrollbarWidth > 0 && (
              <div
                style={{ width: `${scrollbarWidth}px` }}
                className="shrink-0 bg-slate-50/40"
              />
            )}
          </div>

          {/* 3. 24시간 타임테이블 스크롤 영역 (세로 스크롤 전용 및 두 손가락 핀치 줌 지원) */}
          <div
            ref={scrollContainerRef}
            onScroll={handleScroll}
            className="flex-1 overflow-y-auto overflow-x-hidden touch-pan-y relative scrollbar-thin scrollbar-thumb-slate-200"
          >
            <div className={`${gridColsClass} relative min-w-0`}>
              {/* 시간축 라벨 열 (00시~06시 연한 보라색 배경 + 클릭 시 새벽 접기/펼치기) */}
              <div className="border-r border-slate-200 bg-white select-none">
                {collapseDawn && (
                  <button
                    type="button"
                    onClick={handleToggleCollapseDawn}
                    title="클릭하여 00시~06시 펼치기"
                    className="w-full h-7 bg-purple-100 hover:bg-purple-200 border-b border-purple-200 flex items-center justify-center text-[9px] sm:text-[10px] font-semibold text-purple-800 transition-colors cursor-pointer"
                  >
                    0~6↕
                  </button>
                )}
                {displayedHours.map((hour) => {
                  const displayHour = `${String(hour).padStart(2, "0")}시`;
                  const isDawnHour = hour >= 0 && hour <= 6;

                  return (
                    <div
                      key={hour}
                      onClick={isDawnHour ? handleToggleCollapseDawn : undefined}
                      style={{ height: `${hourHeight}px` }}
                      title={
                        isDawnHour
                          ? collapseDawn
                            ? "클릭하여 00시~06시 새벽 시간대 펼치기"
                            : "클릭하여 00시~06시 새벽 시간대 접기"
                          : undefined
                      }
                      className={`relative border-b flex justify-center sm:justify-end sm:pr-2.5 pt-1 transition-colors ${
                        isDawnHour
                          ? "bg-purple-100/80 hover:bg-purple-200/80 border-purple-200/80 cursor-pointer"
                          : "bg-white border-slate-200/80"
                      }`}
                    >
                      <span
                        className={`text-[10px] sm:text-sm select-none tracking-tight ${
                          isDawnHour
                            ? "font-semibold text-purple-800"
                            : "font-semibold text-slate-700"
                        }`}
                      >
                        {displayHour}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* 7개 요일 타임 슬롯 열 */}
              {weekDays.map((day, dayIndex) => {
                const isCurrentToday = isToday(day);
                const dayEvents = timedEvents.filter((item) => {
                  const d = parseSafeDate(item.startDateTime);
                  return d ? isSameDay(d, day) : false;
                });

                return (
                  <div
                    key={dayIndex}
                    className="relative border-r border-slate-200/80 bg-white min-w-0"
                  >
                    {collapseDawn && (
                      <div
                        onClick={handleToggleCollapseDawn}
                        title="클릭 시 자정~오전6시 펼치기"
                        className="h-7 bg-purple-50/70 hover:bg-purple-100/70 border-b border-purple-200/70 flex items-center justify-center cursor-pointer transition-colors group"
                      >
                        <span className="text-[9px] sm:text-[10px] font-normal text-purple-400 group-hover:text-purple-700 tracking-wider truncate">
                          ···
                        </span>
                      </div>
                    )}
                    {displayedHours.map((h) => (
                      <div
                        key={h}
                        style={{ height: `${hourHeight}px` }}
                        className="border-b border-slate-200/80 relative pointer-events-none"
                      >
                        <div className="absolute top-1/2 left-0 right-0 border-b border-dashed border-slate-100" />
                      </div>
                    ))}

                    {/* 해당 요일의 일정 블록들 렌더링 (얇고 깔끔한 폰트 적용) */}
                    {layoutDayEvents(dayEvents, calculatePosition).map((posEvent) => {
                      const item = posEvent.item;
                      const isTravelBlock = posEvent.isTravelBlock;
                      const isMultiColumn = posEvent.totalColumns > 1;

                      const colors = resolveEventColors(item);

                      const sDate = parseSafeDate(item.startDateTime) || new Date();
                      const eDate = parseSafeDate(item.endDateTime);

                      const startTimeFormatted = format(sDate, "HH:mm");
                      const endTimeFormatted = eDate ? format(eDate, "HH:mm") : "";
                      const endTimeFullFormatted = eDate ? format(eDate, "HH:mm") : "";

                      // 구글 캘린더 스타일 가로 N등분 분할 위치 계산
                      const colWidthPercent = 100 / posEvent.totalColumns;
                      const leftPercent = posEvent.colIndex * colWidthPercent;
                      const leftStyle = isMultiColumn ? `calc(${leftPercent}% + 1px)` : "2px";
                      const widthStyle = isMultiColumn
                        ? `calc(${colWidthPercent}% - 2px)`
                        : "calc(100% - 4px)";

                      return (
                        <div
                          key={item.id}
                          onClick={() => onSelectLecture(item)}
                          style={{
                            top: `${posEvent.top}px`,
                            height: `${posEvent.height}px`,
                            left: leftStyle,
                            width: widthStyle,
                            backgroundColor: colors.bg,
                            color: colors.text,
                            borderColor: colors.border,
                          }}
                          className={`absolute rounded-lg sm:rounded-xl cursor-pointer shadow-sm hover:shadow-lg transition-all select-none overflow-hidden z-10 hover:z-30 border ${
                            isTravelBlock
                              ? "px-1 sm:px-2 py-1 border-dashed opacity-95 ring-1 ring-slate-400 flex flex-col justify-start gap-0.5 min-h-[48px]"
                              : "p-1 sm:p-2"
                          }`}
                          title={`${item.summary} (${startTimeFormatted} ~ ${endTimeFullFormatted})`}
                        >
                          {isTravelBlock ? (
                            <>
                              {/* 1줄: (자동차아이콘) */}
                              <div className="flex items-center">
                                <Car className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-white shrink-0" />
                              </div>
                              {/* 2줄: 출발시간 (얇은 폰트) */}
                              <div className="text-[9px] sm:text-[11px] font-normal leading-tight truncate whitespace-nowrap">
                                {startTimeFormatted}
                              </div>
                              {/* 3줄: 도착시간 (얇은 폰트) */}
                              <div className="text-[9px] sm:text-[11px] font-normal leading-tight truncate whitespace-nowrap opacity-95">
                                {endTimeFullFormatted}
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="flex items-start gap-1 mb-0.5 sm:mb-1">
                                {item.isLecture ? (
                                  <div className="hidden sm:block p-0.5 bg-black/20 rounded mt-0.5 shrink-0">
                                    <GraduationCap className="w-3.5 h-3.5 text-white shrink-0" />
                                  </div>
                                ) : null}
                                <span
                                  className={`font-normal whitespace-pre-line break-all sm:break-words leading-tight ${
                                    isMultiColumn ? "text-[10px] sm:text-[11px]" : "text-[11px] sm:text-xs"
                                  }`}
                                >
                                  {item.summary || item.organization || "제목 없음"}
                                </span>
                              </div>

                              <div
                                className={`opacity-95 truncate flex items-center gap-0.5 sm:gap-1 font-normal ${
                                  isMultiColumn ? "text-[9px] sm:text-[10px]" : "text-[9.5px] sm:text-[11px]"
                                }`}
                              >
                                <Clock className="hidden sm:block w-3 h-3 shrink-0 opacity-80" />
                                <span>
                                  {startTimeFormatted}~{endTimeFormatted}
                                </span>
                              </div>

                              {posEvent.height > 50 && (
                                <div className="text-[9px] sm:text-[10px] opacity-85 truncate mt-0.5 sm:mt-1 font-normal">
                                  {item.lectureLocation || item.visitLocation || item.orgAddress || ""}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      );
                    })}

                    {/* 🔴 구글 캘린더 스타일 현재 시각 표시 인디케이터 */}
                    {isCurrentToday && currentTime && (
                      <div
                        style={{ top: `${getCurrentTimeTop(currentTime)}px` }}
                        className="absolute left-0 right-0 z-20 pointer-events-none -translate-y-1/2 flex items-center"
                        title={`현재 시각: ${format(currentTime, "a h:mm", { locale: ko })}`}
                      >
                        <div className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-red-500 -ml-1.5 shadow-xs shrink-0 ring-2 ring-white" />
                        <div className="flex-1 h-[2px] bg-red-500 shadow-xs" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
