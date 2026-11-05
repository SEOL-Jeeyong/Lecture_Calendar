"use client";

import React, { useMemo, useRef, useEffect, useState } from "react";
import { LectureItem } from "@/types/lecture";
import { resolveEventColors } from "@/lib/googleColors";
import {
  startOfWeek,
  endOfWeek,
  startOfDay,
  eachDayOfInterval,
  format,
  isSameDay,
  isValid,
} from "date-fns";
import { ko } from "date-fns/locale";
import { getKstNow, getEventDateRange, formatDateTimeRange } from "@/lib/utils";
import { Car, GraduationCap, Clock, ZoomIn, ZoomOut, RotateCcw, Maximize2, Columns3, Grid, Plus } from "lucide-react";
import {
  format24HourTime,
  getSavedAutoDeletePassedTravel,
  getSavedTravelDeleteCriterion,
  isLectureTimePassed,
  isRelatedTravelEventCommon,
} from "@/lib/traffic";
import { ScheduleSearchBar } from "@/components/ScheduleSearchBar";

interface WeeklyCalendarViewProps {
  currentDate: Date;
  lectures: LectureItem[];
  onSelectLecture: (lecture: LectureItem) => void;
  onPrevWeek?: () => void;
  onNextWeek?: () => void;
  onToggleLecture?: (lecture: LectureItem) => void;
  onCreateLectureAtSlot?: (startIso: string, endIso: string) => void;
  onMoveLecture?: (lecture: LectureItem, newStartIso: string, newEndIso: string) => void;
  /** 모바일 상단 바 검색 및 강의만 보기 연동용 옵셔널 props */
  allLectures?: LectureItem[];
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  onSelectSearchResult?: (lecture: LectureItem) => void;
  monthlyLectureOnly?: boolean;
  onToggleMonthlyLectureOnly?: (checked: boolean) => void;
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
  onPrevWeek,
  onNextWeek,
  onToggleLecture,
  onCreateLectureAtSlot,
  onMoveLecture,
  allLectures,
  searchQuery = "",
  onSearchChange,
  onSelectSearchResult,
  monthlyLectureOnly = false,
  onToggleMonthlyLectureOnly,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const headerWrapperRef = useRef<HTMLDivElement>(null);
  const headerScrollRef = useRef<HTMLDivElement>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
  const timetableGridRef = useRef<HTMLDivElement>(null);
  const hasInitializedScrollRef = useRef<boolean>(false);

  // 스마트폰 스크롤 시 날짜(1(일), 2(월) 등) 표시 바가 화면 맨 위(top: 0)에 도착하면 화면 밖으로 나가지 않고 고정되도록 상태 관리
  const [mobilePinnedHeader, setMobilePinnedHeader] = useState<{
    left: number;
    width: number;
    height: number;
  } | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const updateMobileHeaderPin = () => {
      if (window.innerWidth >= 640) {
        setMobilePinnedHeader((prev) => (prev ? null : prev));
        return;
      }
      const container = scrollContainerRef.current;
      const headerEl = headerWrapperRef.current;
      if (!container || !headerEl) return;

      const rect = container.getBoundingClientRect();
      const headerH = headerEl.offsetHeight || 68;

      // 일정표 상단이 화면 맨 위(top <= 0)에 도달했고 일정표 본문이 아직 화면에 남아있으면 최상단에 고정
      if (rect.top <= 0 && rect.bottom > headerH + 24) {
        setMobilePinnedHeader((prev) => {
          if (
            prev &&
            Math.abs(prev.left - rect.left) < 0.5 &&
            Math.abs(prev.width - rect.width) < 0.5 &&
            Math.abs(prev.height - headerH) < 0.5
          ) {
            return prev;
          }
          return {
            left: rect.left,
            width: rect.width,
            height: headerH,
          };
        });
      } else {
        setMobilePinnedHeader((prev) => (prev ? null : prev));
      }
    };

    updateMobileHeaderPin();
    window.addEventListener("scroll", updateMobileHeaderPin, { passive: true, capture: true });
    window.addEventListener("touchmove", updateMobileHeaderPin, { passive: true });
    window.addEventListener("resize", updateMobileHeaderPin);
    return () => {
      window.removeEventListener("scroll", updateMobileHeaderPin, true);
      window.removeEventListener("touchmove", updateMobileHeaderPin);
      window.removeEventListener("resize", updateMobileHeaderPin);
    };
  }, []);
  // 초기값은 고정 기본값으로 설정하여 SSR과 클라이언트 간 Hydration Mismatch를 방지
  const [hourHeight, setHourHeight] = useState<number>(RESET_HOUR_HEIGHT);
  const hourHeightRef = useRef<number>(RESET_HOUR_HEIGHT);
  useEffect(() => {
    hourHeightRef.current = hourHeight;
  }, [hourHeight]);

  // 원클릭 슬롯 선택(박스 표시) 및 드래그 시간 조절 상태
  const [selectedSlot, setSelectedSlot] = useState<{
    dayIndex: number;
    startHourDecimal: number;
    endHourDecimal: number;
    startIso: string;
    endIso: string;
    timeLabel: string;
  } | null>(null);

  // '+ 일정 생성' 박스 리사이즈(상/하 드래그) 추적 상태 ref
  const slotResizeStateRef = useRef<{
    dayIndex: number;
    mode: "top" | "bottom" | "body";
    startClientY: number;
    initialStartDecimal: number;
    initialEndDecimal: number;
    currentStartDecimal: number;
    currentEndDecimal: number;
    activated: boolean;
  } | null>(null);

  // 주간 날짜 변경 시 선택된 슬롯 초기화
  useEffect(() => {
    setSelectedSlot(null);
  }, [currentDate]);

  // 우클릭 강의 ON/OFF 및 드래그 이동 안내 토스트
  const [actionNotice, setActionNotice] = useState<string>("");
  const showActionNotice = (msg: string) => {
    setActionNotice(msg);
  };
  useEffect(() => {
    if (!actionNotice) return;
    const t = setTimeout(() => setActionNotice(""), 2400);
    return () => clearTimeout(t);
  }, [actionNotice]);

  // 드래그 앤 드롭 일정 이동 및 상/하단 길이(시작·종료시간) 조절 상태
  const [dragPreview, setDragPreview] = useState<{
    item: LectureItem;
    mode: "move" | "resize-top" | "resize-bottom";
    dayIndex: number;
    startIso: string;
    endIso: string;
    top: number;
    height: number;
    timeLabel: string;
  } | null>(null);
  const dragStateRef = useRef<{
    item: LectureItem;
    mode: "move" | "resize-top" | "resize-bottom";
    dayIndex: number;
    origStartMs: number;
    origEndMs: number;
    durationMs: number;
    startClientX: number;
    startClientY: number;
    grabOffsetY: number;
    activated: boolean;
  } | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickRef = useRef<boolean>(false);
  const lastTouchTimeRef = useRef<number>(0);

  // 스마트폰 좌우 스와이프 주간 이동 상태 Ref
  const swipeStateRef = useRef<{
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    startTime: number;
    startScrollLeft: number;
    maxScrollLeft: number;
    isHeader: boolean;
  } | null>(null);

  // 두 손가락 핀치 줌(Pinch-to-Zoom) 상태 저장 Ref
  const pinchStateRef = useRef<{
    initialDistance: number;
    initialHourHeight: number;
    centerClientY: number;
    initialScrollTop: number;
  } | null>(null);

  const [collapseDawn, setCollapseDawn] = useState<boolean>(true);
  const [isSettingsLoaded, setIsSettingsLoaded] = useState<boolean>(false);
  const [minFitHeight, setMinFitHeight] = useState<number>(MIN_HOUR_HEIGHT);
  const isFitAllModeRef = useRef<boolean>(false);
  // 모바일 가로 폭 모드: 기본값 false(7일 한눈에 좌우 고정), true 선택 시 크게보기(좌우 자유 이동)
  const [mobileWideMode, setMobileWideMode] = useState<boolean>(false);

  // 현재 창(컨테이너) 높이에 맞춰 23시 하단이 창 가장 하단 근처까지 내려오는 최적 '전체보기' 1시간 높이 계산
  const computeFitHourHeight = (dawnCollapsed: boolean = collapseDawn): number => {
    if (typeof window !== "undefined" && window.innerWidth < 640) {
      return MIN_HOUR_HEIGHT;
    }
    const container = scrollContainerRef.current;
    if (!container || container.clientHeight <= 0) return MIN_HOUR_HEIGHT;
    const containerHeight = container.clientHeight;
    const headerEl = container.querySelector('[data-weekly-header="true"]') as HTMLElement | null;
    const headerHeight = headerEl ? headerEl.offsetHeight : 88;
    const dawnBarHeight = dawnCollapsed ? 28 : 0;
    const hoursCount = dawnCollapsed ? 18 : 24;
    const availableHeight = containerHeight - headerHeight - dawnBarHeight - 2;
    if (availableHeight <= 0) return MIN_HOUR_HEIGHT;
    const fitHeight = Math.floor((availableHeight / hoursCount) * 10) / 10;
    return Math.min(MAX_HOUR_HEIGHT, Math.max(24, fitHeight));
  };

  // 실시간 현재 시각 상태 (KST 기준 오늘 요일 강조 및 현재 시각 빨간선 표시용)
  const [currentTime, setCurrentTime] = useState<Date | null>(null);

  useEffect(() => {
    const updateNow = () => {
      setCurrentTime(getKstNow());
    };
    updateNow();
    const timer = setInterval(updateNow, 30000); // 30초마다 현재 날짜/시각 갱신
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

  // 마운트 후 로컬스토리지에 저장된 사용자 선호 설정 복원
  useEffect(() => {
    const savedDawn = localStorage.getItem("calendar_collapse_dawn");
    const initialDawn = savedDawn !== null ? savedDawn === "true" : true;
    if (savedDawn !== null) {
      setCollapseDawn(initialDawn);
    }
    const savedWide = localStorage.getItem("calendar_mobile_wide_mode");
    if (savedWide !== null) {
      setMobileWideMode(savedWide === "true");
    }

    const fitH = computeFitHourHeight(initialDawn);
    setMinFitHeight(fitH);

    const savedHeight = localStorage.getItem("preferred_hour_height");
    if (savedHeight) {
      const val = Number(savedHeight);
      if (!isNaN(val) && val >= 24 && val <= MAX_HOUR_HEIGHT) {
        // 기존에 너무 작게(예: 34px) 저장되어 하단에 빈 여백이 남는 경우 현재 창 하단에 맞춘 높이(fitH)로 자동 보정
        if (val <= fitH + 0.5) {
          isFitAllModeRef.current = true;
          setHourHeight(fitH);
          hourHeightRef.current = fitH;
          localStorage.setItem("preferred_hour_height", String(fitH));
        } else {
          setHourHeight(val);
          hourHeightRef.current = val;
        }
      }
    }
    setIsSettingsLoaded(true);
  }, []);

  // 창 크기 조절 또는 새벽 접기/펼치기 변경 시 '전체보기' 최소 높이를 재계산하여 23시 하단이 항상 창 하단 근처까지 오도록 유지
  useEffect(() => {
    if (!isSettingsLoaded) return;
    const syncFitHeight = () => {
      const fitH = computeFitHourHeight(collapseDawn);
      setMinFitHeight(fitH);
      if (isFitAllModeRef.current || hourHeightRef.current < fitH) {
        hourHeightRef.current = fitH;
        setHourHeight(fitH);
        if (typeof window !== "undefined") {
          localStorage.setItem("preferred_hour_height", String(fitH));
        }
      }
    };
    const frameId = requestAnimationFrame(syncFitHeight);
    window.addEventListener("resize", syncFitHeight);
    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener("resize", syncFitHeight);
    };
  }, [isSettingsLoaded, collapseDawn]);

  // 🤏 스마트폰 두 손가락 핀치 줌(Pinch-to-Zoom)으로 일정표 세로 확대/축소 지원
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const cancelEventDragAndSelection = () => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      dragStateRef.current = null;
      swipeStateRef.current = null;
      suppressClickRef.current = true;
      setDragPreview(null);
      setSelectedSlot(null);
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        // 두 손가락 터치 시작 시 한 손가락에 닿아 있던 일정의 선택/드래그 이동을 즉시 전면 취소
        cancelEventDragAndSelection();
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
        if (dist > 10) {
          const isWinScroll = window.innerWidth < 640;
          pinchStateRef.current = {
            initialDistance: dist,
            initialHourHeight: hourHeightRef.current,
            centerClientY: (t1.clientY + t2.clientY) / 2,
            initialScrollTop: isWinScroll ? window.scrollY : container.scrollTop,
          };
        }
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        cancelEventDragAndSelection();
      }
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
          const isWinScroll = window.innerWidth < 640;
          const rect = container.getBoundingClientRect();
          const offsetYInViewport = isWinScroll
            ? pinchStateRef.current.centerClientY
            : pinchStateRef.current.centerClientY - rect.top;
          const actualRatio = nextHeight / pinchStateRef.current.initialHourHeight;
          const newScrollTop = Math.max(
            0,
            (pinchStateRef.current.initialScrollTop + offsetYInViewport) * actualRatio -
              offsetYInViewport
          );

          hourHeightRef.current = nextHeight;
          setHourHeight(nextHeight);
          if (isWinScroll) {
            window.scrollTo({ top: newScrollTop });
          } else {
            container.scrollTop = newScrollTop;
          }
          localStorage.setItem("preferred_hour_height", String(nextHeight));
          localStorage.setItem("calendar_scroll_top", String(newScrollTop));
        }
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (pinchStateRef.current) {
        suppressClickRef.current = true;
        // 두 손가락 모두 화면에서 완전히 뗄 때까지 핀치 상태를 유지하여 남은 한 손가락으로 일정이 이동/선택되지 않도록 보호
        if (e.touches.length === 0) {
          pinchStateRef.current = null;
          setTimeout(() => {
            suppressClickRef.current = false;
          }, 350);
        }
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
    if (typeof window !== "undefined") {
      localStorage.setItem("calendar_mobile_wide_mode", String(nextVal));
    }
    if (!nextVal && scrollContainerRef.current) {
      scrollContainerRef.current.scrollLeft = 0;
    }
  };

  // 변경 시 로컬 스토리지 저장 (창 하단 맞춤 최소 높이 minFitHeight 이하로 과도하게 작아지지 않도록 클램핑)
  const handleUpdateHourHeight = (newHeight: number, isFitAll: boolean = false) => {
    const currentMin = computeFitHourHeight(collapseDawn);
    setMinFitHeight(currentMin);
    isFitAllModeRef.current = isFitAll || newHeight <= currentMin + 0.5;
    const clamped = Math.min(MAX_HOUR_HEIGHT, Math.max(currentMin, newHeight));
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
    handleUpdateHourHeight(RESET_HOUR_HEIGHT, false);
    const resetTop = getMorningScrollTop(RESET_HOUR_HEIGHT);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = resetTop;
    }
    if (typeof window !== "undefined") {
      localStorage.setItem("calendar_scroll_top", String(resetTop));
    }
  };

  // 3번 위치: 전체보기 버튼 (현재 창 높이에 맞춰 23시 하단이 창 가장 하단 근처까지 꽉 차도록 동적 계산)
  const handleFitAllView = () => {
    const fitHeight = computeFitHourHeight(collapseDawn);
    handleUpdateHourHeight(fitHeight, true);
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

  // 주간 이동 시 선택된 슬롯 초기화
  useEffect(() => {
    setSelectedSlot(null);
  }, [weekStart]);

  // '+ 일정 생성' 슬롯이 표시된 상태에서 키보드 방향키 조절(10분 단위), Enter 생성, Esc 취소, 외곽 클릭/스크롤 해제
  useEffect(() => {
    if (!selectedSlot) return;

    let startTouchPos: { x: number; y: number } | null = null;

    const handleKeyDown = (e: KeyboardEvent) => {
      // 텍스트 입력창 등에 포커스가 있을 때는 단축키 무시
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      // Esc 키: 슬롯 선택 취소
      if (e.key === "Escape") {
        setSelectedSlot(null);
        return;
      }

      // Enter 키: 현재 설정된 시간으로 세부항목 입력 팝업창 오픈
      if (e.key === "Enter") {
        e.preventDefault();
        const { startIso, endIso } = selectedSlot;
        setSelectedSlot(null);
        onCreateLectureAtSlot?.(startIso, endIso);
        return;
      }

      // 키보드 위/아래 방향키: 10분 단위로 시간 설정 조절
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const targetDay = weekDays[selectedSlot.dayIndex];
        if (!targetDay) return;

        let startMins = Math.round(selectedSlot.startHourDecimal * 60);
        let endMins = Math.round(selectedSlot.endHourDecimal * 60);

        if (e.shiftKey) {
          // Shift + 방향키: 시작 시간 10분 단위 조절
          if (e.key === "ArrowUp") {
            // 시작 시간을 10분 앞당겨 시간 늘리기
            startMins = Math.max(collapseDawn ? 6 * 60 : 0, startMins - 10);
          } else {
            // 시작 시간을 10분 늦춰 시간 줄이기 (최소 10분 간격 유지)
            startMins = Math.min(endMins - 10, startMins + 10);
          }
        } else {
          // 기본 방향키:
          // 아래 방향키(ArrowDown): 10분 단위로 종료 시간 늘리기 (+10분)
          // 위 방향키(ArrowUp): 10분 단위로 종료 시간 줄이기 (-10분, 최소 10분 간격 유지)
          if (e.key === "ArrowDown") {
            endMins = Math.min(24 * 60, endMins + 10);
          } else {
            endMins = Math.max(startMins + 10, endMins - 10);
          }
        }

        const newStartDecimal = startMins / 60;
        const newEndDecimal = endMins / 60;

        const startH = Math.floor(startMins / 60);
        const startM = startMins % 60;
        const endH = Math.floor(endMins / 60);
        const endM = endMins % 60;

        const slotStart = new Date(
          targetDay.getFullYear(),
          targetDay.getMonth(),
          targetDay.getDate(),
          startH,
          startM,
          0,
          0
        );
        const slotEnd = new Date(
          targetDay.getFullYear(),
          targetDay.getMonth(),
          targetDay.getDate(),
          endH,
          endM,
          0,
          0
        );

        const startStr = `${String(startH).padStart(2, "0")}:${String(startM).padStart(2, "0")}`;
        const endStr = `${String(endH).padStart(2, "0")}:${String(endM).padStart(2, "0")}`;

        setSelectedSlot({
          dayIndex: selectedSlot.dayIndex,
          startHourDecimal: newStartDecimal,
          endHourDecimal: newEndDecimal,
          startIso: slotStart.toISOString(),
          endIso: slotEnd.toISOString(),
          timeLabel: `${startStr}~${endStr}`,
        });
      }
    };

    const handlePointerDown = (e: PointerEvent | MouseEvent | TouchEvent) => {
      // 드래그 조절 중에는 외곽 클릭 해제 방지
      if (slotResizeStateRef.current) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      // '+ 일정 생성' 박스 또는 시간표 슬롯 셀 클릭 시에는 각 요소의 onClick 동작을 유지
      if (
        target.closest("[data-selected-slot-box]") ||
        target.closest("[data-time-slot]")
      ) {
        return;
      }
      setSelectedSlot(null);
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (slotResizeStateRef.current) return;
      if (e.touches.length > 0) {
        startTouchPos = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (slotResizeStateRef.current) return;
      if (startTouchPos && e.touches.length > 0) {
        const dx = e.touches[0].clientX - startTouchPos.x;
        const dy = e.touches[0].clientY - startTouchPos.y;
        if (Math.hypot(dx, dy) > 6) {
          setSelectedSlot(null);
        }
      } else {
        setSelectedSlot(null);
      }
    };

    const handleScrollAny = () => {
      if (slotResizeStateRef.current?.activated) return;
      setSelectedSlot(null);
    };

    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("touchstart", handleTouchStart, { passive: true, capture: true });
    window.addEventListener("touchmove", handleTouchMove, { passive: true, capture: true });
    window.addEventListener("scroll", handleScrollAny, { passive: true, capture: true });

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("touchstart", handleTouchStart, true);
      window.removeEventListener("touchmove", handleTouchMove, true);
      window.removeEventListener("scroll", handleScrollAny, true);
    };
  }, [selectedSlot, weekDays, collapseDawn, onCreateLectureAtSlot]);

  // 📱 스마트폰 한 손가락 좌우 스와이프로 이전 주 / 다음 주 넘기기 지원
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const onTouchStartSwipe = (e: TouchEvent) => {
      if (
        e.touches.length !== 1 ||
        pinchStateRef.current ||
        dragStateRef.current?.activated ||
        slotResizeStateRef.current
      ) {
        swipeStateRef.current = null;
        return;
      }
      const t = e.touches[0];
      const targetEl = e.target as HTMLElement | null;
      const isHeader = Boolean(targetEl?.closest("[data-weekly-header='true']"));
      const hScroller = mobileWideMode && bodyScrollRef.current ? bodyScrollRef.current : container;
      swipeStateRef.current = {
        startX: t.clientX,
        startY: t.clientY,
        lastX: t.clientX,
        lastY: t.clientY,
        startTime: Date.now(),
        startScrollLeft: hScroller.scrollLeft,
        maxScrollLeft: Math.max(0, hScroller.scrollWidth - hScroller.clientWidth),
        isHeader,
      };
    };

    const onTouchMoveSwipe = (e: TouchEvent) => {
      if (
        e.touches.length !== 1 ||
        pinchStateRef.current ||
        dragStateRef.current?.activated ||
        slotResizeStateRef.current
      ) {
        swipeStateRef.current = null;
        return;
      }
      const st = swipeStateRef.current;
      if (st) {
        const t = e.touches[0];
        st.lastX = t.clientX;
        st.lastY = t.clientY;
        const dx = t.clientX - st.startX;
        const dy = t.clientY - st.startY;
        // 상하/좌우로 일정표를 이동(드래그/스크롤)하면 '+ 일정 생성' 슬롯 표시를 즉시 숨기고 터치 종료 시 슬롯 클릭 오작동 방지
        if (Math.hypot(dx, dy) > 8) {
          if (!slotResizeStateRef.current) {
            suppressClickRef.current = true;
            setSelectedSlot(null);
          }
        }
        // 가로 스와이프 방향이 우세할 때 브라우저 기본 세로 스크롤 가로채기(touchcancel)를 방지
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.15) {
          const hScroller = mobileWideMode && bodyScrollRef.current ? bodyScrollRef.current : container;
          const atLeftEdge = st.startScrollLeft <= 14 || hScroller.scrollLeft <= 14;
          const atRightEdge =
            st.startScrollLeft >= st.maxScrollLeft - 14 ||
            hScroller.scrollLeft >= st.maxScrollLeft - 14;
          if (!mobileWideMode || st.isHeader || (dx < 0 && atRightEdge) || (dx > 0 && atLeftEdge)) {
            if (e.cancelable) {
              e.preventDefault();
            }
          }
        }
      }
    };

    const finishSwipe = (e: TouchEvent) => {
      if (suppressClickRef.current) {
        setTimeout(() => {
          suppressClickRef.current = false;
        }, 150);
      }
      const st = swipeStateRef.current;
      swipeStateRef.current = null;
      if (!st || pinchStateRef.current || dragStateRef.current?.activated) return;

      const endTouch = e.changedTouches && e.changedTouches.length > 0 ? e.changedTouches[0] : null;
      const endX = endTouch ? endTouch.clientX : st.lastX;
      const endY = endTouch ? endTouch.clientY : st.lastY;

      const dx = endX - st.startX;
      const dy = endY - st.startY;
      const dt = Date.now() - st.startTime;

      // 가로 스와이프 제스처 판별 (35px 이상 이동 & 가로 이동량이 세로 이동량의 1.15배 이상)
      if (dt < 1000 && Math.abs(dx) > 35 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        const hScroller = mobileWideMode && bodyScrollRef.current ? bodyScrollRef.current : container;
        const currentScrollLeft = hScroller.scrollLeft;
        const maxLeft = Math.max(0, hScroller.scrollWidth - hScroller.clientWidth);
        const atLeftEdge = st.startScrollLeft <= 14 || currentScrollLeft <= 14;
        const atRightEdge = st.startScrollLeft >= maxLeft - 14 || currentScrollLeft >= maxLeft - 14;

        if (!mobileWideMode || st.isHeader || (dx < 0 && atRightEdge) || (dx > 0 && atLeftEdge)) {
          if (dx < 0) {
            onNextWeek?.();
          } else {
            onPrevWeek?.();
          }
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
  }, [mobileWideMode, onPrevWeek, onNextWeek]);

  // 🖱️/📱 마우스 및 터치 좌표 기반 드래그 이동 & 상/하단 시간 길이(duration) 조절 계산 헬퍼
  const computeDropTarget = (
    clientX: number,
    clientY: number,
    item: LectureItem,
    durationMs: number,
    grabOffsetY: number,
    mode: "move" | "resize-top" | "resize-bottom" = "move",
    fixedDayIndex: number = 0,
    origStartMs: number = 0,
    origEndMs: number = 0
  ) => {
    const gridEl = timetableGridRef.current;
    if (!gridEl) return null;
    const dayColEls = gridEl.querySelectorAll<HTMLElement>("[data-day-col]");
    if (dayColEls.length === 0) return null;

    const headerOffset = collapseDawn ? 28 : 0;
    const offsetHours = collapseDawn ? 6 : 0;
    const currentH = hourHeightRef.current;

    // 상단/하단 리사이즈(일정 길이 조정) 모드인 경우
    if (mode === "resize-top" || mode === "resize-bottom") {
      const safeDayIdx = Math.max(0, Math.min(weekDays.length - 1, fixedDayIndex));
      const targetColEl = dayColEls[safeDayIdx] || dayColEls[0];
      const colTop = targetColEl.getBoundingClientRect().top;
      const targetDay = weekDays[safeDayIdx];

      const relY = clientY - colTop - headerOffset;
      const rawHours = offsetHours + relY / currentH;
      // 10분 단위로 정밀 스냅 (예: 09:00, 09:10, 09:20, 09:30, 09:40, 09:50)
      const totalRawMins = Math.round((rawHours * 60) / 10) * 10;
      const minAllowedMins = offsetHours * 60;
      const maxAllowedMins = 24 * 60;
      const clampedMins = Math.max(minAllowedMins, Math.min(maxAllowedMins, totalRawMins));

      const snapHour = Math.floor(clampedMins / 60);
      const snapMin = clampedMins % 60;

      const pointerDate = new Date(
        targetDay.getFullYear(),
        targetDay.getMonth(),
        targetDay.getDate(),
        snapHour,
        snapMin,
        0,
        0
      );

      let newStart: Date;
      let newEnd: Date;
      const minDurationMs = 15 * 60 * 1000; // 최소 15분 보장

      if (mode === "resize-top") {
        newEnd = new Date(origEndMs);
        const maxStartMs = origEndMs - minDurationMs;
        newStart = new Date(Math.min(pointerDate.getTime(), maxStartMs));
      } else {
        newStart = new Date(origStartMs);
        const minEndMs = origStartMs + minDurationMs;
        newEnd = new Date(Math.max(pointerDate.getTime(), minEndMs));
      }

      const startHoursDecimal = newStart.getHours() + newStart.getMinutes() / 60;
      const effectiveStartHours = collapseDawn
        ? Math.max(0, startHoursDecimal - 6)
        : startHoursDecimal;
      const top = headerOffset + effectiveStartHours * currentH;
      const newDurationHours = Math.max(
        0.25,
        (newEnd.getTime() - newStart.getTime()) / (1000 * 60 * 60)
      );
      const height = Math.max(newDurationHours * currentH, 24);
      const timeLabel = `${format(newStart, "HH:mm")}~${format(newEnd, "HH:mm")}`;

      return {
        item,
        mode,
        dayIndex: safeDayIdx,
        startIso: newStart.toISOString(),
        endIso: newEnd.toISOString(),
        top,
        height,
        timeLabel,
      };
    }

    let matchedDayIndex = -1;
    let targetColRect: DOMRect | null = null;
    dayColEls.forEach((colEl) => {
      const r = colEl.getBoundingClientRect();
      const idx = Number(colEl.dataset.dayCol);
      if (clientX >= r.left && clientX <= r.right) {
        matchedDayIndex = idx;
        targetColRect = r;
      }
    });

    if (matchedDayIndex === -1) {
      const firstRect = dayColEls[0].getBoundingClientRect();
      const lastRect = dayColEls[dayColEls.length - 1].getBoundingClientRect();
      if (clientX < firstRect.left) {
        matchedDayIndex = 0;
        targetColRect = firstRect;
      } else if (clientX > lastRect.right) {
        matchedDayIndex = dayColEls.length - 1;
        targetColRect = lastRect;
      }
    }
    if (matchedDayIndex < 0 || matchedDayIndex >= weekDays.length || !targetColRect) return null;

    const colTop = (targetColRect as DOMRect).top;

    const relY = clientY - colTop - headerOffset - grabOffsetY;
    const rawHours = offsetHours + relY / currentH;
    // 15분(0.25시간) 단위로 스냅
    const snappedHours = Math.max(offsetHours, Math.min(23.75, Math.round(rawHours * 4) / 4));
    const startHour = Math.floor(snappedHours);
    const startMin = Math.round((snappedHours - startHour) * 60);

    const targetDay = weekDays[matchedDayIndex];
    const newStart = new Date(
      targetDay.getFullYear(),
      targetDay.getMonth(),
      targetDay.getDate(),
      startHour,
      startMin,
      0,
      0
    );
    const newEnd = new Date(newStart.getTime() + durationMs);

    const effectiveStartHours = collapseDawn ? Math.max(0, snappedHours - 6) : snappedHours;
    const top = headerOffset + effectiveStartHours * currentH;
    const durationHours = Math.max(0.4, durationMs / (1000 * 60 * 60));
    const height = Math.max(durationHours * currentH, 32);
    const timeLabel = `${format(newStart, "HH:mm")}~${format(newEnd, "HH:mm")}`;

    return {
      item,
      mode: "move" as const,
      dayIndex: matchedDayIndex,
      startIso: newStart.toISOString(),
      endIso: newEnd.toISOString(),
      top,
      height,
      timeLabel,
    };
  };

  // 마우스/터치 드래그 이동 및 상/하단 시간 길이 조정 글로벌 이벤트 처리
  useEffect(() => {
    const handleWindowMouseMove = (e: MouseEvent) => {
      // 1. '+ 일정 생성' 박스 리사이즈(시간 늘리기/줄이기) 처리
      const srs = slotResizeStateRef.current;
      if (srs) {
        const distY = e.clientY - srs.startClientY;
        if (!srs.activated && Math.abs(distY) >= 3) {
          srs.activated = true;
          document.body.style.cursor = "ns-resize";
        }
        if (srs.activated) {
          const gridEl = timetableGridRef.current;
          if (gridEl) {
            const dayColEls = gridEl.querySelectorAll<HTMLElement>("[data-day-col]");
            const targetColEl = dayColEls[srs.dayIndex];
            if (targetColEl) {
              const colRect = targetColEl.getBoundingClientRect();
              const headerOffset = collapseDawn ? 28 : 0;
              const currentH = hourHeightRef.current;
              const relY = e.clientY - colRect.top - headerOffset;
              const rawHours = (collapseDawn ? 6 : 0) + relY / currentH;
              // 10분 단위 정밀 스냅 (10분 = 1/6시간)
              const totalRawMins = Math.round((rawHours * 60) / 10) * 10;
              const minAllowedMins = collapseDawn ? 6 * 60 : 0;
              const maxAllowedMins = 24 * 60;
              const clampedMins = Math.max(minAllowedMins, Math.min(maxAllowedMins, totalRawMins));
              const snappedDecimal = clampedMins / 60;

              let newStartDecimal = srs.currentStartDecimal;
              let newEndDecimal = srs.currentEndDecimal;
              const minDurationDecimal = 10 / 60; // 최소 10분 보장

              if (srs.mode === "top") {
                // 상단 리사이즈: 시작 시간 조절 (최소 10분 보장, 종료 시간 - 10분 이하)
                const minStart = collapseDawn ? 6 : 0;
                newStartDecimal = Math.max(minStart, Math.min(srs.initialEndDecimal - minDurationDecimal, snappedDecimal));
                newEndDecimal = srs.initialEndDecimal;
              } else {
                // 하단(또는 박스 본체) 리사이즈: 종료 시간 조절 (최소 10분 보장, 시작 시간 + 10분 이상)
                newStartDecimal = srs.initialStartDecimal;
                newEndDecimal = Math.max(srs.initialStartDecimal + minDurationDecimal, Math.min(24, snappedDecimal));
              }

              if (
                newStartDecimal !== srs.currentStartDecimal ||
                newEndDecimal !== srs.currentEndDecimal
              ) {
                srs.currentStartDecimal = newStartDecimal;
                srs.currentEndDecimal = newEndDecimal;

                const targetDay = weekDays[srs.dayIndex];
                if (targetDay) {
                  const startTotalMins = Math.round(newStartDecimal * 60);
                  const endTotalMins = Math.round(newEndDecimal * 60);
                  const startH = Math.floor(startTotalMins / 60);
                  const startM = startTotalMins % 60;
                  const endH = Math.floor(endTotalMins / 60);
                  const endM = endTotalMins % 60;

                  const slotStart = new Date(
                    targetDay.getFullYear(),
                    targetDay.getMonth(),
                    targetDay.getDate(),
                    startH,
                    startM,
                    0,
                    0
                  );
                  const slotEnd = new Date(
                    targetDay.getFullYear(),
                    targetDay.getMonth(),
                    targetDay.getDate(),
                    endH,
                    endM,
                    0,
                    0
                  );

                  const startStr = `${String(startH).padStart(2, "0")}:${String(startM).padStart(2, "0")}`;
                  const endStr = `${String(endH).padStart(2, "0")}:${String(endM).padStart(2, "0")}`;

                  setSelectedSlot({
                    dayIndex: srs.dayIndex,
                    startHourDecimal: newStartDecimal,
                    endHourDecimal: newEndDecimal,
                    startIso: slotStart.toISOString(),
                    endIso: slotEnd.toISOString(),
                    timeLabel: `${startStr}~${endStr}`,
                  });
                }
              }
            }
          }
          return;
        }
      }

      // 2. 기존 일정 이동/리사이즈 드래그 처리
      const ds = dragStateRef.current;
      if (!ds) return;
      const dist = Math.hypot(e.clientX - ds.startClientX, e.clientY - ds.startClientY);
      const threshold = ds.mode === "move" ? 6 : 3;
      if (!ds.activated && dist > threshold) {
        ds.activated = true;
        setSelectedSlot(null);
        if (ds.mode !== "move") {
          document.body.style.cursor = "ns-resize";
        }
      }
      if (ds.activated) {
        const preview = computeDropTarget(
          e.clientX,
          e.clientY,
          ds.item,
          ds.durationMs,
          ds.grabOffsetY,
          ds.mode,
          ds.dayIndex,
          ds.origStartMs,
          ds.origEndMs
        );
        if (preview) {
          setDragPreview(preview);
        }
      }
    };

    const handleWindowMouseUp = () => {
      // 1. '+ 일정 생성' 박스 리사이즈 완료(마우스 클릭 off) 처리 -> 조절된 시간으로 모달 팝업 오픈
      const srs = slotResizeStateRef.current;
      if (srs) {
        slotResizeStateRef.current = null;
        document.body.style.cursor = "";

        if (srs.activated) {
          suppressClickRef.current = true;
          setTimeout(() => {
            suppressClickRef.current = false;
          }, 150);

          const targetDay = weekDays[srs.dayIndex];
          if (targetDay) {
            const startTotalMins = Math.round(srs.currentStartDecimal * 60);
            const endTotalMins = Math.round(srs.currentEndDecimal * 60);
            const startH = Math.floor(startTotalMins / 60);
            const startM = startTotalMins % 60;
            const endH = Math.floor(endTotalMins / 60);
            const endM = endTotalMins % 60;

            const slotStart = new Date(
              targetDay.getFullYear(),
              targetDay.getMonth(),
              targetDay.getDate(),
              startH,
              startM,
              0,
              0
            );
            const slotEnd = new Date(
              targetDay.getFullYear(),
              targetDay.getMonth(),
              targetDay.getDate(),
              endH,
              endM,
              0,
              0
            );

            setSelectedSlot(null);
            onCreateLectureAtSlot?.(slotStart.toISOString(), slotEnd.toISOString());
          }
          return;
        }
      }

      // 2. 기존 일정 이동/리사이즈 완료 처리
      const ds = dragStateRef.current;
      if (!ds) return;
      dragStateRef.current = null;
      document.body.style.cursor = "";
      if (ds.activated) {
        suppressClickRef.current = true;
        setTimeout(() => {
          suppressClickRef.current = false;
        }, 150);
        setDragPreview((currentPreview) => {
          if (currentPreview && onMoveLecture) {
            const origStart = ds.origStartMs || parseSafeDate(ds.item.startDateTime)?.getTime() || 0;
            const origEnd = ds.origEndMs || parseSafeDate(ds.item.endDateTime)?.getTime() || 0;
            const nextStart = parseSafeDate(currentPreview.startIso)?.getTime() || 0;
            const nextEnd = parseSafeDate(currentPreview.endIso)?.getTime() || 0;
            if (
              Math.abs(origStart - nextStart) >= 60 * 1000 ||
              Math.abs(origEnd - nextEnd) >= 60 * 1000
            ) {
              onMoveLecture(ds.item, currentPreview.startIso, currentPreview.endIso);
              const actionText = ds.mode === "move" ? "이동됨" : "시간 조정됨";
              showActionNotice(
                `'${(ds.item.summary || "일정").replace(/\n+/g, " ")}' ${actionText} (${currentPreview.timeLabel})`
              );
            }
          }
          return null;
        });
      }
    };

    const handleWindowTouchMove = (e: TouchEvent) => {
      // 1. '+ 일정 생성' 박스 터치 리사이즈 처리
      const srs = slotResizeStateRef.current;
      if (srs && e.touches.length === 1) {
        const t = e.touches[0];
        const distY = t.clientY - srs.startClientY;
        if (!srs.activated && Math.abs(distY) >= 4) {
          srs.activated = true;
        }
        if (srs.activated) {
          if (e.cancelable) e.preventDefault();
          const gridEl = timetableGridRef.current;
          if (gridEl) {
            const dayColEls = gridEl.querySelectorAll<HTMLElement>("[data-day-col]");
            const targetColEl = dayColEls[srs.dayIndex];
            if (targetColEl) {
              const colRect = targetColEl.getBoundingClientRect();
              const headerOffset = collapseDawn ? 28 : 0;
              const currentH = hourHeightRef.current;
              const relY = t.clientY - colRect.top - headerOffset;
              const rawHours = (collapseDawn ? 6 : 0) + relY / currentH;
              // 10분 단위 정밀 스냅 (10분 = 1/6시간)
              const totalRawMins = Math.round((rawHours * 60) / 10) * 10;
              const minAllowedMins = collapseDawn ? 6 * 60 : 0;
              const maxAllowedMins = 24 * 60;
              const clampedMins = Math.max(minAllowedMins, Math.min(maxAllowedMins, totalRawMins));
              const snappedDecimal = clampedMins / 60;

              let newStartDecimal = srs.currentStartDecimal;
              let newEndDecimal = srs.currentEndDecimal;
              const minDurationDecimal = 10 / 60; // 최소 10분 보장

              if (srs.mode === "top") {
                const minStart = collapseDawn ? 6 : 0;
                newStartDecimal = Math.max(minStart, Math.min(srs.initialEndDecimal - minDurationDecimal, snappedDecimal));
                newEndDecimal = srs.initialEndDecimal;
              } else {
                newStartDecimal = srs.initialStartDecimal;
                newEndDecimal = Math.max(srs.initialStartDecimal + minDurationDecimal, Math.min(24, snappedDecimal));
              }

              if (
                newStartDecimal !== srs.currentStartDecimal ||
                newEndDecimal !== srs.currentEndDecimal
              ) {
                srs.currentStartDecimal = newStartDecimal;
                srs.currentEndDecimal = newEndDecimal;

                const targetDay = weekDays[srs.dayIndex];
                if (targetDay) {
                  const startTotalMins = Math.round(newStartDecimal * 60);
                  const endTotalMins = Math.round(newEndDecimal * 60);
                  const startH = Math.floor(startTotalMins / 60);
                  const startM = startTotalMins % 60;
                  const endH = Math.floor(endTotalMins / 60);
                  const endM = endTotalMins % 60;

                  const slotStart = new Date(
                    targetDay.getFullYear(),
                    targetDay.getMonth(),
                    targetDay.getDate(),
                    startH,
                    startM,
                    0,
                    0
                  );
                  const slotEnd = new Date(
                    targetDay.getFullYear(),
                    targetDay.getMonth(),
                    targetDay.getDate(),
                    endH,
                    endM,
                    0,
                    0
                  );

                  const startStr = `${String(startH).padStart(2, "0")}:${String(startM).padStart(2, "0")}`;
                  const endStr = `${String(endH).padStart(2, "0")}:${String(endM).padStart(2, "0")}`;

                  setSelectedSlot({
                    dayIndex: srs.dayIndex,
                    startHourDecimal: newStartDecimal,
                    endHourDecimal: newEndDecimal,
                    startIso: slotStart.toISOString(),
                    endIso: slotEnd.toISOString(),
                    timeLabel: `${startStr}~${endStr}`,
                  });
                }
              }
            }
          }
          return;
        }
      }

      if (e.touches.length >= 2 || pinchStateRef.current) {
        if (longPressTimerRef.current) {
          clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
        dragStateRef.current = null;
        setDragPreview(null);
        return;
      }
      const ds = dragStateRef.current;
      if (!ds || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dist = Math.hypot(t.clientX - ds.startClientX, t.clientY - ds.startClientY);
      if (!ds.activated) {
        // 롱프레스 활성화 전 손가락이 움직이면 일반 스크롤로 간주하여 드래그 타이머 취소
        if (dist > 10) {
          if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
          dragStateRef.current = null;
        }
        return;
      }
      // 드래그 활성화 상태에서는 화면 스크롤을 막고 일정을 이동/리사이즈
      e.preventDefault();
      const preview = computeDropTarget(
        t.clientX,
        t.clientY,
        ds.item,
        ds.durationMs,
        ds.grabOffsetY,
        ds.mode,
        ds.dayIndex,
        ds.origStartMs,
        ds.origEndMs
      );
      if (preview) {
        setDragPreview(preview);
      }
    };

    const handleWindowTouchEnd = () => {
      // 1. '+ 일정 생성' 박스 터치 리사이즈 완료 처리
      const srs = slotResizeStateRef.current;
      if (srs) {
        slotResizeStateRef.current = null;
        document.body.style.cursor = "";

        if (srs.activated) {
          suppressClickRef.current = true;
          setTimeout(() => {
            suppressClickRef.current = false;
          }, 200);

          const targetDay = weekDays[srs.dayIndex];
          if (targetDay) {
            const startTotalMins = Math.round(srs.currentStartDecimal * 60);
            const endTotalMins = Math.round(srs.currentEndDecimal * 60);
            const startH = Math.floor(startTotalMins / 60);
            const startM = startTotalMins % 60;
            const endH = Math.floor(endTotalMins / 60);
            const endM = endTotalMins % 60;

            const slotStart = new Date(
              targetDay.getFullYear(),
              targetDay.getMonth(),
              targetDay.getDate(),
              startH,
              startM,
              0,
              0
            );
            const slotEnd = new Date(
              targetDay.getFullYear(),
              targetDay.getMonth(),
              targetDay.getDate(),
              endH,
              endM,
              0,
              0
            );

            setSelectedSlot(null);
            onCreateLectureAtSlot?.(slotStart.toISOString(), slotEnd.toISOString());
          }
          return;
        }
      }

      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      const ds = dragStateRef.current;
      if (!ds) return;
      dragStateRef.current = null;
      document.body.style.cursor = "";
      if (ds.activated) {
        suppressClickRef.current = true;
        setTimeout(() => {
          suppressClickRef.current = false;
        }, 250);
        setDragPreview((currentPreview) => {
          if (currentPreview && onMoveLecture) {
            const origStart = ds.origStartMs || parseSafeDate(ds.item.startDateTime)?.getTime() || 0;
            const origEnd = ds.origEndMs || parseSafeDate(ds.item.endDateTime)?.getTime() || 0;
            const nextStart = parseSafeDate(currentPreview.startIso)?.getTime() || 0;
            const nextEnd = parseSafeDate(currentPreview.endIso)?.getTime() || 0;
            if (
              Math.abs(origStart - nextStart) >= 60 * 1000 ||
              Math.abs(origEnd - nextEnd) >= 60 * 1000
            ) {
              onMoveLecture(ds.item, currentPreview.startIso, currentPreview.endIso);
              const actionText = ds.mode === "move" ? "이동됨" : "시간 조정됨";
              showActionNotice(
                `'${(ds.item.summary || "일정").replace(/\n+/g, " ")}' ${actionText} (${currentPreview.timeLabel})`
              );
            }
          }
          return null;
        });
      }
    };

    window.addEventListener("mousemove", handleWindowMouseMove);
    window.addEventListener("mouseup", handleWindowMouseUp);
    window.addEventListener("touchmove", handleWindowTouchMove, { passive: false });
    window.addEventListener("touchend", handleWindowTouchEnd);
    window.addEventListener("touchcancel", handleWindowTouchEnd);

    return () => {
      window.removeEventListener("mousemove", handleWindowMouseMove);
      window.removeEventListener("mouseup", handleWindowMouseUp);
      window.removeEventListener("touchmove", handleWindowTouchMove);
      window.removeEventListener("touchend", handleWindowTouchEnd);
      window.removeEventListener("touchcancel", handleWindowTouchEnd);
    };
  }, [weekDays, collapseDawn, onMoveLecture, onCreateLectureAtSlot]);

  // '+ 일정 생성' 박스 마우스/터치 리사이즈 조작 시작
  const handleSlotBoxMouseDown = (
    e: React.MouseEvent<HTMLDivElement>,
    mode: "top" | "bottom" | "body"
  ) => {
    if (e.button !== 0 || !selectedSlot) return;
    e.stopPropagation();
    slotResizeStateRef.current = {
      dayIndex: selectedSlot.dayIndex,
      mode,
      startClientY: e.clientY,
      initialStartDecimal: selectedSlot.startHourDecimal,
      initialEndDecimal: selectedSlot.endHourDecimal,
      currentStartDecimal: selectedSlot.startHourDecimal,
      currentEndDecimal: selectedSlot.endHourDecimal,
      activated: false,
    };
  };

  const handleSlotBoxTouchStart = (
    e: React.TouchEvent<HTMLDivElement>,
    mode: "top" | "bottom" | "body"
  ) => {
    if (e.touches.length !== 1 || !selectedSlot) return;
    e.stopPropagation();
    const t = e.touches[0];
    slotResizeStateRef.current = {
      dayIndex: selectedSlot.dayIndex,
      mode,
      startClientY: t.clientY,
      initialStartDecimal: selectedSlot.startHourDecimal,
      initialEndDecimal: selectedSlot.endHourDecimal,
      currentStartDecimal: selectedSlot.startHourDecimal,
      currentEndDecimal: selectedSlot.endHourDecimal,
      activated: false,
    };
  };

  // 30분 단위 슬롯 클릭 핸들러 (00분: minute=0, 30분: minute=30)
  const handleSlotClick = (
    dayIndex: number,
    day: Date,
    hour: number,
    minute: number
  ) => {
    if (
      suppressClickRef.current ||
      pinchStateRef.current ||
      slotResizeStateRef.current?.activated ||
      dragStateRef.current?.activated
    )
      return;

    const startDecimal = hour + (minute === 30 ? 0.5 : 0);
    // 기본 선택 길이는 1시간 (종료시간 = 시작시간 + 1시간, 최대 24시)
    const endDecimal = Math.min(24, startDecimal + 1.0);

    const startH = Math.floor(startDecimal);
    const startM = Math.round((startDecimal - startH) * 60);
    const endH = Math.floor(endDecimal);
    const endM = Math.round((endDecimal - endH) * 60);

    const slotStart = new Date(
      day.getFullYear(),
      day.getMonth(),
      day.getDate(),
      startH,
      startM,
      0,
      0
    );
    const slotEnd = new Date(
      day.getFullYear(),
      day.getMonth(),
      day.getDate(),
      endH,
      endM,
      0,
      0
    );

    const startStr = `${String(startH).padStart(2, "0")}:${String(startM).padStart(2, "0")}`;
    const endStr = `${String(endH).padStart(2, "0")}:${String(endM).padStart(2, "0")}`;

    setSelectedSlot({
      dayIndex,
      startHourDecimal: startDecimal,
      endHourDecimal: endDecimal,
      startIso: slotStart.toISOString(),
      endIso: slotEnd.toISOString(),
      timeLabel: `${startStr}~${endStr}`,
    });
  };

  const handleEventResizeMouseDown = (
    e: React.MouseEvent<HTMLDivElement>,
    item: LectureItem,
    dayIndex: number,
    mode: "resize-top" | "resize-bottom"
  ) => {
    if (e.button !== 0 || !onMoveLecture) return;
    e.stopPropagation();
    const sDate = parseSafeDate(item.startDateTime) || new Date();
    const eDate = parseSafeDate(item.endDateTime) || new Date(sDate.getTime() + 60 * 60 * 1000);
    const origStartMs = sDate.getTime();
    const origEndMs = Math.max(origStartMs + 15 * 60 * 1000, eDate.getTime());
    const durationMs = origEndMs - origStartMs;

    dragStateRef.current = {
      item,
      mode,
      dayIndex,
      origStartMs,
      origEndMs,
      durationMs,
      startClientX: e.clientX,
      startClientY: e.clientY,
      grabOffsetY: 0,
      activated: false,
    };
  };

  const handleEventMouseDown = (
    e: React.MouseEvent<HTMLDivElement>,
    item: LectureItem,
    isTravelBlock: boolean,
    dayIndex: number
  ) => {
    if (e.button !== 0 || isTravelBlock || !onMoveLecture) return;
    e.stopPropagation();
    const sDate = parseSafeDate(item.startDateTime) || new Date();
    const eDate = parseSafeDate(item.endDateTime) || new Date(sDate.getTime() + 60 * 60 * 1000);
    const origStartMs = sDate.getTime();
    const origEndMs = Math.max(origStartMs + 30 * 60 * 1000, eDate.getTime());
    const durationMs = origEndMs - origStartMs;
    const blockRect = e.currentTarget.getBoundingClientRect();
    const grabOffsetY = Math.max(0, Math.min(blockRect.height - 8, e.clientY - blockRect.top));

    dragStateRef.current = {
      item,
      mode: "move",
      dayIndex,
      origStartMs,
      origEndMs,
      durationMs,
      startClientX: e.clientX,
      startClientY: e.clientY,
      grabOffsetY,
      activated: false,
    };
  };

  const handleEventTouchStart = (
    e: React.TouchEvent<HTMLDivElement>,
    item: LectureItem,
    isTravelBlock: boolean,
    dayIndex: number
  ) => {
    lastTouchTimeRef.current = Date.now();
    if (e.touches.length !== 1 || pinchStateRef.current || isTravelBlock || !onMoveLecture) {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      dragStateRef.current = null;
      return;
    }
    const t = e.touches[0];
    const sDate = parseSafeDate(item.startDateTime) || new Date();
    const eDate = parseSafeDate(item.endDateTime) || new Date(sDate.getTime() + 60 * 60 * 1000);
    const origStartMs = sDate.getTime();
    const origEndMs = Math.max(origStartMs + 30 * 60 * 1000, eDate.getTime());
    const durationMs = origEndMs - origStartMs;
    const blockRect = e.currentTarget.getBoundingClientRect();
    const grabOffsetY = Math.max(0, Math.min(blockRect.height - 8, t.clientY - blockRect.top));

    dragStateRef.current = {
      item,
      mode: "move",
      dayIndex,
      origStartMs,
      origEndMs,
      durationMs,
      startClientX: t.clientX,
      startClientY: t.clientY,
      grabOffsetY,
      activated: false,
    };

    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
    }
    longPressTimerRef.current = setTimeout(() => {
      if (pinchStateRef.current) {
        dragStateRef.current = null;
        return;
      }
      if (dragStateRef.current && dragStateRef.current.item.id === item.id) {
        dragStateRef.current.activated = true;
        setSelectedSlot(null);
        if (typeof navigator !== "undefined" && navigator.vibrate) {
          navigator.vibrate(25);
        }
        const preview = computeDropTarget(
          dragStateRef.current.startClientX,
          dragStateRef.current.startClientY,
          item,
          durationMs,
          grabOffsetY,
          "move",
          dayIndex,
          origStartMs,
          origEndMs
        );
        if (preview) {
          setDragPreview(preview);
        }
      }
    }, 260);
  };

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

  // 모바일 크게보기(좌우이동) 모드일 때 오늘 요일이 화면 중앙에 오도록 자동 가로 스크롤
  useEffect(() => {
    if (!mobileWideMode || !currentTime) return;
    const todayIdx = weekDays.findIndex((d) => isSameDay(d, currentTime));
    if (todayIdx > 1) {
      const targetLeft = Math.max(0, (todayIdx - 1) * 95);
      bodyScrollRef.current?.scrollTo({ left: targetLeft, behavior: "smooth" });
      headerScrollRef.current?.scrollTo({ left: targetLeft, behavior: "smooth" });
    }
  }, [mobileWideMode, weekDays, currentTime]);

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

      const dateRange = getEventDateRange(it.startDateTime, it.endDateTime);

      if (dateRange && (dateRange.isAllDay || dateRange.isMultiDay)) {
        allDay.push(it);
      } else {
        timed.push(it);
      }
    });

    return { allDayEvents: allDay, timedEvents: timed };
  }, [lectures]);

  // 주간 캘린더 상단 '종일' 영역에 표시될 연속 바(Multi-day Event Bar) 배치 계산 (3일이면 3일만큼 가로로 길게 연결)
  const { positionedAllDayEvents, allDayTrackCount } = useMemo(() => {
    if (!weekDays || weekDays.length === 0 || allDayEvents.length === 0) {
      return { positionedAllDayEvents: [], allDayTrackCount: 1 };
    }

    const weekDayStrs = weekDays.map((d) => format(d, "yyyy-MM-dd"));
    const weekStartStr = weekDayStrs[0];
    const weekEndStr = weekDayStrs[weekDayStrs.length - 1];

    // 이번 주 범위와 겹치는 종일 일정 필터링 및 시작/종료 열 인덱스 계산
    const currentWeekEvents: {
      item: LectureItem;
      startIdx: number;
      endIdx: number;
      spanDays: number;
      isStartInWeek: boolean;
      isEndInWeek: boolean;
      startDateStr: string;
      endDateStr: string;
    }[] = [];

    allDayEvents.forEach((item) => {
      const range = getEventDateRange(item.startDateTime, item.endDateTime);
      if (!range) return;

      // 이번 주 범위를 완전히 벗어난 일정은 배제
      if (range.endDayStr < weekStartStr || range.startDayStr > weekEndStr) {
        return;
      }

      let startIdx = 0;
      let isStartInWeek = true;
      if (range.startDayStr < weekStartStr) {
        startIdx = 0;
        isStartInWeek = false;
      } else {
        const found = weekDayStrs.indexOf(range.startDayStr);
        startIdx = found >= 0 ? found : 0;
      }

      let endIdx = weekDayStrs.length - 1;
      let isEndInWeek = true;
      if (range.endDayStr > weekEndStr) {
        endIdx = weekDayStrs.length - 1;
        isEndInWeek = false;
      } else {
        const found = weekDayStrs.indexOf(range.endDayStr);
        endIdx = found >= 0 ? found : weekDayStrs.length - 1;
      }

      startIdx = Math.max(0, Math.min(weekDayStrs.length - 1, startIdx));
      endIdx = Math.max(startIdx, Math.min(weekDayStrs.length - 1, endIdx));
      const spanDays = endIdx - startIdx + 1;

      currentWeekEvents.push({
        item,
        startIdx,
        endIdx,
        spanDays,
        isStartInWeek,
        isEndInWeek,
        startDateStr: range.startDayStr,
        endDateStr: range.endDayStr,
      });
    });

    // 정렬: 1) 시작 요일 오름차순, 2) 긴 기간(spanDays 내림차순), 3) 제목 가나다순
    currentWeekEvents.sort((a, b) => {
      if (a.startIdx !== b.startIdx) return a.startIdx - b.startIdx;
      if (b.spanDays !== a.spanDays) return b.spanDays - a.spanDays;
      return (a.item.summary || "").localeCompare(b.item.summary || "");
    });

    // 다중 트랙(Row Track) 그리디 배치 (겹치지 않는 가장 낮은 트랙 번호 할당)
    const trackEndDays: number[] = [];
    const positioned = currentWeekEvents.map((ev) => {
      let assignedTrack = -1;
      for (let t = 0; t < trackEndDays.length; t++) {
        if (trackEndDays[t] < ev.startIdx) {
          assignedTrack = t;
          trackEndDays[t] = ev.endIdx;
          break;
        }
      }
      if (assignedTrack === -1) {
        assignedTrack = trackEndDays.length;
        trackEndDays.push(ev.endIdx);
      }

      return {
        ...ev,
        track: assignedTrack,
        colStart: ev.startIdx + 2, // 1열은 '종일' 헤더이므로 +2
        colEnd: ev.endIdx + 3,     // exclusive end column이므로 +2 + 1 = +3
      };
    });

    return {
      positionedAllDayEvents: positioned,
      allDayTrackCount: Math.max(1, trackEndDays.length),
    };
  }, [weekDays, allDayEvents]);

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

  // 그리드 템플릿 클래스: 시간축을 구글캘린더보다 좁게(모바일 22px, PC 40px) 축소하여 주간 7일 열 너비 극대화
  const gridColsClass =
    "grid grid-cols-[22px_repeat(7,minmax(0,1fr))] sm:grid-cols-[40px_repeat(7,minmax(0,1fr))]";

  return (
    <div className="flex flex-col sm:flex-row items-stretch gap-2 sm:gap-3 sm:flex-1 sm:min-h-0">
      {/* 📱 모바일 전용 상단 초슬림 컨트롤 바 (좌측: 보기 전환 / 우측: 검색 기능 + 강의만 보기) */}
      <div className="relative z-40 flex sm:hidden items-center justify-between gap-1.5 bg-white rounded-xl border border-slate-200/90 px-2 py-1.5 shadow-2xs select-none">
        {/* 모바일 보기 방식 토글: 크게보기 / (좌우이동) vs 7일 한눈에 */}
        <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200/60 text-[10.5px] font-bold shrink-0">
          <button
            type="button"
            onClick={() => handleToggleMobileWideMode(true)}
            className={`flex items-center gap-1 px-1.5 py-1 rounded-md transition-all ${
              mobileWideMode
                ? "bg-blue-600 text-white shadow-2xs"
                : "text-slate-600"
            }`}
          >
            <Columns3 className="w-3 h-3 shrink-0" />
            <span className="flex flex-col items-center leading-tight whitespace-nowrap">
              <span>크게보기</span>
              <span className="text-[8.5px] font-medium opacity-90">(좌우이동)</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => handleToggleMobileWideMode(false)}
            className={`flex items-center gap-1 px-1.5 py-1 rounded-md transition-all whitespace-nowrap ${
              !mobileWideMode
                ? "bg-blue-600 text-white shadow-2xs"
                : "text-slate-600"
            }`}
          >
            <Grid className="w-3 h-3 shrink-0" />
            <span>7일 한눈에</span>
          </button>
        </div>

        {/* 기존 확대/축소 버튼 자리 대체: 검색 기능 및 '강의만 보기' 체크박스 */}
        <div className="flex items-center gap-1.5 flex-1 min-w-0">
          <ScheduleSearchBar
            searchQuery={searchQuery}
            onSearchChange={(q) => onSearchChange?.(q)}
            lectures={allLectures || lectures}
            onSelectLecture={(item) => {
              if (onSelectSearchResult) {
                onSelectSearchResult(item);
              } else {
                onSelectLecture(item);
              }
            }}
            placeholder="일정 검색..."
            compactMobile
          />

          <label
            className={`flex items-center space-x-1 px-2 py-1.5 rounded-lg text-[10.5px] font-bold border cursor-pointer select-none transition-all shrink-0 whitespace-nowrap ${
              monthlyLectureOnly
                ? "bg-blue-600 text-white border-blue-600 shadow-2xs"
                : "bg-slate-50 text-slate-700 border-slate-200"
            }`}
          >
            <input
              type="checkbox"
              checked={Boolean(monthlyLectureOnly)}
              onChange={(e) => onToggleMonthlyLectureOnly?.(e.target.checked)}
              className="w-3 h-3 rounded accent-blue-600"
            />
            <span>강의만 보기</span>
          </label>
        </div>
      </div>

      {/* 🔴 PC 데스크톱 전용 좌측 세로 줌 & 뷰 컨트롤 바 */}
      <div className="hidden sm:flex w-16 bg-white rounded-2xl border border-slate-200/90 shadow-sm p-2 flex-col items-center justify-between sm:h-full min-h-0 select-none shrink-0">
        {/* 상단 컨트롤 영역: 초기화 버튼 */}
        <div className="flex flex-col items-center gap-1 pt-1 w-full shrink-0">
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

        {/* 2번 위치: 세로 bar 슬라이드 기능 (작은 노트북 화면에서도 비율에 맞춰 자동 축소) */}
        <div className="flex-1 min-h-0 w-full flex flex-col items-center justify-center my-1.5 py-1 relative gap-2">
          {/* 확대 (+) 단추 */}
          <button
            type="button"
            onClick={() => handleUpdateHourHeight(hourHeight + 15)}
            className="w-11 min-h-[42px] max-h-20 flex-1 rounded-2xl bg-slate-50 hover:bg-blue-50 text-slate-700 hover:text-blue-600 border border-slate-200 hover:border-blue-300 flex items-center justify-center transition-all active:scale-95 shadow-2xs group"
            title="확대 (+)"
          >
            <ZoomIn className="w-6 h-6 group-hover:scale-110 transition-transform stroke-[2.4]" />
          </button>

          {/* 세로 슬라이더 바 */}
          <div className="flex-[2] min-h-[72px] max-h-60 w-full flex items-center justify-center relative my-0.5">
            <input
              type="range"
              min={Math.round(minFitHeight)}
              max={MAX_HOUR_HEIGHT}
              step={1}
              value={Math.round(hourHeight)}
              onChange={(e) => handleUpdateHourHeight(Number(e.target.value), false)}
              className="h-full max-h-52 w-8 accent-blue-600 cursor-pointer appearance-none bg-slate-200 hover:bg-slate-300 rounded-full transition-colors border border-slate-300/60 shadow-inner"
              style={{
                writingMode: "vertical-lr",
                direction: "rtl",
              }}
              title={`세로 높이 조절: ${Math.round(hourHeight)}px (${Math.round((hourHeight / DEFAULT_HOUR_HEIGHT) * 100)}%)`}
            />
          </div>

          {/* 축소 (-) 단추 */}
          <button
            type="button"
            onClick={() => handleUpdateHourHeight(hourHeight - 15)}
            className="w-11 min-h-[42px] max-h-20 flex-1 rounded-2xl bg-slate-50 hover:bg-blue-50 text-slate-700 hover:text-blue-600 border border-slate-200 hover:border-blue-300 flex items-center justify-center transition-all active:scale-95 shadow-2xs group"
            title="축소 (-)"
          >
            <ZoomOut className="w-6 h-6 group-hover:scale-110 transition-transform stroke-[2.4]" />
          </button>
        </div>

        {/* 3번 위치: 전체보기 버튼 */}
        <div className="flex flex-col items-center gap-1 pb-1 shrink-0">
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

      {/* 우측 주간 캘린더 타임테이블: 모바일에서는 창 스크롤과 연동하여 요일 헤더가 화면 맨 위(top-0)에 고정되고, PC에서는 내부 스크롤 컨테이너로 동작 */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 isolate z-10 bg-white rounded-2xl border border-slate-200/90 shadow-sm h-auto sm:h-full min-w-0 overflow-visible sm:overflow-y-auto sm:overflow-x-hidden relative scrollbar-thin scrollbar-thumb-slate-200"
      >
        <div className="flex flex-col min-h-full min-w-0 w-full">
          {/* 모바일에서 상단 요일 바가 화면 맨 위(top:0)에 fixed 고정될 때 레이아웃 밀림 방지용 스페이서 */}
          {mobilePinnedHeader && (
            <div
              style={{ height: `${mobilePinnedHeader.height}px` }}
              className="sm:hidden shrink-0 pointer-events-none"
            />
          )}

          {/* 상단 고정 헤더 래퍼 (1. 요일 헤더 + 2. 종일 일정 섹션 — 스마트폰 스크롤 시에도 화면 맨 위 top-0에 고정) */}
          <div
            ref={headerWrapperRef}
            data-weekly-header="true"
            style={
              mobilePinnedHeader
                ? {
                    position: "fixed",
                    top: 0,
                    left: `${mobilePinnedHeader.left}px`,
                    width: `${mobilePinnedHeader.width}px`,
                    zIndex: 45,
                  }
                : undefined
            }
            className={`sticky top-0 z-30 bg-white ${
              mobilePinnedHeader
                ? "rounded-none border-x border-slate-200/90 shadow-md"
                : "rounded-t-2xl shadow-2xs"
            }`}
          >
            {/* 우클릭 강의 ON/OFF 및 드래그 이동 안내 플로팅 배너 */}
            {actionNotice && (
              <div className="absolute top-2 left-1/2 -translate-x-1/2 z-50 px-3.5 py-1.5 rounded-full bg-slate-900/90 text-white text-xs font-bold shadow-lg pointer-events-none whitespace-nowrap animate-fadeIn">
                {actionNotice}
              </div>
            )}
            <div
              ref={headerScrollRef}
              onScroll={(e) => {
                if (bodyScrollRef.current && bodyScrollRef.current.scrollLeft !== e.currentTarget.scrollLeft) {
                  bodyScrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
                }
              }}
              className={
                mobileWideMode
                  ? "overflow-x-auto sm:overflow-visible touch-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  : "overflow-x-hidden"
              }
            >
              <div className={mobileWideMode ? "min-w-[680px] sm:min-w-0" : "min-w-0 w-full"}>
                {/* 1. 상단 요일 & 날짜 헤더 */}
                <div className="flex border-b border-slate-200 bg-slate-50/95">
              <div className={`flex-1 ${gridColsClass} min-w-0`}>
                <div
                  title={`현재 표시 월: ${format(currentDate, "yyyy년 M월")}`}
                  className="sticky left-0 z-20 bg-slate-50 py-1 sm:py-2 text-[10px] sm:text-xs font-bold text-slate-700 flex flex-col sm:flex-row items-center justify-center border-r border-slate-200 select-none leading-none"
                >
                  <span className="tracking-tight">{format(currentDate, "M")}</span>
                  <span className="text-[8px] sm:text-[10px] text-slate-500 font-semibold sm:ml-0.5">월</span>
                </div>

                {weekDays.map((day, idx) => {
                  const isCurrentToday = currentTime ? isSameDay(day, currentTime) : false;
                  const dayName = format(day, "E", { locale: ko });
                  const dayNumber = format(day, "d");

                  return (
                    <div
                      key={`${idx}-${isCurrentToday ? "today" : "day"}`}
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
            </div>

            {/* 2. 종일 일정 섹션 (다일 일정은 3일이면 3일만큼 길게 연결되는 연속 바로 표시) */}
            <div className="flex border-b border-slate-200 bg-slate-50/90 text-xs">
              <div
                className={`flex-1 ${gridColsClass} min-w-0 relative py-1`}
                style={{
                  gridTemplateRows: `repeat(${allDayTrackCount}, minmax(26px, auto))`,
                  rowGap: "3px",
                }}
              >
                {/* 1) 좌측 "종일" 고정 라벨 (가로 스크롤 시에도 왼쪽에 고정, 22px 폭에 최적화된 세로 배치) */}
                <div
                  style={{ gridRow: `1 / span ${allDayTrackCount}` }}
                  className="sticky left-0 z-20 bg-slate-50 px-0.5 py-1 text-[8px] sm:text-[9.5px] font-semibold text-slate-400 text-center border-r border-slate-200 flex flex-col items-center justify-center leading-tight select-none"
                >
                  <span>종</span>
                  <span>일</span>
                </div>

                {/* 2) 7개 요일 배경 그리드 (세로 구분선 및 '오늘' 날짜 하이라이트) */}
                {weekDays.map((day, dIdx) => {
                  const isCurrentToday = currentTime ? isSameDay(day, currentTime) : false;
                  return (
                    <div
                      key={`allday-bg-${dIdx}`}
                      style={{
                        gridColumn: dIdx + 2,
                        gridRow: `1 / span ${allDayTrackCount}`,
                      }}
                      className={`border-r border-slate-200 pointer-events-none min-h-[30px] sm:min-h-[36px] ${
                        isCurrentToday ? "bg-blue-50/60" : ""
                      }`}
                    />
                  );
                })}

                {/* 3) 가로로 길게 연결되는 종일 일정 뱃지들 (N일이면 N일만큼 긴 연속 바) */}
                {positionedAllDayEvents.map((pos) => {
                  const ev = pos.item;
                  const todayStr = format(currentTime || new Date(), "yyyy-MM-dd");
                  const isPastDate = pos.endDateStr < todayStr;
                  const colors = resolveEventColors(ev, isPastDate);

                  return (
                    <div
                      key={ev.id}
                      onTouchStart={() => {
                        lastTouchTimeRef.current = Date.now();
                      }}
                      onClick={() => onSelectLecture(ev)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        // 스마트폰(터치 롱프레스)에서는 강의 ON/OFF 전환을 실행하지 않음 (PC 마우스 우클릭 전용)
                        const isTouchOrMobile =
                          (typeof window !== "undefined" && window.innerWidth < 640) ||
                          Date.now() - lastTouchTimeRef.current < 1500 ||
                          (e.nativeEvent instanceof PointerEvent && e.nativeEvent.pointerType !== "mouse");
                        if (isTouchOrMobile) return;
                        if (onToggleLecture && !ev.isTravelItem) {
                          onToggleLecture(ev);
                          showActionNotice(
                            `'${(ev.summary || "일정").replace(/\n+/g, " ")}' → ${
                              !ev.isLecture ? "📘 강의 ON" : "🗓️ 강의 OFF"
                            }`
                          );
                        }
                      }}
                      style={{
                        gridColumn: `${pos.colStart} / ${pos.colEnd}`,
                        gridRow: pos.track + 1,
                        backgroundColor: colors.bg,
                        color: colors.text,
                      }}
                      title={`${ev.summary || "종일 일정"}\n기간: ${formatDateTimeRange(ev.startDateTime, ev.endDateTime)}\n(좌클릭: 상세 수정 / 우클릭: 강의 ON·OFF 전환)`}
                      className={`z-10 mx-0.5 my-0.5 px-1.5 py-0.5 sm:py-1 text-[10px] sm:text-[11px] font-medium cursor-pointer shadow-2xs hover:brightness-105 transition-all flex items-center justify-between min-w-0 select-none ${
                        pos.isStartInWeek && pos.isEndInWeek
                          ? "rounded-[2px]"
                          : pos.isStartInWeek
                          ? "rounded-l-[2px] rounded-r-none"
                          : pos.isEndInWeek
                          ? "rounded-r-[2px] rounded-l-none"
                          : "rounded-none"
                      }`}
                    >
                      <div className="flex items-center gap-1 min-w-0 overflow-hidden">
                        {!pos.isStartInWeek && (
                          <span className="text-[8px] opacity-75 shrink-0 select-none">◀</span>
                        )}
                        <span className="truncate leading-tight font-semibold">
                          {ev.summary}
                        </span>
                        {pos.spanDays >= 2 && (
                          <span className="text-[9px] opacity-85 shrink-0 font-normal hidden sm:inline select-none">
                            ({pos.spanDays}일간)
                          </span>
                        )}
                      </div>
                      {!pos.isEndInWeek && (
                        <span className="text-[8px] opacity-75 shrink-0 ml-1 select-none">▶</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

          {/* 3. 24시간 타임테이블 본문 영역 */}
          <div
            ref={bodyScrollRef}
            onScroll={(e) => {
              if (headerScrollRef.current && headerScrollRef.current.scrollLeft !== e.currentTarget.scrollLeft) {
                headerScrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
              }
            }}
            className={`flex-1 rounded-b-2xl ${
              mobileWideMode
                ? "overflow-x-auto sm:overflow-visible touch-auto"
                : "overflow-x-hidden touch-pan-y"
            }`}
          >
            <div
              ref={timetableGridRef}
              className={`${gridColsClass} relative flex-1 ${
                mobileWideMode ? "min-w-[680px] sm:min-w-0" : "min-w-0 w-full"
              }`}
            >
            {/* 시간축 라벨 열 (좌우 스크롤 시에도 왼쪽 고정 + 00~06 연한 보라색 클릭 접기/펼치기) */}
            <div className="sticky left-0 z-20 border-r border-slate-200 bg-white select-none">
              {collapseDawn && (
                <button
                  type="button"
                  onClick={handleToggleCollapseDawn}
                  title="클릭하여 00~06시 펼치기"
                  className="w-full h-7 bg-purple-100 hover:bg-purple-200 border-b border-purple-200 flex items-center justify-center text-[7.5px] sm:text-[9px] font-semibold text-purple-800 transition-colors cursor-pointer px-0"
                >
                  0~6↕
                </button>
              )}
              {displayedHours.map((hour) => {
                const displayHour = String(hour).padStart(2, "0");
                const isDawnHour = hour >= 0 && hour <= 6;

                return (
                  <div
                    key={hour}
                    onClick={isDawnHour ? handleToggleCollapseDawn : undefined}
                    style={{ height: `${hourHeight}px` }}
                    title={
                      isDawnHour
                        ? collapseDawn
                          ? "클릭하여 00~06시 새벽 시간대 펼치기"
                          : "클릭하여 00~06시 새벽 시간대 접기"
                        : undefined
                    }
                    className={`relative border-b flex justify-center sm:justify-end sm:pr-1 pt-0.5 transition-colors ${
                      isDawnHour
                        ? "bg-purple-100 hover:bg-purple-200 border-purple-200/80 cursor-pointer"
                        : "bg-white border-slate-200/80"
                    }`}
                  >
                    <span
                      className={`text-[9.5px] sm:text-xs select-none tracking-tighter ${
                        isDawnHour
                          ? "font-medium text-purple-800"
                          : "font-normal text-slate-400 sm:text-slate-500"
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
              const isCurrentToday = currentTime ? isSameDay(day, currentTime) : false;
              const todayStart = startOfDay(currentTime || getKstNow());
              const isPastDate = startOfDay(day).getTime() < todayStart.getTime();
              const dayEvents = timedEvents.filter((item) => {
                const d = parseSafeDate(item.startDateTime);
                return d ? isSameDay(d, day) : false;
              });

              return (
                <div
                  key={dayIndex}
                  data-day-col={dayIndex}
                  className={`relative border-r border-slate-200/80 min-w-0 ${
                    isCurrentToday ? "bg-blue-50/75" : "bg-white"
                  }`}
                >
                  {collapseDawn && (
                    <div
                      onClick={handleToggleCollapseDawn}
                      title="클릭 시 자정~오전6시 펼치기"
                      className={`h-7 border-b border-purple-200/70 flex items-center justify-center cursor-pointer transition-colors group ${
                        isCurrentToday
                          ? "bg-blue-100/60 hover:bg-blue-100/90"
                          : "bg-purple-50/70 hover:bg-purple-100/70"
                      }`}
                    >
                      <span className="text-[9px] sm:text-[10px] font-normal text-purple-400 group-hover:text-purple-700 tracking-wider truncate">
                        ···
                      </span>
                    </div>
                  )}
                  {displayedHours.map((h) => {
                    const isSub00Selected =
                      selectedSlot?.dayIndex === dayIndex &&
                      selectedSlot.startHourDecimal <= h &&
                      selectedSlot.endHourDecimal > h;
                    const isSub30Selected =
                      selectedSlot?.dayIndex === dayIndex &&
                      selectedSlot.startHourDecimal <= h + 0.5 &&
                      selectedSlot.endHourDecimal > h + 0.5;

                    return (
                      <div
                        key={h}
                        data-time-slot="true"
                        style={{ height: `${hourHeight}px` }}
                        className={`border-b border-slate-200/80 relative flex flex-col ${
                          isCurrentToday ? "bg-blue-50/75" : ""
                        }`}
                      >
                        {/* 00분~30분 슬롯 (상반부) */}
                        <div
                          data-time-slot="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSlotClick(dayIndex, day, h, 0);
                          }}
                          className={`flex-1 relative cursor-pointer transition-colors border-b border-dashed ${
                            isCurrentToday ? "border-blue-200/60" : "border-slate-100"
                          } ${
                            isSub00Selected
                              ? "bg-blue-100/70"
                              : isCurrentToday
                              ? "hover:bg-blue-100/60"
                              : "hover:bg-slate-50/60"
                          }`}
                        />
                        {/* 30분~60분 슬롯 (하반부) */}
                        <div
                          data-time-slot="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSlotClick(dayIndex, day, h, 30);
                          }}
                          className={`flex-1 relative cursor-pointer transition-colors ${
                            isSub30Selected
                              ? "bg-blue-100/70"
                              : isCurrentToday
                              ? "hover:bg-blue-100/60"
                              : "hover:bg-slate-50/60"
                          }`}
                        />
                      </div>
                    );
                  })}

                  {/* 원클릭으로 선택된 시간 슬롯 박스 표시 -> 상/하 드래그 시간 조절 또는 클릭 시 즉시 일정 생성 모달 오픈 */}
                  {selectedSlot && selectedSlot.dayIndex === dayIndex && (() => {
                    const effectiveStart = collapseDawn
                      ? Math.max(0, selectedSlot.startHourDecimal - 6)
                      : selectedSlot.startHourDecimal;
                    const topPx = (collapseDawn ? 28 : 0) + effectiveStart * hourHeight;
                    const durationHours = selectedSlot.endHourDecimal - selectedSlot.startHourDecimal;
                    const heightPx = Math.max(durationHours * hourHeight, 26);

                    return (
                      <div
                        data-selected-slot-box="true"
                        onMouseDown={(e) => handleSlotBoxMouseDown(e, "body")}
                        onTouchStart={(e) => handleSlotBoxTouchStart(e, "body")}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (suppressClickRef.current || slotResizeStateRef.current?.activated) return;
                          const { startIso, endIso } = selectedSlot;
                          setSelectedSlot(null);
                          onCreateLectureAtSlot?.(startIso, endIso);
                        }}
                        style={{
                          top: `${topPx}px`,
                          height: `${heightPx}px`,
                          left: "0.5px",
                          width: "calc(100% - 1px)",
                        }}
                        title="상/하 드래그 또는 방향키(↑/↓)로 10분 단위 시간 조절, 클릭 또는 Enter로 일정 생성"
                        className="absolute z-20 rounded-[2px] sm:rounded-[3px] border-2 border-blue-600 bg-blue-500/15 hover:bg-blue-500/25 shadow-2xs flex flex-col items-center justify-between p-0.5 cursor-ns-resize select-none transition-all ring-1 ring-blue-400/30 overflow-hidden group/slotbox"
                      >
                        {/* 상단 리사이즈 핸들 (시작 시간 조정) */}
                        <div
                          data-selected-slot-box="true"
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            handleSlotBoxMouseDown(e, "top");
                          }}
                          onTouchStart={(e) => {
                            e.stopPropagation();
                            handleSlotBoxTouchStart(e, "top");
                          }}
                          className="w-full h-2 flex items-center justify-center cursor-ns-resize group/tophandle -mt-0.5"
                          title="시작 시간 조절 (상하 드래그)"
                        >
                          <div className="w-8 h-1 bg-blue-400/80 group-hover/tophandle:bg-blue-600 rounded-full transition-colors" />
                        </div>

                        {/* 중앙 내용: '+ 일정 생성' 뱃지 & 시간 라벨 */}
                        <div className="flex flex-col items-center justify-center my-auto pointer-events-none">
                          <div className="flex items-center justify-center gap-0.5 text-[9.5px] sm:text-xs font-extrabold text-blue-700 bg-white/95 px-1 sm:px-1.5 py-0.5 rounded-[2px] shadow-2xs border border-blue-200 whitespace-nowrap">
                            <Plus className="w-2.5 h-2.5 sm:w-3 sm:h-3 stroke-[2.5] shrink-0" />
                            <span className="flex flex-col items-center leading-[1.15]">
                              <span>일정</span>
                              <span>생성</span>
                            </span>
                          </div>
                          <span className="text-[8px] sm:text-[9.5px] font-bold text-blue-800 mt-0.5 leading-none whitespace-nowrap tracking-tighter">
                            {selectedSlot.timeLabel}
                          </span>
                        </div>

                        {/* 하단 리사이즈 핸들 (종료 시간 조정) */}
                        <div
                          data-selected-slot-box="true"
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            handleSlotBoxMouseDown(e, "bottom");
                          }}
                          onTouchStart={(e) => {
                            e.stopPropagation();
                            handleSlotBoxTouchStart(e, "bottom");
                          }}
                          className="w-full h-2 flex items-center justify-center cursor-ns-resize group/bothandle -mb-0.5"
                          title="종료 시간 조절 (상하 드래그)"
                        >
                          <div className="w-8 h-1 bg-blue-500/90 group-hover/bothandle:bg-blue-600 rounded-full transition-colors" />
                        </div>
                      </div>
                    );
                  })()}

                  {/* 드래그 & 드랍 이동 중 미리보기 블록 */}
                  {dragPreview && dragPreview.dayIndex === dayIndex && (
                    <div
                      style={{
                        top: `${dragPreview.top}px`,
                        height: `${dragPreview.height}px`,
                        left: "0.5px",
                        width: "calc(100% - 1px)",
                      }}
                      className="absolute z-40 rounded-[2px] sm:rounded-[3px] border-2 border-dashed border-indigo-600 bg-indigo-600/25 text-indigo-950 p-1 pointer-events-none shadow-md backdrop-blur-[1px]"
                    >
                      <div className="text-[9.5px] sm:text-xs font-extrabold truncate">
                        {dragPreview.item.summary || "일정 이동"}
                      </div>
                      <div className="text-[8.5px] sm:text-[10px] font-bold text-indigo-800">
                        {dragPreview.timeLabel}
                      </div>
                    </div>
                  )}

                  {/* 해당 요일의 일정 블록들 렌더링 (얇고 깔끔한 폰트 + 날짜가 지난 일정은 흐리게 표시) */}
                  {layoutDayEvents(dayEvents, calculatePosition).map((posEvent) => {
                    const item = posEvent.item;
                    const isTravelBlock = posEvent.isTravelBlock;
                    const isMultiColumn = posEvent.totalColumns > 1;
                    const isBeingDragged = dragPreview?.item.id === item.id;

                    const colors = resolveEventColors(item, isPastDate);

                    const sDate = parseSafeDate(item.startDateTime) || new Date();
                    const eDate = parseSafeDate(item.endDateTime);

                    const startTimeFormatted =
                      format24HourTime(item.startDateTime) || format(sDate, "HH:mm");
                    const endTimeFormatted = eDate
                      ? format24HourTime(item.endDateTime || "") || format(eDate, "HH:mm")
                      : "";
                    const endTimeFullFormatted = endTimeFormatted;

                    // 구글 캘린더 스타일 가로 N등분 분할 위치 계산
                    // 하루 전 일정배찌와 오늘 일정배찌 사이 간격을 1px로 극소화하여 가로폭 극대화
                    const colWidthPercent = 100 / posEvent.totalColumns;
                    const leftPercent = posEvent.colIndex * colWidthPercent;
                    const leftStyle = isMultiColumn ? `calc(${leftPercent}% + 0.5px)` : "0.5px";
                    const widthStyle = isMultiColumn
                      ? `calc(${colWidthPercent}% - 1px)`
                      : "calc(100% - 1px)";

                    return (
                      <div
                        key={item.id}
                        onMouseDown={(e) => handleEventMouseDown(e, item, isTravelBlock, dayIndex)}
                        onTouchStart={(e) => handleEventTouchStart(e, item, isTravelBlock, dayIndex)}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (suppressClickRef.current || pinchStateRef.current) return;
                          setSelectedSlot(null);
                          onSelectLecture(item);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          // 스마트폰(터치 롱프레스)에서는 강의 ON/OFF가 전환되지 않고 일정 이동 기능만 작동하도록 차단 (PC 마우스 우클릭 전용)
                          const isTouchOrMobile =
                            (typeof window !== "undefined" && window.innerWidth < 640) ||
                            Date.now() - lastTouchTimeRef.current < 1500 ||
                            Boolean(dragStateRef.current) ||
                            (e.nativeEvent instanceof PointerEvent && e.nativeEvent.pointerType !== "mouse");
                          if (isTouchOrMobile) return;
                          if (!isTravelBlock && onToggleLecture) {
                            onToggleLecture(item);
                            showActionNotice(
                              `'${(item.summary || "일정").replace(/\n+/g, " ")}' → ${
                                !item.isLecture ? "📘 강의 ON 설정됨" : "🗓️ 강의 OFF 해제됨"
                              }`
                            );
                          }
                        }}
                        style={{
                          top: `${posEvent.top}px`,
                          height: `${posEvent.height}px`,
                          left: leftStyle,
                          width: widthStyle,
                          backgroundColor: colors.bg,
                          color: colors.text,
                          borderColor: colors.border,
                        }}
                        className={`group/ev absolute rounded-[2px] sm:rounded-[3px] cursor-grab active:cursor-grabbing shadow-2xs hover:shadow-md transition-shadow select-none overflow-hidden z-10 hover:z-30 border ${
                          isBeingDragged ? "opacity-45 ring-2 ring-indigo-400" : ""
                        } ${
                          isTravelBlock
                            ? "px-0.5 sm:px-1.5 py-0.5 border-dashed opacity-95 ring-1 ring-slate-400 flex flex-col justify-start gap-0.5 min-h-[46px] cursor-pointer"
                            : "px-1 py-0.5 sm:px-1.5 sm:py-1"
                        }`}
                        title={`${item.summary} (${startTimeFormatted} ~ ${endTimeFullFormatted}) · 우클릭: 강의 ON/OFF · 드래그: 이동 · 상하단 가장자리 드래그: 시작/종료시간 조정`}
                      >
                        {/* ↕ 상단 시작시간 조절 핸들 (PC 전용: 스마트폰에서는 상/하단 조절 선 숨김 및 비활성화) */}
                        {!isTravelBlock && onMoveLecture && (
                          <div
                            onMouseDown={(e) =>
                              handleEventResizeMouseDown(e, item, dayIndex, "resize-top")
                            }
                            title="상단 가장자리 위아래 드래그: 시작 시간 조정"
                            className="hidden sm:flex absolute top-0 left-0 right-0 h-2.5 cursor-ns-resize z-30 items-start justify-center group/tophandle"
                          >
                            <div className="w-7 h-1 rounded-full bg-white/75 opacity-0 group-hover/ev:opacity-80 group-hover/tophandle:!opacity-100 mt-0.5 transition-opacity shadow-2xs" />
                          </div>
                        )}

                        {/* ↕ 하단 종료시간 조절 핸들 (PC 전용: 스마트폰에서는 상/하단 조절 선 숨김 및 비활성화) */}
                        {!isTravelBlock && onMoveLecture && (
                          <div
                            onMouseDown={(e) =>
                              handleEventResizeMouseDown(e, item, dayIndex, "resize-bottom")
                            }
                            title="하단 가장자리 위아래 드래그: 종료 시간 조정"
                            className="hidden sm:flex absolute bottom-0 left-0 right-0 h-2.5 cursor-ns-resize z-30 items-end justify-center group/bottomhandle"
                          >
                            <div className="w-7 h-1 rounded-full bg-white/75 opacity-0 group-hover/ev:opacity-80 group-hover/bottomhandle:!opacity-100 mb-0.5 transition-opacity shadow-2xs" />
                          </div>
                        )}

                        {isTravelBlock ? (
                          <>
                            {/* 1줄: (자동차아이콘) */}
                            <div className="flex items-center">
                              <Car className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-white shrink-0" />
                            </div>
                            {/* 2줄: 출발시간 (얇은 폰트) */}
                            <div className="text-[8.5px] sm:text-[10px] font-normal leading-tight truncate whitespace-nowrap">
                              {startTimeFormatted}
                            </div>
                            {/* 3줄: 도착시간 (얇은 폰트) */}
                            <div className="text-[8.5px] sm:text-[10px] font-normal leading-tight truncate whitespace-nowrap opacity-95">
                              {endTimeFullFormatted}
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="flex items-start gap-0.5 mb-0.5 min-w-0">
                              {item.isLecture ? (() => {
                                const titleText = `${item.summary || ""} ${item.organization || ""} ${item.lectureTopic || ""}`.trim();

                                // 11번: [추천 1] 선명한 빨간 배경 뱃지 + 흰색 모자 (수납완료 기본값)
                                if (titleText.includes("11") || (item.isPaid && !titleText.includes("22") && !titleText.includes("33") && !titleText.includes("44"))) {
                                  return (
                                    <div
                                      className="p-0.5 rounded mt-0.5 shrink-0 shadow-xs"
                                      style={{ backgroundColor: "#ef4444", boxShadow: "0 0 0 1px rgba(255,255,255,0.4)" }}
                                      title="수납 완료 [스타일 1]: 빨간 배경 뱃지 + 흰색 모자"
                                    >
                                      <GraduationCap className="w-3.5 h-3.5 shrink-0" style={{ color: "#ffffff" }} />
                                    </div>
                                  );
                                }

                                // 22번: [추천 2] 흰색 배경 + 빨간 테두리 + 빨간 모자
                                if (titleText.includes("22")) {
                                  return (
                                    <div
                                      className="p-0.5 rounded mt-0.5 shrink-0 shadow-xs"
                                      style={{ backgroundColor: "#ffffff", border: "1.5px solid #ef4444" }}
                                      title="수납 완료 [스타일 2]: 흰색 배경 + 빨간 테두리 + 빨간 모자"
                                    >
                                      <GraduationCap className="w-3.5 h-3.5 shrink-0" style={{ color: "#dc2626" }} />
                                    </div>
                                  );
                                }

                                // 33번: [옵션 A] 기존 어두운 배경 + 빨간 테두리 + 흰색 모자
                                if (titleText.includes("33")) {
                                  return (
                                    <div
                                      className="p-0.5 rounded mt-0.5 shrink-0"
                                      style={{ backgroundColor: "rgba(0,0,0,0.3)", border: "1.5px solid #ef4444" }}
                                      title="수납 완료 [스타일 3]: 기존 배경 + 빨간 테두리 + 흰색 모자"
                                    >
                                      <GraduationCap className="w-3.5 h-3.5 shrink-0" style={{ color: "#ffffff" }} />
                                    </div>
                                  );
                                }

                                // 44번: [옵션 B] 기존 어두운 배경 + 빨간 모자
                                if (titleText.includes("44")) {
                                  return (
                                    <div
                                      className="p-0.5 rounded mt-0.5 shrink-0"
                                      style={{ backgroundColor: "rgba(0,0,0,0.2)" }}
                                      title="수납 완료 [스타일 4]: 기존 배경 + 빨간 모자"
                                    >
                                      <GraduationCap className="w-3.5 h-3.5 shrink-0" style={{ color: "#ef4444" }} />
                                    </div>
                                  );
                                }

                                // 기본 미수납 상태
                                return (
                                  <div
                                    className="p-0.5 rounded mt-0.5 shrink-0"
                                    style={{ backgroundColor: "rgba(0,0,0,0.2)" }}
                                  >
                                    <GraduationCap className="w-3.5 h-3.5 shrink-0" style={{ color: "#ffffff" }} />
                                  </div>
                                );
                              })() : null}
                              <span
                                className={`font-normal whitespace-pre-line break-words [word-break:break-word] leading-[1.16] min-w-0 ${
                                  isMultiColumn
                                    ? "text-[9px] sm:text-[10px] tracking-tighter"
                                    : "text-[9.5px] sm:text-xs tracking-tight"
                                }`}
                              >
                                {item.summary || item.organization || "제목 없음"}
                              </span>
                            </div>

                            {/* 시간 표시는 강의ON(isLecture === true) 상태의 일정에만 표시 */}
                            {item.isLecture && (
                              <div
                                className={`opacity-95 flex items-start sm:items-center gap-0.5 font-normal leading-tight ${
                                  isMultiColumn ? "text-[8.5px] sm:text-[9.5px]" : "text-[9px] sm:text-[10px]"
                                }`}
                              >
                                <Clock className="hidden sm:block w-3 h-3 shrink-0 opacity-80" />
                                <span className="truncate tracking-tighter">
                                  {startTimeFormatted}~
                                  <br className="sm:hidden" />
                                  {endTimeFormatted}
                                </span>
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
