"use client";
import { useUserRole } from "@/components/UserRoleProvider";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { useSession, signIn } from "next-auth/react";
import { LectureItem, MonthlyStats } from "@/types/lecture";
import { Header } from "@/components/Header";
import { DashboardStats } from "@/components/DashboardStats";
import { DashboardStatsModal } from "@/components/DashboardStatsModal";
import { MonthNavigator, ViewMode } from "@/components/MonthNavigator";
import { FilterTabs, FilterType } from "@/components/FilterTabs";
import { LectureCard } from "@/components/LectureCard";
import { LectureDetailModal } from "@/components/LectureDetailModal";
import { BatchImportModal } from "@/components/BatchImportModal";
import { AiPromptModal } from "@/components/AiPromptModal";
import { ImageParserDropzone, ImageParserDropzoneHandle, ParseImageMeta } from "@/components/ImageParserDropzone";
import { SettingsModal, SettingsAlertMode, TrialStatusInfo } from "@/components/SettingsModal";
import { parseQrSyncText, reconcileUserConfigSync } from "@/lib/qrSync";
import { SyncImportModal, SyncImportData } from "@/components/SyncImportModal";
import { RecalculatePromptModal } from "@/components/RecalculatePromptModal";
import { WeeklyCalendarView } from "@/components/WeeklyCalendarView";
import { MonthlyCalendarView } from "@/components/MonthlyCalendarView";
import { ScheduleSearchBar, matchLectureSearch } from "@/components/ScheduleSearchBar";
import { VersionHistoryModal } from "@/components/VersionHistoryModal";
import {
  hasActiveModal,
  closeTopmostModal,
  useActiveModalCount,
  wasModalRecentlyClosed,
  pushModalHistoryStep,
  getPushedHistoryDepth,
  setPushedHistoryDepth,
  getIgnorePopStateCount,
  incrementIgnorePopStateCount,
  decrementIgnorePopStateCount,
} from "@/lib/useModalEscape";
import {
  saveVersionSnapshot,
  getVersionsByMonth,
  pruneVersionSnapshots,
  CalendarVersionSnapshot,
} from "@/lib/versionManager";
import { getYearMonthString, cleanHtmlToPlainText, getKstNow, getKstDateString, getEventDateRange } from "@/lib/utils";
import {
  parseLectureText,
  mergeNotesWithReparsed,
  cleanLectureRoomField,
  isValidOrganizationName,
  isValidContactPerson,
  KOREAN_ADDRESS_REGEX,
  mergeConsecutiveLectures,
  formatStructuredLectureText,
  parseStructuredLectureSections,
  sanitizeLectureFee,
} from "@/lib/parser";
import {
  checkIfLectureEvent,
  checkIfExcludedNonLectureEvent,
  checkIfTravelEvent,
  isEligibleLectureColor,
} from "@/lib/lectureClassifier";
import { enhanceLecturesWithAi } from "@/lib/aiClassifierCache";
import {
  createTravelScheduleItem,
  calculateDepartureSchedule,
  formatTravelSummary,
  format24HourTime,
  extractDestinationQuery,
  sanitizeAddressField,
  isLikelyAddress,
  getEffectiveOriginForLecture,
  resolveShortLocationName,
  DEFAULT_ORIGIN_ADDRESS,
  TMAP_API_KEY_STORAGE_KEY,
  GEMINI_API_KEY_STORAGE_KEY,
  normalizeGeminiApiKey,
  getSavedArrivalBufferRules,
  getSavedAutoDeletePassedTravel,
  isLectureTimePassed,
  isRelatedTravelEventCommon,
} from "@/lib/traffic";
import { addWeeks, subWeeks, addMonths, subMonths, isSameMonth } from "date-fns";
import { Plus, Calendar, GraduationCap, RefreshCw, Loader2, Sparkles, SlidersHorizontal, ChevronDown, ChevronUp, PenLine, Car, CheckCircle2 } from "lucide-react";

/**
 * 브라우저 주소창에서 동기화 해시(#sync_config=...)를 히스토리 오염 없이 깨끗이 제거
 */
function cleanSyncUrlHash() {
  if (typeof window === "undefined") return;
  try {
    const cleanUrl = window.location.pathname + window.location.search;
    window.history.replaceState(null, "", cleanUrl);
  } catch {}
}

export default function HomePage() {
  const { isSocialWorker, roleText } = useUserRole();
  const { data: session, status } = useSession();
  const [currentDate, setCurrentDate] = useState<Date>(() => getKstNow());
  const lastKstDateStrRef = useRef<string>(getKstDateString());
  const [viewMode, setViewMode] = useState<ViewMode>("week"); // 기본 뷰: 주간 단위 캘린더
  const [monthlyLectureOnly, setMonthlyLectureOnly] = useState<boolean>(false); // 월간 캘린더에서 강의 일정만 보기 옵션
  const [isMobileToolsOpen, setIsMobileToolsOpen] = useState<boolean>(false); // 모바일 상단 도구/검색 접기·펼치기 상태
  const [isAddMenuOpen, setIsAddMenuOpen] = useState<boolean>(false); // '+ 새 강의 등록' 드롭다운 메뉴 상태
  const imageParserRef = useRef<ImageParserDropzoneHandle>(null);
  const mobileAddMenuRef = useRef<HTMLDivElement>(null);
  const desktopAddMenuRef = useRef<HTMLDivElement>(null);
  const [lectures, setLectures] = useState<LectureItem[]>([]);
  const lecturesRef = useRef<LectureItem[]>([]);
  const loadedYMRef = useRef<string>("");
  // 월별 인메모리 캐시 (로컬 스토리지 용량 제한/삭제와 무관하게 한 번 조회한 월 데이터를 세션 내 100% 보존)
  const monthMemoryCacheRef = useRef<Map<string, LectureItem[]>>(new Map());
  useEffect(() => {
    lecturesRef.current = lectures;
    if (loadedYMRef.current && lectures.length > 0) {
      monthMemoryCacheRef.current.set(loadedYMRef.current, lectures);
    }
  }, [lectures]);

  // 특정 연월(YYYY-MM) 및 해당 월 달력 그리드의 첫 주/마지막 주(앞뒤 7일)에 속하는 일정 필터링
  // (주간/월간 캘린더의 월 경계 주간 일정 누락을 방지하면서, 수개월 치 타월 데이터 누적 및 로컬 스토리지 용량 폭증은 원천 차단)
  const filterLecturesForMonth = (items: LectureItem[], ym: string): LectureItem[] => {
    if (!Array.isArray(items)) return [];
    if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return items;
    const [yStr, mStr] = ym.split("-");
    const y = Number(yStr);
    const m = Number(mStr) - 1;
    const gridMinDateStr = getKstDateString(new Date(y, m, -6, 12, 0, 0));
    const gridMaxDateStr = getKstDateString(new Date(y, m + 1, 7, 12, 0, 0));

    return items.filter((item) => {
      if (!item) return false;
      const s = item.startDateTime || "";
      const e = item.endDateTime || "";
      if (s.startsWith(ym) || e.startsWith(ym)) return true;
      const range = getEventDateRange(s, e);
      if (range) {
        if (range.startDayStr <= gridMaxDateStr && range.endDayStr >= gridMinDateStr) {
          return true;
        }
      }
      return false;
    });
  };

  // 로컬 스토리지 용량 초과(QuotaExceededError) 자동 복구 저장 헬퍼
  const safeSetLocalStorage = (key: string, value: string) => {
    if (typeof window === "undefined") return;
    try {
      localStorage.setItem(key, value);
    } catch {
      try {
        // 1차: 구버전 AI 캐시 삭제 및 버전 스냅샷 축소 후 재시도
        localStorage.removeItem("AI_LECTURE_CLASSIFICATION_CACHE");
        localStorage.removeItem("AI_LECTURE_CLASSIFICATION_CACHE_V2");
        localStorage.removeItem("AI_LECTURE_CLASSIFICATION_CACHE_V3");
        localStorage.removeItem("AI_LECTURE_CLASSIFICATION_CACHE_V4");
        pruneVersionSnapshots(3);
        localStorage.setItem(key, value);
      } catch {
        try {
          // 2차: 버전 스냅샷 전체 정리 및 AI 캐시만 정리 후 재시도 (타월 강의 일정 캐시는 절대 삭제하지 않음)
          pruneVersionSnapshots(0);
          localStorage.removeItem("AI_LECTURE_CLASSIFICATION_CACHE_V5");
          localStorage.setItem(key, value);
        } catch (err) {
          console.warn(`[Storage] 로컬 스토리지 저장 생략 (${key}):`, err);
        }
      }
    }
  };
  const [isLoading, setIsLoading] = useState(false);
  const [filter, setFilter] = useState<FilterType>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");

  // ↩ 일정 수정 1칸씩 되돌리기(Undo) 스택 상태 (PC/스마트폰 공통)
  const [undoStack, setUndoStack] = useState<{ label: string; lectures: LectureItem[] }[]>([]);
  const [undoToast, setUndoToast] = useState<string>("");
  const undoToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pushUndoState = (label: string, currentList: LectureItem[]) => {
    try {
      const cloned: LectureItem[] = JSON.parse(JSON.stringify(currentList || []));
      setUndoStack((prev) => [...prev.slice(-19), { label, lectures: cloned }]);
    } catch (e) {
      console.warn("되돌리기 스택 저장 실패:", e);
    }
  };

  // 모달 상태
  const [selectedLecture, setSelectedLecture] = useState<LectureItem | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [batchItems, setBatchItems] = useState<Partial<LectureItem>[]>([]);
  const [batchParseMeta, setBatchParseMeta] = useState<ParseImageMeta | null>(null);
  const [isBatchModalOpen, setIsBatchModalOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsAlertMode, setSettingsAlertMode] = useState<SettingsAlertMode>(null);
  const [trialStatus, setTrialStatus] = useState<TrialStatusInfo | null>(null);
  const checkedAuthEmailRef = useRef<string>("");
  const [isVersionModalOpen, setIsVersionModalOpen] = useState(false);
  const [isStatsModalOpen, setIsStatsModalOpen] = useState(false);
  const [isAiPromptModalOpen, setIsAiPromptModalOpen] = useState(false);
  const [isRecalculatePromptOpen, setIsRecalculatePromptOpen] = useState(false);
  const [newOriginForRecalc, setNewOriginForRecalc] = useState("");

  // 스마트폰/브라우저 뒤로가기 버튼 터치 시 앱이 종료되지 않고 열려있는 팝업창(수납확인 등) 및 검색 상태만 해제되도록 History API 연동
  const hasActiveSearch = Boolean(searchQuery.trim());
  const pushedModalDepthRef = useRef<number>(0);
  const ignorePopStateCountRef = useRef<number>(0);
  const maxViewportHeightRef = useRef<number>(0);
  const isKeyboardOpenRef = useRef<boolean>(false);
  const lastKeyboardDismissedAtRef = useRef<number>(0);

  // 스마트폰 가상 키보드 열림/닫힘 실시간 감지 (키보드 내리기 ▽ 버튼과 실제 뒤로가기 < 버튼 구분용)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const updateViewportMetrics = () => {
      const currentH = window.visualViewport
        ? window.visualViewport.height
        : window.innerHeight;
      if (currentH > maxViewportHeightRef.current) {
        maxViewportHeightRef.current = currentH;
      }
      // 최대 뷰포트 높이 대비 120px 이상 작아진 경우 스마트폰 가상 키보드가 올라와 있는 상태로 판별
      const nowKeyboardOpen = maxViewportHeightRef.current - currentH > 120;
      if (isKeyboardOpenRef.current && !nowKeyboardOpen) {
        // 키보드가 방금 내려간 경우(▽ 화살표 터치): 검색창 포커스만 해제하고 팝업은 그대로 유지
        lastKeyboardDismissedAtRef.current = Date.now();
        if (
          document.activeElement instanceof HTMLElement &&
          document.activeElement.getAttribute("data-search-input") === "true"
        ) {
          document.activeElement.blur();
        }
      }
      isKeyboardOpenRef.current = nowKeyboardOpen;
    };

    const handleOrientationChange = () => {
      maxViewportHeightRef.current = 0;
      setTimeout(updateViewportMetrics, 150);
    };

    updateViewportMetrics();
    window.addEventListener("resize", updateViewportMetrics);
    window.addEventListener("orientationchange", handleOrientationChange);
    window.visualViewport?.addEventListener("resize", updateViewportMetrics);
    return () => {
      window.removeEventListener("resize", updateViewportMetrics);
      window.removeEventListener("orientationchange", handleOrientationChange);
      window.visualViewport?.removeEventListener("resize", updateViewportMetrics);
    };
  }, []);
  const modalStateRef = useRef({
    isSettingsOpen,
    isDetailModalOpen,
    isBatchModalOpen,
    isVersionModalOpen,
    isStatsModalOpen,
    isAiPromptModalOpen,
    isRecalculatePromptOpen,
    hasActiveSearch,
  });
  modalStateRef.current = {
    isSettingsOpen,
    isDetailModalOpen,
    isBatchModalOpen,
    isVersionModalOpen,
    isStatsModalOpen,
    isAiPromptModalOpen,
    isRecalculatePromptOpen,
    hasActiveSearch,
  };

  // 현재 열려 있는 모든 중첩 모달/팝업 개수(도착 여유시간 설정 등 내부 2차 팝업 및 앱 설치 팝업 포함)를 실시간 추적
  const activeModalCount = useActiveModalCount();
  const openModalCount = activeModalCount + (hasActiveSearch ? 1 : 0);
  const openModalCountRef = useRef<number>(openModalCount);
  openModalCountRef.current = openModalCount;

  useEffect(() => {
    if (typeof window === "undefined") return;

    // 팝업창이 열리거나 검색어가 입력될 때 브라우저 히스토리 스택에 상태 추가
    while (getPushedHistoryDepth() < openModalCount) {
      pushModalHistoryStep();
    }

    // 닫기(X) 버튼, Esc 키 등으로 팝업창을 닫거나 검색어를 지웠을 때 남아있는 히스토리 스택 정리
    while (getPushedHistoryDepth() > openModalCount) {
      setPushedHistoryDepth(getPushedHistoryDepth() - 1);
      incrementIgnorePopStateCount();
      window.history.back();
    }
  }, [openModalCount]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handlePopState = (event: PopStateEvent) => {
      // 닫기(X) 버튼 클릭이나 검색어 초기화로 인해 코드에서 호출한 history.back()인 경우 무시
      if (getIgnorePopStateCount() > 0) {
        decrementIgnorePopStateCount();
        // 모바일 브라우저가 히스토리 엔트리를 건너뛰어 남은 팝업 수보다 깊이가 낮아진 경우 복구
        const currentOpen = openModalCountRef.current;
        const stateDepth =
          typeof event.state?.lectureCalendarModalDepth === "number"
            ? event.state.lectureCalendarModalDepth
            : 0;
        if (currentOpen > 0 && stateDepth < currentOpen) {
          setPushedHistoryDepth(currentOpen);
          window.history.pushState(
            { lectureCalendarModalDepth: currentOpen },
            ""
          );
        }
        return;
      }

      // 방금(380ms 이내) 상위 팝업 1개가 닫혔는데 모바일 브라우저에서 연속 popstate가 발생한 경우:
      // 하위 팝업이 연달아 꺼지지 않도록 즉시 차단하고 남은 팝업용 히스토리 스택 유지
      if (wasModalRecentlyClosed()) {
        const remaining = openModalCountRef.current;
        if (remaining > 0) {
          setPushedHistoryDepth(remaining);
          window.history.pushState(
            { lectureCalendarModalDepth: remaining },
            ""
          );
        }
        return;
      }

      // 1. 열려 있는 모달/팝업이 있으면 가장 위에 열려 있는(최상위) 팝업창 1개만 닫기
      // (예: 상세모달 + 도착여유시간 설정, 설정모달 + 도착여유시간 설정, 수납확인 + 상세모달 등 2개 이상 팝업 시 1개씩 순차 닫힘)
      if (hasActiveModal()) {
        const nextDepth = Math.max(0, openModalCountRef.current - 1);
        setPushedHistoryDepth(nextDepth);
        closeTopmostModal();

        // Android Chrome 등에서 히스토리 스킵이 일어나 아직 남은 팝업이 있는데도 state 깊이가 0으로 떨어진 경우 즉시 복원
        const stateDepth =
          typeof event.state?.lectureCalendarModalDepth === "number"
            ? event.state.lectureCalendarModalDepth
            : 0;
        if (nextDepth > 0 && stateDepth < nextDepth) {
          window.history.pushState(
            { lectureCalendarModalDepth: nextDepth },
            ""
          );
        }
        return;
      }

      const current = modalStateRef.current;
      // 가장 위에 열려 있는 팝업창부터 순서대로 닫고, 검색어가 입력된 상태면 검색어를 삭제하여 원래 일정표로 복원 (앱 종료 방지)
      if (current.isRecalculatePromptOpen) {
        setPushedHistoryDepth(getPushedHistoryDepth() - 1);
        setIsRecalculatePromptOpen(false);
      } else if (current.isAiPromptModalOpen) {
        setPushedHistoryDepth(getPushedHistoryDepth() - 1);
        setIsAiPromptModalOpen(false);
      } else if (current.isSettingsOpen) {
        setPushedHistoryDepth(getPushedHistoryDepth() - 1);
        setIsSettingsOpen(false);
      } else if (current.isDetailModalOpen) {
        setPushedHistoryDepth(getPushedHistoryDepth() - 1);
        setIsDetailModalOpen(false);
        setSelectedLecture(null);
      } else if (current.isBatchModalOpen) {
        setPushedHistoryDepth(getPushedHistoryDepth() - 1);
        setIsBatchModalOpen(false);
        setBatchItems([]);
        setBatchParseMeta(null);
      } else if (current.isVersionModalOpen) {
        setPushedHistoryDepth(getPushedHistoryDepth() - 1);
        setIsVersionModalOpen(false);
      } else if (current.isStatsModalOpen) {
        setPushedHistoryDepth(getPushedHistoryDepth() - 1);
        setIsStatsModalOpen(false);
      } else if (current.hasActiveSearch) {
        const isSearchInputFocused =
          document.activeElement instanceof HTMLElement &&
          document.activeElement.getAttribute("data-search-input") === "true";
        const justDismissedKeyboard = Date.now() - lastKeyboardDismissedAtRef.current < 350;

        // 스마트폰에서 가상 키보드가 올라와 있는 상태(검색창 포커스 중)로 아래 화살표(▽)를 눌렀을 때는 팝업창을 끄지 않고 키보드만 내림
        if (isKeyboardOpenRef.current || isSearchInputFocused || justDismissedKeyboard) {
          isKeyboardOpenRef.current = false;
          lastKeyboardDismissedAtRef.current = Date.now();
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          // 키보드가 내려간 뒤 진짜 뒤로가기(<) 버튼을 눌렀을 때 팝업이 꺼지고 일정표가 나오도록 히스토리 스택 유지
          window.history.pushState(
            { lectureCalendarModalDepth: getPushedHistoryDepth() },
            ""
          );
          return;
        }

        setPushedHistoryDepth(getPushedHistoryDepth() - 1);
        setSearchQuery("");
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      }
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // 📱 팝업창(모달)이 열려 있을 때 뒷배경 캘린더 스크롤을 완전히 잠가 팝업창과 캘린더의 스크롤을 분리
  const isAnyPopupModalOpen =
    activeModalCount > 0 ||
    isDetailModalOpen ||
    isBatchModalOpen ||
    isSettingsOpen ||
    isVersionModalOpen ||
    isStatsModalOpen ||
    isRecalculatePromptOpen;

  useEffect(() => {
    if (typeof window === "undefined" || !isAnyPopupModalOpen) return;

    const scrollY = window.scrollY;
    const htmlEl = document.documentElement;
    const bodyEl = document.body;

    const prevHtmlOverflow = htmlEl.style.overflow;
    const prevHtmlOverscroll = htmlEl.style.overscrollBehavior;
    const prevBodyOverflow = bodyEl.style.overflow;
    const prevBodyOverscroll = bodyEl.style.overscrollBehavior;
    const prevBodyPosition = bodyEl.style.position;
    const prevBodyTop = bodyEl.style.top;
    const prevBodyLeft = bodyEl.style.left;
    const prevBodyRight = bodyEl.style.right;
    const prevBodyWidth = bodyEl.style.width;

    htmlEl.style.overflow = "hidden";
    htmlEl.style.overscrollBehavior = "none";
    bodyEl.style.overflow = "hidden";
    bodyEl.style.overscrollBehavior = "none";
    bodyEl.style.position = "fixed";
    bodyEl.style.top = `-${scrollY}px`;
    bodyEl.style.left = "0";
    bodyEl.style.right = "0";
    bodyEl.style.width = "100%";

    return () => {
      htmlEl.style.overflow = prevHtmlOverflow;
      htmlEl.style.overscrollBehavior = prevHtmlOverscroll;
      bodyEl.style.overflow = prevBodyOverflow;
      bodyEl.style.overscrollBehavior = prevBodyOverscroll;
      bodyEl.style.position = prevBodyPosition;
      bodyEl.style.top = prevBodyTop;
      bodyEl.style.left = prevBodyLeft;
      bodyEl.style.right = prevBodyRight;
      bodyEl.style.width = prevBodyWidth;
      window.scrollTo(0, scrollY);
    };
  }, [isAnyPopupModalOpen]);

  // 사용자 기본 출발지 주소 (자택/연구실) 및 T맵/Gemini API 키
  const [originAddress, setOriginAddress] = useState<string>(DEFAULT_ORIGIN_ADDRESS);
  const originAddressRef = useRef<string>(originAddress);
  const [tmapApiKey, setTmapApiKey] = useState<string>("");
  const [geminiApiKey, setGeminiApiKey] = useState<string>("");

  // QR 코드를 통한 기기 간 설정 동기화 상태
  const [syncImportData, setSyncImportData] = useState<SyncImportData | null>(null);
  const [isSyncImportModalOpen, setIsSyncImportModalOpen] = useState(false);
  const isSyncImportModalOpenRef = useRef(false);
  isSyncImportModalOpenRef.current = isSyncImportModalOpen;
  const processedSyncHashRef = useRef<string>("");

  // 📱 QR 기기 동기화 성공 시 화면 중앙 플로팅 알림 상태
  const [syncCenterNotice, setSyncCenterNotice] = useState<string>("");
  const [isSyncCenterFading, setIsSyncCenterFading] = useState<boolean>(false);
  const syncCenterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncCenterFadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // URL 해시(#sync_config=...)를 통한 기기 간 QR 동기화 감지
  useEffect(() => {
    if (typeof window === "undefined") return;
    const checkHash = () => {
      try {
        const hash = window.location.hash;
        if (hash && hash.includes("sync_config=")) {
          const raw = hash.split("sync_config=")[1]?.split("&")[0];
          if (!raw) return;

          // 이미 이전에 처리(적용 또는 취소)된 동일한 해시인지 세션 및 메모리 확인
          let lastProcessed = "";
          try {
            lastProcessed = sessionStorage.getItem("lc_last_processed_sync_hash") || "";
          } catch {}

          if (raw === processedSyncHashRef.current || raw === lastProcessed) {
            cleanSyncUrlHash();
            return;
          }

          const data = parseQrSyncText(window.location.href);
          if (data && (data.originAddress || data.tmapApiKey || data.geminiApiKey)) {
            processedSyncHashRef.current = raw;
            setSyncImportData({
              originAddress: data.originAddress || "",
              tmapApiKey: data.tmapApiKey || "",
              geminiApiKey: data.geminiApiKey || "",
              arrivalBufferRules: data.arrivalBufferRules,
            });
            setIsSyncImportModalOpen(true);
          }
        }
      } catch (err) {
        console.error("QR 동기화 데이터 파싱 실패:", err);
      }
    };

    checkHash();
    window.addEventListener("hashchange", checkHash);
    return () => window.removeEventListener("hashchange", checkHash);
  }, []);

  // QR 동기화 데이터 이 기기에 적용
  const handleApplySyncData = (data: SyncImportData) => {
    cleanSyncUrlHash();
    if (processedSyncHashRef.current) {
      try {
        sessionStorage.setItem("lc_last_processed_sync_hash", processedSyncHashRef.current);
      } catch {}
    }

    if (data.originAddress) {
      setOriginAddress(data.originAddress);
      originAddressRef.current = data.originAddress;
      localStorage.setItem("user_origin_address", data.originAddress);
      localStorage.setItem("user_origin_address_base", data.originAddress);
    }
    if (data.tmapApiKey) {
      setTmapApiKey(data.tmapApiKey);
      localStorage.setItem(TMAP_API_KEY_STORAGE_KEY, data.tmapApiKey);
    }
    if (data.geminiApiKey) {
      const cleanGemini = normalizeGeminiApiKey(data.geminiApiKey);
      setGeminiApiKey(cleanGemini);
      localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, cleanGemini);
    }
    if (Array.isArray(data.arrivalBufferRules) && data.arrivalBufferRules.length > 0) {
      localStorage.setItem("user_arrival_buffer_rules", JSON.stringify(data.arrivalBufferRules));
    }

    fetch("/api/settings/user-config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        originAddress: data.originAddress || localStorage.getItem("user_origin_address_base") || originAddress,
        tmapApiKey: data.tmapApiKey || tmapApiKey,
        geminiApiKey: normalizeGeminiApiKey(data.geminiApiKey) || geminiApiKey,
        arrivalBufferRules: data.arrivalBufferRules || getSavedArrivalBufferRules(),
      }),
    }).catch(() => {});

    setIsSyncImportModalOpen(false);
    setSyncImportData(null);
    setIsSettingsOpen(false);
    setSettingsAlertMode(null);

    // 화면 중앙에 깔끔한 성공 알림 표시 후 부드럽게 페이드아웃
    if (syncCenterTimerRef.current) clearTimeout(syncCenterTimerRef.current);
    if (syncCenterFadeTimerRef.current) clearTimeout(syncCenterFadeTimerRef.current);
    setIsSyncCenterFading(false);
    setSyncCenterNotice("PC의 기본정보와 API 키가\n이 기기에 저장되었습니다!");

    syncCenterTimerRef.current = setTimeout(() => {
      setIsSyncCenterFading(true);
      syncCenterFadeTimerRef.current = setTimeout(() => {
        setSyncCenterNotice("");
        setIsSyncCenterFading(false);
      }, 350);
    }, 1800);
  };

  const handleCloseSyncImportModal = () => {
    cleanSyncUrlHash();
    if (processedSyncHashRef.current) {
      try {
        sessionStorage.setItem("lc_last_processed_sync_hash", processedSyncHashRef.current);
      } catch {}
    }
    setIsSyncImportModalOpen(false);
    setSyncImportData(null);
    setIsSettingsOpen(false);
    setSettingsAlertMode(null);
  };

  useEffect(() => {
    originAddressRef.current = originAddress;
  }, [originAddress]);

  // T맵 출발시간 일괄 계산 상태
  const [isBatchCalculatingTmap, setIsBatchCalculatingTmap] = useState(false);
  const cancelBatchTmapRef = useRef<boolean>(false);
  const [batchTmapProgress, setBatchTmapProgress] = useState<{
    current: number;
    total: number;
    statusText: string;
  }>({ current: 0, total: 0, statusText: "" });

  // 전체 일정 일괄 자동 파싱 상태
  const [isBatchParsing, setIsBatchParsing] = useState(false);

  const currentYM = getYearMonthString(currentDate);
  const latestYMRef = useRef<string>(currentYM);
  latestYMRef.current = currentYM;

  // 출발지 및 T맵/Gemini API 키 로컬 스토리지 불러오기 + PC/스마트폰 오늘 날짜 자동 동기화
  useEffect(() => {
    // 정적 빌드(SSR) 시점의 날짜와 실제 접속 날짜가 다를 수 있으므로 날짜 문자열이 다를 때만 KST 오늘 날짜로 갱신 (마운트 시 불필요한 중복 동기화 방지)
    const nowKst = getKstNow();
    const nowKstStr = getKstDateString(nowKst);
    if (getKstDateString(currentDate) !== nowKstStr) {
      setCurrentDate(nowKst);
    }
    lastKstDateStrRef.current = nowKstStr;

    // 자정이 지나거나 스마트폰/PC 앱이 백그라운드에서 깨어날 때 날짜가 바뀌었으면 자동으로 오늘 날짜로 이동
    const syncTodayIfDateRolledOver = () => {
      const latestStr = getKstDateString();
      if (latestStr !== lastKstDateStrRef.current) {
        lastKstDateStrRef.current = latestStr;
        setCurrentDate(getKstNow());

        // 오늘 하루만 적용되는 임시 출발지가 있었다면 다음 날 기본 출발지로 자동 복귀
        const tempDate = localStorage.getItem("user_origin_address_temp_date");
        if (tempDate && tempDate !== latestStr) {
          localStorage.removeItem("user_origin_address_temp");
          localStorage.removeItem("user_origin_address_temp_date");
          const baseOrigin =
            localStorage.getItem("user_origin_address_base") ||
            localStorage.getItem("user_origin_address") ||
            DEFAULT_ORIGIN_ADDRESS;
          setOriginAddress(baseOrigin);
        }
      }
    };
    const dateRolloverTimer = setInterval(syncTodayIfDateRolledOver, 30000);
    const handleVis = () => {
      if (document.visibilityState === "visible") {
        syncTodayIfDateRolledOver();
      }
    };
    window.addEventListener("focus", syncTodayIfDateRolledOver);
    document.addEventListener("visibilitychange", handleVis);

    const todayKst = getKstDateString();
    const savedTempDate = localStorage.getItem("user_origin_address_temp_date");
    const savedTempOrigin = localStorage.getItem("user_origin_address_temp");
    const savedBaseOrigin =
      localStorage.getItem("user_origin_address_base") ||
      localStorage.getItem("user_origin_address");

    let initialOrigin = DEFAULT_ORIGIN_ADDRESS;
    if (savedTempDate === todayKst && savedTempOrigin) {
      // 오늘 하루만 적용되는 현재위치 임시 출발지 활성화
      initialOrigin = savedTempOrigin;
    } else {
      if (savedTempDate && savedTempDate !== todayKst) {
        localStorage.removeItem("user_origin_address_temp");
        localStorage.removeItem("user_origin_address_temp_date");
      }
      initialOrigin =
        savedBaseOrigin && savedBaseOrigin !== "경기 수원시 팔달구 매산로 1"
          ? savedBaseOrigin
          : DEFAULT_ORIGIN_ADDRESS;
    }
    setOriginAddress(initialOrigin);
    if (!savedBaseOrigin || savedBaseOrigin === "경기 수원시 팔달구 매산로 1") {
      localStorage.setItem("user_origin_address", DEFAULT_ORIGIN_ADDRESS);
      localStorage.setItem("user_origin_address_base", DEFAULT_ORIGIN_ADDRESS);
    }

    const savedKey = localStorage.getItem(TMAP_API_KEY_STORAGE_KEY) || "";
    let initialTmapKey = savedKey.trim();
    if (initialTmapKey) {
      setTmapApiKey(initialTmapKey);
    }

    const savedGeminiKey = localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY);
    let initialGeminiKey = "";
    if (savedGeminiKey) {
      initialGeminiKey = normalizeGeminiApiKey(savedGeminiKey);
      setGeminiApiKey(initialGeminiKey);
      if (initialGeminiKey !== savedGeminiKey) {
        localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, initialGeminiKey);
      }
    }

    const savedMonthlyLectureOnly = localStorage.getItem("monthly_lecture_only");
    if (savedMonthlyLectureOnly === "true") {
      setMonthlyLectureOnly(true);
    }

    // 🔄 기존 로컬 스토리지의 구버전 AI 분류 캐시 제거, 과도한 버전 스냅샷 정리 및 모든 월(lecture_events_*) 등록 일정 일괄 소급 정제
    try {
      localStorage.removeItem("AI_LECTURE_CLASSIFICATION_CACHE");
      localStorage.removeItem("AI_LECTURE_CLASSIFICATION_CACHE_V2");
      localStorage.removeItem("AI_LECTURE_CLASSIFICATION_CACHE_V3");
      localStorage.removeItem("AI_LECTURE_CLASSIFICATION_CACHE_V4");
      pruneVersionSnapshots(8);

      const rawEntries: Array<{ key: string; raw: string }> = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith("lecture_events_")) {
          const raw = localStorage.getItem(key);
          if (raw) {
            rawEntries.push({ key, raw });
          }
        }
      }

      // 💡 먼저 비대해진 기존 월별 키들을 모두 비워 로컬 스토리지 여유 공간을 즉시 확보한 뒤, 해당 월 일정만 정제하여 재저장
      rawEntries.forEach(({ key }) => {
        try {
          localStorage.removeItem(key);
        } catch {
          // 무시
        }
      });

      for (const { key, raw } of rawEntries) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            const ymPrefix = key.replace("lecture_events_", "");
            const filteredByMonth = filterLecturesForMonth(parsed, ymPrefix);
            const retroSanitized = sanitizeLectures(filteredByMonth);
            safeSetLocalStorage(key, JSON.stringify(retroSanitized));
          }
        } catch {
          // 개별 키 파싱 오류 무시
        }
      }
    } catch (e) {
      console.warn("기존 등록 일정 로컬 스토리지 소급 정제 중 오류:", e);
    }

    return () => {
      clearInterval(dateRolloverTimer);
      window.removeEventListener("focus", syncTodayIfDateRolledOver);
      document.removeEventListener("visibilitychange", handleVis);
    };
  }, []);

  // 🔐 구글 로그인 완료 시 사용자별 기본정보 및 3일 API 무료 체험 상태 동기화
  // - 처음 로그인한 사용자: '사용자 기본정보'(출발지 주소, 티맵API, 제미나이API 3일 무료 사용 안내) 알림 모달 자동 표시
  // - 3일 경과 후 API 키 만료 사용자: 3일 무료 사용 기간 만료 알림 모달 자동 표시
  useEffect(() => {
    if (status !== "authenticated" || !session?.user?.email) {
      if (status === "unauthenticated") {
        checkedAuthEmailRef.current = "";
        setTrialStatus(null);
      }
      return;
    }

    const currentEmail = session.user.email.toLowerCase().trim();
    if (checkedAuthEmailRef.current === currentEmail) return;
    checkedAuthEmailRef.current = currentEmail;

    const todayKst = getKstDateString();
    const prevSavedEmail = (localStorage.getItem("lc_active_user_email") || "").toLowerCase().trim();
    const isAccountSwitched = Boolean(prevSavedEmail && prevSavedEmail !== currentEmail);

    if (isAccountSwitched) {
      localStorage.removeItem("user_origin_address");
      localStorage.removeItem("user_origin_address_base");
      localStorage.removeItem("user_origin_address_temp");
      localStorage.removeItem("user_origin_address_temp_date");
      localStorage.removeItem(TMAP_API_KEY_STORAGE_KEY);
      localStorage.removeItem(GEMINI_API_KEY_STORAGE_KEY);
      // 마스터 계정(mr7035@gmail.com)이 아닌 다른 계정으로 전환 시 이전 세션의 전역 색상 라벨 캐시 격리
      if (currentEmail !== "mr7035@gmail.com") {
        localStorage.removeItem("google_calendar_color_labels");
        localStorage.removeItem("google_calendar_color_labels_user_v2");
      }
    }
    localStorage.setItem("lc_active_user_email", currentEmail);

    fetch("/api/settings/user-config", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (!data?.success || !data?.authenticated) return;

        if (data.trialStatus) {
          setTrialStatus(data.trialStatus);
        }

        const fileCfg = data.config || {};
        const fileOrigin = (fileCfg.originAddress || "").trim();
        const fileTempOrigin = (fileCfg.tempOriginAddress || "").trim();
        const fileTempDate = (fileCfg.tempOriginDate || "").trim();
        const fileTmap = (fileCfg.tmapApiKey || "").trim();
        const fileGemini = normalizeGeminiApiKey(fileCfg.geminiApiKey || "");

        const localOrigin = (
          localStorage.getItem("user_origin_address_base") ||
          localStorage.getItem("user_origin_address") ||
          ""
        ).trim();
        const localTmap = (localStorage.getItem(TMAP_API_KEY_STORAGE_KEY) || "").trim();
        const localGemini = normalizeGeminiApiKey(
          localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY) || ""
        );
        const hasPendingQrSync = Boolean(
          isSyncImportModalOpenRef.current ||
          (typeof window !== "undefined" && window.location.hash.includes("sync_config="))
        );

        const reconciled = reconcileUserConfigSync({
          needsOnboarding: Boolean(data.needsOnboarding),
          needsExpiredAlert: Boolean(data.needsExpiredAlert),
          hasPendingQrSync,
          isAccountSwitched,
          defaultOriginAddress: DEFAULT_ORIGIN_ADDRESS,
          local: {
            originAddress: localOrigin,
            tmapApiKey: localTmap,
            geminiApiKey: localGemini,
          },
          server: {
            originAddress: fileOrigin,
            tmapApiKey: fileTmap,
            geminiApiKey: fileGemini,
          },
        });

        // QR 동기화 팝업이 열려 있거나 URL 해시(#sync_config) 처리 대기 중이면 온보딩/초기화로 덮어쓰지 않음
        if (hasPendingQrSync) {
          return;
        }

        // 1. 처음 구글로 로그인한 사용자(로컬 설정도 없는 경우)만 온보딩 모달 표시
        if (reconciled.shouldShowOnboarding) {
          if (reconciled.shouldClearLocal) {
            setOriginAddress("");
            originAddressRef.current = DEFAULT_ORIGIN_ADDRESS;
            setTmapApiKey("");
            setGeminiApiKey("");
            localStorage.removeItem("user_origin_address");
            localStorage.removeItem("user_origin_address_base");
            localStorage.removeItem(TMAP_API_KEY_STORAGE_KEY);
            localStorage.removeItem(GEMINI_API_KEY_STORAGE_KEY);
          }

          setSettingsAlertMode("onboarding");
          pushModalHistoryStep();
          setIsSettingsOpen(true);
          return;
        }

        // 2. 서버리스 Cold Start 등으로 서버가 비어있지만 기기 로컬에 유효한 설정이 있으면 보존 후 서버에 백필
        if (reconciled.shouldBackfillServerFromLocal) {
          fetch("/api/settings/user-config", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              originAddress: fileOrigin || (localOrigin !== DEFAULT_ORIGIN_ADDRESS ? localOrigin : ""),
              tmapApiKey: fileTmap || localTmap,
              geminiApiKey: fileGemini || localGemini,
              arrivalBufferRules: getSavedArrivalBufferRules(),
            }),
          }).catch(() => {});
        }

        // 2. 기존 등록된 출발지 주소 및 본인 API 키 상태 반영
        const serverHasTodayTemp = Boolean(fileTempDate === todayKst && fileTempOrigin);
        if (serverHasTodayTemp) {
          setOriginAddress(fileTempOrigin);
          originAddressRef.current = fileTempOrigin;
          localStorage.setItem("user_origin_address_temp", fileTempOrigin);
          localStorage.setItem("user_origin_address_temp_date", todayKst);
          if (fileOrigin) {
            localStorage.setItem("user_origin_address_base", fileOrigin);
          }
        } else if (reconciled.effectiveOrigin) {
          setOriginAddress(reconciled.effectiveOrigin);
          originAddressRef.current = reconciled.effectiveOrigin;
          localStorage.setItem("user_origin_address", reconciled.effectiveOrigin);
          localStorage.setItem("user_origin_address_base", reconciled.effectiveOrigin);
        }

        if (reconciled.effectiveTmapKey !== null) {
          setTmapApiKey(reconciled.effectiveTmapKey);
          if (reconciled.effectiveTmapKey) {
            localStorage.setItem(TMAP_API_KEY_STORAGE_KEY, reconciled.effectiveTmapKey);
          } else {
            localStorage.removeItem(TMAP_API_KEY_STORAGE_KEY);
          }
        }

        if (reconciled.effectiveGeminiKey !== null) {
          setGeminiApiKey(reconciled.effectiveGeminiKey);
          if (reconciled.effectiveGeminiKey) {
            localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, reconciled.effectiveGeminiKey);
          } else {
            localStorage.removeItem(GEMINI_API_KEY_STORAGE_KEY);
          }
        }

        if (Array.isArray(fileCfg.arrivalBufferRules) && fileCfg.arrivalBufferRules.length > 0) {
          localStorage.setItem("user_arrival_buffer_rules", JSON.stringify(fileCfg.arrivalBufferRules));
        }

        // 4. 3일 무료 체험 기간이 만료된 경우 만료 알림 모달 표시
        if (reconciled.shouldShowExpiredAlert) {
          const alertShownKey = `lc_expired_alert_shown_${currentEmail}_${todayKst}`;
          if (!sessionStorage.getItem(alertShownKey)) {
            sessionStorage.setItem(alertShownKey, "1");
            setSettingsAlertMode("expired");
            pushModalHistoryStep();
            setIsSettingsOpen(true);
          }
        }
      })
      .catch((err) => {
        console.warn("사용자 기본정보 동기화 생략:", err);
      });
  }, [status, session?.user?.email]);

  const handleToggleMonthlyLectureOnly = (checked: boolean) => {
    setMonthlyLectureOnly(checked);
    localStorage.setItem("monthly_lecture_only", String(checked));
  };

  const handleSaveOriginAddress = (
    baseAddr: string,
    tempAddr: string = "",
    isTodayOnly: boolean = false,
    newTmapKey?: string,
    newGeminiKey?: string,
    explicitDeleteGemini?: boolean
  ) => {
    const finalBaseAddr = baseAddr.trim() || DEFAULT_ORIGIN_ADDRESS;
    const finalTempAddr = tempAddr.trim();
    // 활성 출발지 결정: 오늘 하루 적용이 켜져 있고 임시 주소가 있으면 임시 주소, 아니면 기본 주소
    const effectiveActiveOrigin = isTodayOnly && finalTempAddr ? finalTempAddr : finalBaseAddr;
    const oldActiveOrigin = (originAddress || "").trim() || DEFAULT_ORIGIN_ADDRESS;
    originAddressRef.current = effectiveActiveOrigin;
    setOriginAddress(effectiveActiveOrigin);
    const todayStr = getKstDateString();

    // 이전 로컬스토리지의 임시주소 상태 및 기본주소 비교
    const oldTempOrigin = (localStorage.getItem("user_origin_address_temp") || "").trim();
    const oldTempDate = (localStorage.getItem("user_origin_address_temp_date") || "").trim();
    const wasTempActive = Boolean(oldTempDate === todayStr && oldTempOrigin);
    const oldBaseOrigin = (localStorage.getItem("user_origin_address_base") || localStorage.getItem("user_origin_address") || "").trim() || DEFAULT_ORIGIN_ADDRESS;

    // 변경 감지 조건:
    // 1) 활성 출발지가 이전과 달라졌거나
    // 2) 오늘 하루 임시 모드가 켜져 있는 상태로 저장했거나 (사용자가 임시 출발지를 적용했으므로 재계산 의도 명확)
    // 3) 오늘 하루 임시 모드가 해제되었거나
    // 4) 기본 출발지가 변경되었거나
    const isAddressChanged =
      effectiveActiveOrigin !== oldActiveOrigin ||
      Boolean(isTodayOnly && finalTempAddr) ||
      (wasTempActive && (!isTodayOnly || !finalTempAddr)) ||
      finalBaseAddr !== oldBaseOrigin;

    const finalTmapKey = newTmapKey !== undefined ? newTmapKey.trim() : tmapApiKey;
    if (newTmapKey !== undefined) {
      setTmapApiKey(finalTmapKey);
      if (finalTmapKey) {
        localStorage.setItem(TMAP_API_KEY_STORAGE_KEY, finalTmapKey);
      } else {
        localStorage.removeItem(TMAP_API_KEY_STORAGE_KEY);
      }
    }

    // 만약 사용자가 명시적으로 삭제한 것이 아니고, 입력값이 비어있다면 기존 geminiApiKey 보존
    let finalGeminiKey = geminiApiKey;
    if (newGeminiKey !== undefined) {
      const normalized = normalizeGeminiApiKey(newGeminiKey);
      if (normalized) {
        finalGeminiKey = normalized;
      } else if (explicitDeleteGemini) {
        finalGeminiKey = "";
      }
      setGeminiApiKey(finalGeminiKey);
      if (finalGeminiKey) {
        localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, finalGeminiKey);
      } else if (explicitDeleteGemini) {
        localStorage.removeItem(GEMINI_API_KEY_STORAGE_KEY);
      }
    }

    // 1. 로컬 스토리지에 기본 주소 영구 기록
    localStorage.setItem("user_origin_address_base", finalBaseAddr);
    localStorage.setItem("user_origin_address", finalBaseAddr);

    if (isTodayOnly && finalTempAddr) {
      // 📍 오늘 하루만 적용되는 임시 출발지 활성화: 로컬스토리지에 임시 주소 및 날짜 저장
      localStorage.setItem("user_origin_address_temp", finalTempAddr);
      localStorage.setItem("user_origin_address_temp_date", todayStr);
    } else {
      // 임시 출발지 해제: 로컬스토리지 정리
      localStorage.removeItem("user_origin_address_temp");
      localStorage.removeItem("user_origin_address_temp_date");
    }

    // 2. Vercel 서버에도 기본 출발지와 함께 임시 출발지(있는 경우)를 함께 영구 저장!
    fetch("/api/settings/user-config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        originAddress: finalBaseAddr,
        tempOriginAddress: isTodayOnly && finalTempAddr ? finalTempAddr : "",
        tempOriginDate: isTodayOnly && finalTempAddr ? todayStr : "",
        tmapApiKey: finalTmapKey,
        geminiApiKey: finalGeminiKey,
        explicitDeleteGemini: Boolean(explicitDeleteGemini),
        arrivalBufferRules: getSavedArrivalBufferRules(),
      }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (data?.trialStatus) {
          setTrialStatus(data.trialStatus);
        }
      })
      .catch((err) => console.warn("사용자 설정 저장 실패:", err));

    // 설정 변경 시 최신 자동 삭제 규칙을 즉시 반영하여 일정 목록 갱신
    if (lecturesRef.current && lecturesRef.current.length > 0) {
      saveToLocal(lecturesRef.current);
    }

    // 설정 모달을 닫음과 동시에 재계산 모달로 바통 터치 (openModalCount가 유지되어 브라우저 popstate 충돌 원천 방지)
    setSettingsAlertMode(null);
    setIsSettingsOpen(false);

    // 출발지 주소가 변경(또는 임시출발지 지정)된 채로 '저장'됐다면 재계산 팝업 모달 즉시 표시
    if (isAddressChanged) {
      setNewOriginForRecalc(effectiveActiveOrigin);
      setIsRecalculatePromptOpen(true);
    }
  };

  /**
   * 특정 강의 일정과 연관된 출발/이동 일정인지 판별하는 헬퍼
   */
  const isRelatedTravelEvent = (
    it: LectureItem,
    targetLecture: LectureItem,
    customLectureIds?: Set<string>
  ): boolean => {
    const validIds =
      customLectureIds ||
      new Set(
        (lecturesRef.current || [])
          .filter((l) => l.isLecture && !l.isTravelItem)
          .map((l) => l.id)
      );
    return isRelatedTravelEventCommon(it, targetLecture, validIds);
  };

  // 잘못 지정된 과거의 isTravelItem 오탐지 플래그 및 억지로 채워진 기관명/기관주소를 정상화하고,
  // '(피클)' 일정을 제거하며, [자동 파싱]을 수동으로 누르지 않아도 모든 일정(기관명, 강의장소 실내 추출, 주소 분리 등)에
  // 최신 정제 로직을 일괄 적용하고, 모든 '강의ON' 일정에 출발일정이 무조건 존재하도록 보장
  const sanitizeLectures = (items: LectureItem[]): LectureItem[] => {
    const cleanedBase = (items || [])
      .filter((it) => {
        const s = (it?.summary || "").trim();
        return s !== "(피클)" && !s.includes("(피클)");
      })
      .map((it) => {
        const s = (it.summary || "").trim();
        const travelCombinedDesc = [it.rawDescription, it.notes].filter(Boolean).join("\n");
        const isActualTravel =
          Boolean(it.isTravelItem) ||
          (it.id || "").startsWith("travel_") ||
          checkIfTravelEvent(s, travelCombinedDesc);

        // 💡 출발/이동 일정인 경우: 일반 강의 파싱(parseLectureText)을 건너뛰어 기관명, 방문장소 등이 잘못 채워지는 현상을 원천 방지하고
        //    제목(summary) 및 메모(notes)의 출발/도착 시각을 항상 한국 표준시(KST) 24시간제(HH:mm)로 정규화
        if (isActualTravel) {
          const canonicalSummary =
            it.startDateTime && it.endDateTime
              ? formatTravelSummary(it.startDateTime, it.endDateTime)
              : it.summary;
          const depStr = it.startDateTime ? format24HourTime(it.startDateTime) : "";
          const arrStr = it.endDateTime ? format24HourTime(it.endDateTime) : "";
          let normalizedNotes = cleanHtmlToPlainText(it.notes || it.rawDescription || "");
          if (depStr && arrStr && normalizedNotes) {
            normalizedNotes = normalizedNotes
              .replace(/출발\s*:\s*\d{2}:\d{2}/, `출발: ${depStr}`)
              .replace(/도착\s*:\s*\d{2}:\d{2}/, `도착: ${arrStr}`);
          }
          return {
            ...it,
            summary: canonicalSummary,
            organization: "",
            visitLocation: "",
            lectureLocation: "",
            targetAgeOrGrade: "",
            targetHeadcount: "",
            fee: 0,
            isLecture: false,
            isTravelItem: true,
            notes: normalizedNotes,
            calendarDefaultBg: "#4b8ffe",
          };
        }

        // 1. 강의장소는 도로명 주소가 아닌 실내 공간(시청각실, 몇학년 몇반 교실, 강당 등)만 정제 추출
        const cleanedLectureLoc = cleanLectureRoomField(it.lectureLocation || "");
        const cleanedVisitLoc = cleanLectureRoomField(it.visitLocation || "");

        // 2. 만약 강의장소/방문장소/원본위치에 도로명/지번 주소가 섞여있고 orgAddress가 비어있다면 주소 자동 구출
        let resolvedOrgAddr = (it.orgAddress || "").trim();
        if (!isLikelyAddress(resolvedOrgAddr)) {
          resolvedOrgAddr = "";
        }
        if (!resolvedOrgAddr) {
          const locCombined = `${it.lectureLocation || ""} ${it.visitLocation || ""} ${it.rawLocation || ""}`;
          const addrMatch = locCombined.match(KOREAN_ADDRESS_REGEX);
          if (addrMatch && isLikelyAddress(addrMatch[0].trim())) {
            resolvedOrgAddr = addrMatch[0].trim();
          }
        }

        const cleanedOrgAddr = isLikelyAddress(resolvedOrgAddr)
          ? sanitizeAddressField(resolvedOrgAddr, cleanedLectureLoc, cleanedVisitLoc)
          : "";
        const rawOrg = (it.organization || "").trim();
        const sourceText = `${s} ${it.rawDescription || ""}`;
        const isForcedBogusOrg =
          Boolean(rawOrg) &&
          !sourceText.includes(rawOrg) &&
          !cleanedOrgAddr &&
          Boolean(it.orgAddress && it.orgAddress.includes(rawOrg));
        const isInvalidOrg = Boolean(rawOrg) && !isValidOrganizationName(rawOrg);

        // 3. 원문(rawDescription / summary / rawLocation / notes)이 있을 때 11개 항목 자동 재파싱 (수동 [자동 파싱] 버튼과 동일)
        const combinedDesc = [it.rawDescription, it.notes].filter(Boolean).join("\n");
        const reparsed = (combinedDesc || s || it.rawLocation)
          ? parseLectureText({
              title: s,
              description: combinedDesc,
              location: it.rawLocation || cleanedOrgAddr || "",
            })
          : null;

        // 4. 기관명 결정: 잘못 파싱된 어미("매니저라고" 등), 수량 표현("2개기관" 등), 조작된 상호명이면 reparsed.organization 사용
        //    단축 명칭("쉼센터", "아청센터")은 정식 명칭으로 자동 치환
        const candidateOrg = (isForcedBogusOrg || isInvalidOrg)
          ? (reparsed?.organization || "")
          : (rawOrg || reparsed?.organization || "");
        const resolvedShortOrg = resolveShortLocationName(candidateOrg);
        const finalOrganization = isValidOrganizationName(resolvedShortOrg) ? resolvedShortOrg : "";

        // 5. 담당자 결정 ("매니저라고", "안녕하세", "자명" 등 오탐지 단어 배제)
        const rawContact = (it.contactPerson || "").trim();
        const isInvalidContact =
          !rawContact ||
          !isValidContactPerson(rawContact) ||
          ["안녕하세", "안녕하세요", "선생님", "담당자", "감사합니", "감사합니다", "괜찮으신", "성함", "성명", "이름", "매니저라고", "자명"].includes(
            rawContact
          );
        const resolvedContact = isInvalidContact ? (reparsed?.contactPerson || "") : rawContact;

        // 6. 실내 강의장소 및 주소 최종 결정
        const reparsedLectureLoc = cleanLectureRoomField(reparsed?.lectureLocation || "");
        const finalLectureLoc =
          cleanedLectureLoc === "교실" && reparsedLectureLoc
            ? reparsedLectureLoc
            : cleanedLectureLoc || reparsedLectureLoc || "";
        const finalVisitLoc = cleanedVisitLoc || cleanLectureRoomField(reparsed?.visitLocation || "") || "";
        const reparsedOrgAddr = (reparsed?.orgAddress && isLikelyAddress(reparsed.orgAddress)) ? reparsed.orgAddress : "";
        const finalOrgAddr = cleanedOrgAddr || reparsedOrgAddr || "";
        const finalContactPhone1 = it.contactPhone1 || reparsed?.contactPhone1 || "";
        const finalFee = (typeof it.fee === "number" && it.fee > 0) ? it.fee : (reparsed?.fee || 0);

        // 7. 강의 일정 판정 기준(docs/강의 판정기준.txt) 적용:
        //    - 건강/생활 루틴, 개발 업무, 강의 사후 사진/자료정리, 이동 블록, 단순 식사/통화/민원/메모, 비강의 색상(ToDo 회색 등)은 비강의(false)로 분류
        //    - 제목이나 메모(도로명 주소 + 담당자 연락처 + 강의 장소 등)에 출강 현장 정보가 있으면 강의(true)로 판정
        const isExcluded = checkIfExcludedNonLectureEvent(s, it.rawDescription || "");
        const eligibleColor = isEligibleLectureColor(it.googleColorId);
        const evaluatedIsLec = checkIfLectureEvent(
          s,
          it.rawDescription || "",
          finalFee,
          finalOrganization,
          {
            orgAddress: finalOrgAddr,
            contactPerson: resolvedContact,
            contactPhone1: finalContactPhone1,
            lectureLocation: finalLectureLoc,
            visitLocation: finalVisitLoc,
            parking: it.parking || reparsed?.parking || "",
            googleColorId: it.googleColorId,
          }
        );

        const rawLocText = (it.rawLocation !== undefined ? it.rawLocation : finalOrgAddr).trim();
        const cleanedRawLocation =
          rawLocText && !isLikelyAddress(rawLocText) && !isValidOrganizationName(rawLocText)
            ? ""
            : rawLocText;
        let cleanedRawDesc = it.rawDescription !== undefined ? it.rawDescription : (it.notes || "");
        if (isInvalidOrg && rawOrg && cleanedRawDesc) {
          cleanedRawDesc = cleanedRawDesc
            .split(/\r?\n/)
            .filter((line) => line.trim() !== rawOrg)
            .join("\n")
            .trim();
        }

        const structuredDesc = parseStructuredLectureSections(cleanedRawDesc);

        // 💡 이미 등록된 일정도 최신 분류 기준 및 기관명 정제를 소급 적용:
        // 명백한 비강의 제외 대상(사후 사진정리/개발/루틴 등)이면 무조건 비강의(false)로 정정하고,
        // 사용자가 수동으로 강의 여부를 지정하지 않은 경우(!it.manualLectureOverride)에 한해,
        // 과거 약칭 파싱 누락(예: '상촌중S' 등)으로 1. 기관명이 비어 있던 일정이 유효 기관명으로 복구된 경우 강의ON으로 자동 복원!
        const wasMissingStructuredOrg =
          !rawOrg || (structuredDesc?.isStructured && !structuredDesc.organization);
        const isRecoveredSchoolOrg =
          !it.manualLectureOverride &&
          wasMissingStructuredOrg &&
          Boolean(finalOrganization) &&
          evaluatedIsLec &&
          eligibleColor &&
          !isExcluded;
        const effectiveManualOverride = isRecoveredSchoolOrg
          ? undefined
          : it.manualLectureOverride !== undefined
            ? Boolean(it.manualLectureOverride)
            : undefined;
        // 이동/출발 일정(🚗)은 비강의 유지. 그 외에는 사용자의 수동 지정(manualLectureOverride)을 최우선으로 반영하고,
        // 수동 지정이 없는 경우에만 비강의 제외 키워드(isExcluded) 및 색상 기준(eligibleColor)을 적용
        const resolvedIsLecture = isActualTravel
          ? false
          : effectiveManualOverride !== undefined
            ? Boolean(it.isLecture)
            : isExcluded || !eligibleColor
              ? false
              : evaluatedIsLec;
        const existingNotesOnly = structuredDesc?.isStructured
          ? structuredDesc.notes
          : parseStructuredLectureSections(it.notes)?.notes ?? it.notes;
        const plainGeneralRawDesc = structuredDesc?.isStructured
          ? (structuredDesc.notes || "")
          : cleanedRawDesc;
        const resolvedNotes = resolvedIsLecture
          ? structuredDesc?.isStructured
            ? structuredDesc.notes
            : mergeNotesWithReparsed(existingNotesOnly, reparsed?.notes, it.parking, it.supplies, finalLectureLoc)
          : plainGeneralRawDesc || cleanHtmlToPlainText(existingNotesOnly || "");
        const finalContactPhone2 = it.contactPhone2 || reparsed?.contactPhone2 || "";

        const effectiveOrg = structuredDesc?.isStructured ? (structuredDesc.organization || finalOrganization) : finalOrganization;
        const effectiveOrgAddr = structuredDesc?.isStructured ? (structuredDesc.orgAddress || finalOrgAddr) : finalOrgAddr;
        const effectiveContact = structuredDesc?.isStructured ? (structuredDesc.contactPerson || resolvedContact) : resolvedContact;
        const effectivePhone1 = structuredDesc?.isStructured ? (structuredDesc.contactPhone1 || finalContactPhone1) : finalContactPhone1;
        const effectivePhone2 = structuredDesc?.isStructured ? (structuredDesc.contactPhone2 || finalContactPhone2) : finalContactPhone2;
        const effectiveVisitLoc = structuredDesc?.isStructured ? (structuredDesc.visitLocation || finalVisitLoc) : finalVisitLoc;
        const effectiveLectureLoc = structuredDesc?.isStructured ? (structuredDesc.lectureLocation || finalLectureLoc) : finalLectureLoc;

        let recoveredRollbackPaid = false;
        if (
          it.id === "65h36p1jchhjcbb66so30b9k74o62b9p6dhjcbb5c8p6ac1k68rj2dhpc8" &&
          !it.isPaid &&
          typeof window !== "undefined" &&
          localStorage.getItem("LECTURE_PAYMENT_ROLLBACK_RECOVERED_V1") !== "true"
        ) {
          recoveredRollbackPaid = true;
          try {
            localStorage.setItem("LECTURE_PAYMENT_ROLLBACK_RECOVERED_V1", "true");
          } catch {}
        }

        const resolvedIsPaid = Boolean(it.isPaid || structuredDesc?.isPaid || recoveredRollbackPaid);
        const resolvedPaidDate = resolvedIsPaid
          ? (it.paidDate || structuredDesc?.paidDate || (recoveredRollbackPaid ? "2026-11-05" : ""))
          : "";

        const formattedRawDescription = resolvedIsLecture
          ? formatStructuredLectureText({
              organization: effectiveOrg,
              orgAddress: effectiveOrgAddr,
              contactPerson: effectiveContact,
              contactPhone1: effectivePhone1,
              contactPhone2: effectivePhone2,
              visitLocation: effectiveVisitLoc,
              lectureLocation: effectiveLectureLoc,
              notes: resolvedNotes,
              fee: finalFee,
              isPaid: resolvedIsPaid,
              paidDate: resolvedPaidDate,
            })
          : plainGeneralRawDesc;

        const autoCompleted =
          Boolean(it.isCompleted) ||
          (resolvedIsLecture && isLectureTimePassed(it, new Date(), "end"));

        return {
          ...it,
          ...(recoveredRollbackPaid
            ? {
                updatedAt: new Date().toISOString(),
                pendingLocalSync: true,
              }
            : {}),
          isPaid: resolvedIsPaid,
          paidDate: resolvedPaidDate,
          rawLocation: cleanedRawLocation,
          rawDescription: formattedRawDescription,
          lectureTopic: resolvedIsLecture ? (it.lectureTopic || reparsed?.lectureTopic || "") : "",
          organization: resolvedIsLecture ? effectiveOrg : "",
          orgAddress: resolvedIsLecture ? effectiveOrgAddr : "",
          contactPerson: resolvedIsLecture ? effectiveContact : "",
          contactPhone1: resolvedIsLecture ? effectivePhone1 : "",
          contactPhone2: resolvedIsLecture ? effectivePhone2 : "",
          visitLocation: resolvedIsLecture ? effectiveVisitLoc : "",
          lectureLocation: resolvedIsLecture ? effectiveLectureLoc : "",
          targetAgeOrGrade: resolvedIsLecture ? (it.targetAgeOrGrade || reparsed?.targetAgeOrGrade || "") : "",
          targetHeadcount: resolvedIsLecture ? (it.targetHeadcount || reparsed?.targetHeadcount || "") : "",
          fee: resolvedIsLecture ? finalFee : 0,
          notes: resolvedNotes,
          isCompleted: autoCompleted,
          isLecture: resolvedIsLecture,
          manualLectureOverride: effectiveManualOverride,
          isTravelItem: isActualTravel,
          hasTravelEvent: it.hasTravelEvent !== undefined ? Boolean(it.hasTravelEvent) : resolvedIsLecture,
          calendarDefaultBg: "#4b8ffe",
          pendingLocalSync: (it as any).pendingLocalSync,
        };
      });

    // 0단계: 이미 등록된 일정들이 겹치거나 연속되더라도 기존 일정을 임의로 병합·삭제하지 않고 둘 다 그대로 보존
    const consolidatedBase = cleanedBase;

    // 1단계: 유효 강의 목록 먼저 식별 (지난 강의 판별에 활용)
    const validLectures = consolidatedBase.filter((it) => it.isLecture && !it.isTravelItem);
    const validLectureIds = new Set(validLectures.map((l) => l.id));

    const autoDeletePassedTravel = getSavedAutoDeletePassedTravel();
    const now = new Date();

    // 실제 구글 캘린더에 등록된 출발 일정이 존재하는 강의 ID 집합 (임시 travel_ 플레이스홀더 중복 방지용)
    const lecturesWithRealGoogleTravel = new Set<string>();
    consolidatedBase.forEach((it) => {
      if (it.id && !it.id.startsWith("travel_") && !it.id.startsWith("local_")) {
        const s = (it.summary || "").trim();
        const isTravel = Boolean(it.isTravelItem) || s.startsWith("🚗") || s.startsWith("[출발]");
        if (isTravel) {
          const matched = validLectures.find((lec) => isRelatedTravelEvent(it, lec, validLectureIds));
          if (matched) {
            lecturesWithRealGoogleTravel.add(matched.id);
          }
        }
      }
    });

    // 동일 ID 중복 방지 및 지난 강의의 출발 일정 자동 제거
    // 💡 최종 수정한 일정의 위치에 과거에 등록한 일정이 겹친다고 해도 둘 중 하나를 삭제하지 않고 둘 다 유지!
    const seenItemIds = new Set<string>();
    const deduplicatedBase = consolidatedBase.filter((it) => {
      if (it.id) {
        if (seenItemIds.has(it.id)) return false;
        seenItemIds.add(it.id);
      }

      const s = (it.summary || "").trim();
      const isActualTravel =
        Boolean(it.isTravelItem) ||
        s.startsWith("🚗") ||
        s.startsWith("[출발]") ||
        (it.id || "").startsWith("travel_");

      if (!isActualTravel) return true;

      const matchedLecture = validLectures.find((lec) => isRelatedTravelEvent(it, lec, validLectureIds));

      // 아직 구글에 저장되지 않은 임시(travel_) 배지인데 이미 실제 구글 출발 일정이 존재한다면 임시 배지만 화면에서 정리
      if ((it.id || "").startsWith("travel_") && matchedLecture && lecturesWithRealGoogleTravel.has(matchedLecture.id)) {
        return false;
      }

      // 🚗 연관된 강의가 있는 출발 일정의 이동시간(종료시간)이 이미 지난 경우 자동 삭제 처리 (겹치는 일정이나 수동 등록 일정은 절대 삭제하지 않음)
      if (matchedLecture && autoDeletePassedTravel && isLectureTimePassed(it, now, "end")) {
        if (it.id && !it.id.startsWith("travel_") && !it.id.startsWith("local_")) {
          fetch(`/api/calendar/events?id=${encodeURIComponent(it.id)}`, {
            method: "DELETE",
          }).catch((err) => console.warn("지난 출발일정 구글 캘린더 삭제 실패:", err));
        }
        return false;
      }

      return true;
    });

    // 2단계: 최신 deduplicatedBase 기반 유효 강의 목록 재확인
    const activeValidLectures = deduplicatedBase.filter((it) => it.isLecture && !it.isTravelItem);
    const activeValidLectureIds = new Set(activeValidLectures.map((l) => l.id));

    // 3단계: 강의ON(isLecture === true)인 모든 일정에 대해 출발 일정이 누락되어 있으면 신규 생성하여 무조건 표시되도록 보장
    // (단, 강의가 이미 시작되었거나 생성할 이동 일정의 종료시간이 이미 지난 경우, 또는 사용자가 출발일정을 직접 삭제해 hasTravelEvent === false인 경우는 신규 생성 대상에서 제외!)
    const autoGeneratedTravels: LectureItem[] = [];
    const savedRules = getSavedArrivalBufferRules();
    activeValidLectures.forEach((it) => {
      if (it.hasTravelEvent === false) {
        return;
      }
      if (autoDeletePassedTravel && isLectureTimePassed(it, now, "start")) {
        return;
      }
      const hasTravel =
        deduplicatedBase.some((other) => isRelatedTravelEvent(other, it, activeValidLectureIds)) ||
        autoGeneratedTravels.some((other) => isRelatedTravelEvent(other, it, activeValidLectureIds));
      if (!hasTravel) {
        const { originAddress: effectiveOrigin } = getEffectiveOriginForLecture(
          it,
          deduplicatedBase,
          originAddress
        );
        const candidateTravel = createTravelScheduleItem(it, effectiveOrigin, savedRules);
        if (autoDeletePassedTravel && isLectureTimePassed(candidateTravel, now, "end")) {
          return;
        }
        autoGeneratedTravels.push(candidateTravel);
      }
    });

    // 4단계: 출발일정 배지가 있는 강의는 가장 최근에 수정된(최종 수정한) 출발일정의 소요시간·출발시각·도착시각을 본 강의 아이템에 동기화
    const syncedDeduplicatedBase = deduplicatedBase.map((it) => {
      if (!it.isLecture || it.isTravelItem) return it;
      const matchingTravels = deduplicatedBase
        .filter((other) => other.id !== it.id && isRelatedTravelEvent(other, it, activeValidLectureIds))
        .sort((a, b) => {
          const aUpdated = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
          const bUpdated = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
          return bUpdated - aUpdated;
        });
      const pairedTravel = matchingTravels[0];
      if (!pairedTravel) return it;

      let actualMinutes = pairedTravel.travelMinutes || it.travelMinutes || 45;
      if (pairedTravel.startDateTime && pairedTravel.endDateTime) {
        const diffMin = Math.round(
          (new Date(pairedTravel.endDateTime).getTime() -
            new Date(pairedTravel.startDateTime).getTime()) /
            60000
        );
        if (diffMin > 0 && diffMin <= 360) {
          actualMinutes = diffMin;
        }
      }
      return {
        ...it,
        travelMinutes: actualMinutes,
        departureTime: pairedTravel.startDateTime || it.departureTime,
        arrivalTargetTime: pairedTravel.endDateTime || it.arrivalTargetTime,
      };
    });

    return [...autoGeneratedTravels, ...syncedDeduplicatedBase];
  };

  // 양방향 일정 동기화 (강의 캘린더와 구글 캘린더 중 나중에 수정한 내용이 다른 캘린더로 상호 복사)
  // 💡 사용자가 연속해서 일정을 수정할 때 입력 튕김을 방지하기 위해, 모든 조작이 멈추고 10초 동안 유휴 상태일 때만 전체 동기화 실행
  const IDLE_SYNC_DELAY_MS = 10000;
  const PENDING_DELETE_IDS_STORAGE_KEY = "lecture_pending_delete_ids";
  const RECENTLY_DELETED_IDS_STORAGE_KEY = "lecture_recently_deleted_ids";
  const RECENT_DELETE_TTL_MS = 10 * 60 * 1000; // 삭제 완료 후 10분간 구글 서버 지연 응답으로 인한 좀비 부활 원천 차단

  const isSyncingInFlightRef = useRef<boolean>(false);
  const pendingSyncRef = useRef<boolean>(false);
  const upgradeToManualSyncRef = useRef<boolean>(false);
  const lastSyncCompletedAtRef = useRef<number>(0);
  const idleAutoSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasPendingScheduleIdleSyncRef = useRef<boolean>(false);
  const pendingDeleteIdsRef = useRef<Set<string>>(new Set());
  const recentlyDeletedIdsRef = useRef<Map<string, number>>(new Map());
  const inFlightDeleteMapRef = useRef<Map<string, Promise<boolean>>>(new Map());
  const inFlightPatchMapRef = useRef<Map<string, Promise<LectureItem | null>>>(new Map());
  const inFlightTravelSyncTimestampRef = useRef<number>(0);
  const fetchLecturesRef = useRef<(isManual?: boolean) => Promise<void>>(async () => {});

  // 로컬 스토리지에 삭제 대기 ID 및 최근 삭제 완료 ID 영구 보존 헬퍼 (새로고침/창 닫기 시에도 삭제 유실 및 부활 방지)
  const persistDeleteStateToStorage = () => {
    if (typeof window === "undefined") return;
    try {
      const pendingArr = Array.from(pendingDeleteIdsRef.current);
      if (pendingArr.length > 0) {
        localStorage.setItem(PENDING_DELETE_IDS_STORAGE_KEY, JSON.stringify(pendingArr));
      } else {
        localStorage.removeItem(PENDING_DELETE_IDS_STORAGE_KEY);
      }

      const now = Date.now();
      const recentObj: Record<string, number> = {};
      recentlyDeletedIdsRef.current.forEach((ts, id) => {
        if (now - ts < RECENT_DELETE_TTL_MS) {
          recentObj[id] = ts;
        } else {
          recentlyDeletedIdsRef.current.delete(id);
        }
      });
      if (Object.keys(recentObj).length > 0) {
        localStorage.setItem(RECENTLY_DELETED_IDS_STORAGE_KEY, JSON.stringify(recentObj));
      } else {
        localStorage.removeItem(RECENTLY_DELETED_IDS_STORAGE_KEY);
      }
    } catch {
      // 스토리지 접근 오류 무시
    }
  };

  const loadPersistedDeleteState = () => {
    if (typeof window === "undefined") return;
    try {
      const rawPending = localStorage.getItem(PENDING_DELETE_IDS_STORAGE_KEY);
      if (rawPending) {
        const parsed = JSON.parse(rawPending);
        if (Array.isArray(parsed)) {
          parsed.forEach((id) => {
            if (typeof id === "string" && id) pendingDeleteIdsRef.current.add(id);
          });
        }
      }
      const rawRecent = localStorage.getItem(RECENTLY_DELETED_IDS_STORAGE_KEY);
      if (rawRecent) {
        const parsed = JSON.parse(rawRecent);
        if (parsed && typeof parsed === "object") {
          const now = Date.now();
          Object.entries(parsed).forEach(([id, ts]) => {
            if (typeof ts === "number" && now - ts < RECENT_DELETE_TTL_MS) {
              recentlyDeletedIdsRef.current.set(id, ts);
            }
          });
        }
      }
    } catch {
      // 파싱 오류 무시
    }
  };

  // 해당 일정 ID가 삭제 대기 중이거나 최근 삭제 완료된 일정인지 판별 (조회 결과에서 부활 차단용)
  const isEventRecentlyDeletedOrPending = (id?: string): boolean => {
    if (!id) return false;
    if (pendingDeleteIdsRef.current.has(id)) return true;
    const deletedAt = recentlyDeletedIdsRef.current.get(id);
    if (deletedAt !== undefined) {
      if (Date.now() - deletedAt < RECENT_DELETE_TTL_MS) {
        return true;
      }
      recentlyDeletedIdsRef.current.delete(id);
    }
    return false;
  };

  // 되돌리기(Undo) 또는 버전 복원 시 삭제 블랙리스트에서 해제
  const unmarkDeletedEventIds = (ids: string[]) => {
    let changed = false;
    ids.forEach((id) => {
      if (!id) return;
      if (pendingDeleteIdsRef.current.delete(id)) changed = true;
      if (recentlyDeletedIdsRef.current.delete(id)) changed = true;
    });
    if (changed) {
      persistDeleteStateToStorage();
    }
  };

  // 화면 조작을 전혀 멈추지 않고(0ms 반응) 백그라운드에서 즉시 구글 캘린더 단일 삭제를 실행하며, 완료 Promise를 추적
  const queueAndExecuteEventDelete = (rawIds: string[]): Promise<boolean>[] => {
    const validIds = rawIds.filter(
      (id) =>
        Boolean(id) &&
        !id.startsWith("travel_") &&
        !id.startsWith("local_") &&
        !id.startsWith("new_") &&
        !id.startsWith("lec_")
    );
    if (validIds.length === 0) return [];

    const now = Date.now();
    validIds.forEach((id) => {
      pendingDeleteIdsRef.current.add(id);
      recentlyDeletedIdsRef.current.set(id, now);
    });
    persistDeleteStateToStorage();

    const promises: Promise<boolean>[] = [];
    for (const delId of validIds) {
      const existingPromise = inFlightDeleteMapRef.current.get(delId);
      if (existingPromise) {
        promises.push(existingPromise);
        continue;
      }

      const delPromise = (async () => {
        try {
          const res = await fetch(`/api/calendar/events?id=${encodeURIComponent(delId)}`, {
            method: "DELETE",
          });
          const data = await res.json().catch(() => null);
          if (res.ok && data && data.success !== false && !data.isMock) {
            pendingDeleteIdsRef.current.delete(delId);
            persistDeleteStateToStorage();
            return true;
          }
          return false;
        } catch (err) {
          console.warn("구글 캘린더 백그라운드 일정 삭제 실패 (다음 동기화 시 재시도):", err);
          return false;
        } finally {
          inFlightDeleteMapRef.current.delete(delId);
        }
      })();

      inFlightDeleteMapRef.current.set(delId, delPromise);
      promises.push(delPromise);
    }

    return promises;
  };

  // 화면 조작을 전혀 멈추지 않고(0ms 반응) 백그라운드에서 즉시 구글 캘린더 수정/이동(PATCH)을 실행하며, 완료 Promise를 추적
  const queueAndExecuteEventPatch = (rawItems: LectureItem[]): Promise<LectureItem | null>[] => {
    const validItems = rawItems.filter(
      (it) =>
        it &&
        Boolean(it.id) &&
        !it.id.startsWith("travel_") &&
        !it.id.startsWith("local_") &&
        !it.id.startsWith("new_") &&
        !it.id.startsWith("lec_") &&
        !isEventRecentlyDeletedOrPending(it.id)
    );
    if (validItems.length === 0) return [];

    const promises: Promise<LectureItem | null>[] = [];
    for (const patchItem of validItems) {
      const itemId = patchItem.id;
      const sentUpdatedAt = patchItem.updatedAt;
      const prevPromise = inFlightPatchMapRef.current.get(itemId);

      let patchPromise: Promise<LectureItem | null> | null = null;
      patchPromise = (async () => {
        try {
          if (prevPromise) {
            await prevPromise.catch(() => null);
          }
          if (isEventRecentlyDeletedOrPending(itemId)) {
            return null;
          }
          const res = await fetch("/api/calendar/events", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ item: patchItem }),
          });
          const data = await res.json().catch(() => null);
          if (res.ok && data && data.success && !data.isMock && data.item) {
            const serverUpdatedAt = data.item.updatedAt || patchItem.updatedAt;
            const markSynced = (it: LectureItem) => {
              if (it.id !== itemId) return it;
              // 패치 전송 이후 사용자가 추가로 수정한 경우에는 pendingLocalSync를 유지
              if (sentUpdatedAt && it.updatedAt && it.updatedAt !== sentUpdatedAt) {
                return it;
              }
              const copy = { ...it, updatedAt: serverUpdatedAt };
              delete (copy as any).pendingLocalSync;
              return copy;
            };
            lecturesRef.current = lecturesRef.current.map(markSynced);
            setLectures((prev) => prev.map(markSynced));
            const activeYM = loadedYMRef.current || currentYM;
            if (activeYM) {
              monthMemoryCacheRef.current.set(activeYM, lecturesRef.current);
              safeSetLocalStorage(`lecture_events_${activeYM}`, JSON.stringify(lecturesRef.current));
            }
            return { ...patchItem, updatedAt: serverUpdatedAt };
          }
          return null;
        } catch (err) {
          console.warn("구글 캘린더 백그라운드 일정 수정(PATCH) 실패 (다음 동기화 시 재시도):", err);
          return null;
        } finally {
          if (inFlightPatchMapRef.current.get(itemId) === patchPromise) {
            inFlightPatchMapRef.current.delete(itemId);
          }
        }
      })();

      inFlightPatchMapRef.current.set(itemId, patchPromise);
      promises.push(patchPromise);
    }

    return promises;
  };

  // 현재 입력/수정 모달이나 백그라운드 작업이 진행 중인지 확인하는 헬퍼
  const isEditingOrBusy = () => {
    const m = modalStateRef.current;
    return (
      m.isDetailModalOpen ||
      m.isBatchModalOpen ||
      m.isSettingsOpen ||
      m.isVersionModalOpen ||
      inFlightTravelSyncIdsRef.current.size > 0
    );
  };

  // 일정표 수정·조작 후 10초 동안 추가 조작(버튼 클릭, 터치, 키 입력 등)이 없을 때 1회 자동 동기화 예약 (디바운스)
  const scheduleIdleAutoSync = (delayMs: number = IDLE_SYNC_DELAY_MS) => {
    hasPendingScheduleIdleSyncRef.current = true;
    if (idleAutoSyncTimerRef.current) {
      clearTimeout(idleAutoSyncTimerRef.current);
    }
    idleAutoSyncTimerRef.current = setTimeout(() => {
      idleAutoSyncTimerRef.current = null;
      if (isEditingOrBusy() || isSyncingInFlightRef.current) {
        // 상세 모달이 열려 있거나 작업 중이면 입력 방해를 막기 위해 10초 뒤로 재연기
        scheduleIdleAutoSync(IDLE_SYNC_DELAY_MS);
        return;
      }
      hasPendingScheduleIdleSyncRef.current = false;
      fetchLecturesRef.current(false);
    }, delayMs);
  };

  const fetchLectures = async (isManual: boolean = false) => {
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const targetYM = getYearMonthString(currentDate);
    const localKey = `lecture_events_${targetYM}`;
    const isMonthSwitched = loadedYMRef.current !== targetYM;

    // 💡 월이 변경된 직후에는 이전 달의 메모리를 인메모리 캐시에 보존하고, 새 달의 인메모리/로컬 캐시를 0ms로 즉시 복원
    if (isMonthSwitched) {
      if (loadedYMRef.current && lecturesRef.current && lecturesRef.current.length > 0) {
        monthMemoryCacheRef.current.set(loadedYMRef.current, lecturesRef.current);
      }
      const memCached = monthMemoryCacheRef.current.get(targetYM);
      let initialTargetList: LectureItem[] = [];
      if (memCached && memCached.length > 0) {
        initialTargetList = filterLecturesForMonth(memCached, targetYM).filter(
          (it) => !isEventRecentlyDeletedOrPending(it?.id)
        );
      } else {
        const savedForTarget = localStorage.getItem(localKey);
        if (savedForTarget) {
          try {
            initialTargetList = filterLecturesForMonth(JSON.parse(savedForTarget), targetYM).filter(
              (it) => !isEventRecentlyDeletedOrPending(it?.id)
            );
          } catch {
            initialTargetList = [];
          }
        }
      }
      if (initialTargetList.length > 0) {
        monthMemoryCacheRef.current.set(targetYM, initialTargetList);
      }
      loadedYMRef.current = targetYM;
      lecturesRef.current = initialTargetList;
      setLectures(initialTargetList);
    }

    // 이미 동기화가 진행 중일 때 월이 바뀌었거나 수동 클릭한 경우, 요청을 버리지 않고 대기열(pendingSyncRef)에 예약하여 직후 실행 보장
    if (isSyncingInFlightRef.current) {
      pendingSyncRef.current = true;
      if (isManual) {
        upgradeToManualSyncRef.current = true;
      }
      return;
    }

    // 자동 동기화 호출 시 출발일정 생성 중이면 중복 실행 방지 (단, 월 전환 시에는 즉시 실행하고 동일 월일 때만 대기)
    if (!isManual && !isMonthSwitched) {
      const now = Date.now();
      if (inFlightTravelSyncIdsRef.current.size > 0) {
        if (now - inFlightTravelSyncTimestampRef.current > 4000) {
          inFlightTravelSyncIdsRef.current.clear();
        } else {
          pendingSyncRef.current = true;
          scheduleIdleAutoSync(IDLE_SYNC_DELAY_MS);
          return;
        }
      }
    }
    isSyncingInFlightRef.current = true;
    pendingSyncRef.current = false;
    upgradeToManualSyncRef.current = isManual;
    setIsLoading(true);
    const syncStartTime = Date.now();
    try {
      // 🗑️ 스토리지에 보관된 미완료 삭제 대기열을 불러오고, 모든 삭제(DELETE)가 완료될 때까지 기다린(await) 후 조회(GET) 실행!
      //    (삭제 완료 전에 GET이 먼저 실행되어 삭제했던 일정이 다시 살아나는 경합 현상 원천 차단)
      loadPersistedDeleteState();
      let deletedToGoogleCount = 0;
      if (pendingDeleteIdsRef.current.size > 0 || inFlightDeleteMapRef.current.size > 0) {
        const pendingIds = Array.from(pendingDeleteIdsRef.current);
        if (pendingIds.length > 0) {
          queueAndExecuteEventDelete(pendingIds);
        }
        const activeDeletePromises = Array.from(inFlightDeleteMapRef.current.values());
        if (activeDeletePromises.length > 0) {
          const deleteResults = await Promise.allSettled(activeDeletePromises);
          deletedToGoogleCount = deleteResults.filter(
            (r) => r.status === "fulfilled" && r.value === true
          ).length;
        }
      }

      // 🔄 진행 중인 백그라운드 수정/이동(PATCH) 요청이 있다면 완료될 때까지 대기 후 GET 조회를 실행하여
      //    방금 이동/수정한 일정이 구글 서버의 구버전 응답으로 롤백되는 경합 현상 원천 차단
      if (inFlightPatchMapRef.current.size > 0) {
        const activePatchPromises = Array.from(inFlightPatchMapRef.current.values());
        if (activePatchPromises.length > 0) {
          await Promise.allSettled(activePatchPromises);
        }
      }

      // 💡 보고 있는 달 및 주간/월간 달력 그리드 첫 주·마지막 주(앞뒤 7일)를 함께 조회하여 월 경계 주간 일정 누락/미동기화 방지
      const timeMin = new Date(year, month, -6, 0, 0, 0).toISOString();
      const timeMax = new Date(year, month + 1, 7, 23, 59, 59).toISOString();

      const res = await fetch(
        `/api/calendar/events?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}`,
        { cache: "no-store" }
      );
      const data = await res.json();

      if (data.success && Array.isArray(data.events)) {
        // 방금 삭제했거나 삭제 대기 중인 ID는 구글 서버 캐시 지연으로 내려오더라도 즉시 필터링하여 좀비 부활 차단
        const googleEvents: LectureItem[] = data.events.filter(
          (ev: LectureItem) => !isEventRecentlyDeletedOrPending(ev?.id)
        );
        const savedRaw = localStorage.getItem(localKey);

        // 현재 메모리(동일 월인 경우), 인메모리 월별 캐시, 또는 로컬 스토리지에 보관된 강의 캘린더의 일정 목록 로드 (해당 월 일정만 엄격 필터링)
        let localList: LectureItem[] = [];
        const memCachedList = monthMemoryCacheRef.current.get(targetYM);
        if (loadedYMRef.current === targetYM && lecturesRef.current && lecturesRef.current.length > 0) {
          localList = filterLecturesForMonth(lecturesRef.current, targetYM);
        } else if (memCachedList && memCachedList.length > 0) {
          localList = filterLecturesForMonth(memCachedList, targetYM);
        } else if (savedRaw) {
          try {
            localList = filterLecturesForMonth(JSON.parse(savedRaw), targetYM);
          } catch {
            localList = [];
          }
        }
        localList = localList.filter((loc) => !isEventRecentlyDeletedOrPending(loc?.id));

        // 동기화 추적 변수
        let copiedToGoogleCount = 0; // 강의 캘린더 최신본 -> 구글 캘린더 복사 건수
        let copiedToLocalCount = 0;  // 구글 캘린더 최신본 -> 강의 캘린더 복사 건수
        let newUploadedCount = 0;    // 강의 캘린더 신규 등록 -> 구글 캘린더 업로드 건수
        let newDownloadedCount = 0;  // 구글 캘린더 신규 등록 -> 강의 캘린더 가져오기 건수

        // 1. 강의 캘린더에만 있던 신규 미동기화 일정(강의 및 일반/생일 일정 포함) 구글 캘린더에 일괄 등록
        const unsyncedLectures = localList.filter(
          (loc) =>
            !loc.isTravelItem &&
            (loc.id.startsWith("lec_") || loc.id.startsWith("new_") || loc.id.startsWith("local_")) &&
            !googleEvents.some(
              (ge: LectureItem) =>
                !ge.isTravelItem &&
                ge.summary === loc.summary &&
                (new Date(ge.startDateTime).getTime() === new Date(loc.startDateTime).getTime() ||
                  getEventDateRange(ge.startDateTime, ge.endDateTime)?.startDayStr ===
                    getEventDateRange(loc.startDateTime, loc.endDateTime)?.startDayStr)
            )
        );

        let createdGoogleItems: LectureItem[] = [];
        if (unsyncedLectures.length > 0) {
          try {
            const syncRes = await fetch("/api/calendar/events", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ items: unsyncedLectures }),
            });
            const syncData = await syncRes.json();
            if (syncData.success && Array.isArray(syncData.items)) {
              createdGoogleItems = syncData.items;
              newUploadedCount = createdGoogleItems.length;
            }
          } catch (postErr) {
            console.warn("로컬 신규 일정 구글 캘린더 등록 오류:", postErr);
          }
        }

        // 구글 캘린더 이벤트 Map (ID 기준)
        const googleEventMap = new Map<string, LectureItem>();
        googleEvents.forEach((ev) => {
          if (ev.id) googleEventMap.set(ev.id, ev);
        });
        createdGoogleItems.forEach((ev) => {
          if (ev.id) googleEventMap.set(ev.id, ev);
        });

        // 로컬 이벤트 Map (ID 기준)
        const localEventMap = new Map<string, LectureItem>();
        localList.forEach((loc) => {
          if (loc.id) localEventMap.set(loc.id, loc);
        });

        const toPatchToGoogle: LectureItem[] = [];
        const mergedLecturesMap = new Map<string, LectureItem>();
        // 방금 구글 캘린더로 신규 업로드된 일정들도 병합 맵에 즉시 포함하여 첫 동기화 시 누락 방지
        createdGoogleItems.forEach((ev) => {
          if (ev.id) mergedLecturesMap.set(ev.id, ev);
        });

        // 2. 로컬 일정과 구글 캘린더 일정 비교 (양방향 최신 수정 기준 동기화)
        for (const localItem of localList) {
          // 임시 ID를 가졌던 신규 일정은 구글에 방금 등록되었거나 새 ID가 부여되었으므로 건너뜀
          if (
            localItem.id.startsWith("lec_") ||
            localItem.id.startsWith("new_") ||
            localItem.id.startsWith("local_")
          ) {
            continue;
          }

          const googleItem = googleEventMap.get(localItem.id);

          if (!googleItem) {
            // 구글 캘린더에 존재하지 않는 경우:
            // 현재 조회 기간 내에 있다면 구글 캘린더에서 삭제된 것으로 간주하여 로컬에서도 정리
            const itemTime = new Date(localItem.startDateTime).getTime();
            const minTime = new Date(timeMin).getTime();
            const maxTime = new Date(timeMax).getTime();
            const isInRange = !isNaN(itemTime) && itemTime >= minTime && itemTime <= maxTime;

            if (isInRange && !localItem.id.startsWith("travel_")) {
              // 구글 캘린더에서 삭제된 일정이므로 제외
              continue;
            } else {
              // 조회 기간 밖이더라도 로컬에서 수정되어 미반영 플래그가 있는 경우 구글로 패치 전송!
              if ((localItem as any).pendingLocalSync && !localItem.id.startsWith("travel_")) {
                toPatchToGoogle.push(localItem);
                copiedToGoogleCount++;
              }
              // 현재 월(isInRange)에 속하는 임시 출발 일정만 유지하고, 타월 일정은 현재 월 스토리지에 누적하지 않음
              if (isInRange && localItem.id.startsWith("travel_")) {
                mergedLecturesMap.set(localItem.id, localItem);
              }
              continue;
            }
          }

          // 출발 일정 병합: 로컬에서 직접 수정 대기 중(pendingLocalSync)인 경우에는 로컬 수정을 구글로 반영하고,
          // 그 외에는 구글 캘린더의 최신 수정본을 최우선 채택 (시스템 자동 배지 '🚗'의 경우에만 시간 표시 문자열 동기화)
          if (localItem.isTravelItem || googleItem.isTravelItem) {
            const isLocalTravelPending = Boolean((localItem as any).pendingLocalSync);
            if (isLocalTravelPending) {
              toPatchToGoogle.push(localItem);
              mergedLecturesMap.set(localItem.id, localItem);
              copiedToGoogleCount++;
              continue;
            }
            if (
              googleItem.startDateTime &&
              googleItem.endDateTime &&
              (googleItem.summary || "").trim().startsWith("🚗")
            ) {
              const expectedTravelSummary = formatTravelSummary(
                googleItem.startDateTime,
                googleItem.endDateTime
              );
              if (
                (googleItem.summary || "").trim() !== expectedTravelSummary.trim() ||
                (googleItem.summary || "").replace(/\s+/g, " ").trim() !==
                  expectedTravelSummary.replace(/\s+/g, " ").trim()
              ) {
                googleItem.summary = expectedTravelSummary;
                toPatchToGoogle.push(googleItem);
              }
            }
            mergedLecturesMap.set(googleItem.id, googleItem);
            continue;
          }

          // 구글 캘린더와 강의 캘린더 간 실제 일정 위치(시작/종료 일시), 제목, 장소, 색상 차이 확인
          const startDiffers =
            new Date(localItem.startDateTime || 0).getTime() !==
            new Date(googleItem.startDateTime || 0).getTime();
          const endDiffers =
            new Date(localItem.endDateTime || 0).getTime() !==
            new Date(googleItem.endDateTime || 0).getTime();
          const summaryDiffers =
            (localItem.summary || "").replace(/\s+/g, " ").trim() !==
            (googleItem.summary || "").replace(/\s+/g, " ").trim();
          const locationDiffers =
            (localItem.rawLocation || "").trim() !== (googleItem.rawLocation || "").trim();
          const descriptionDiffers =
            (localItem.rawDescription || "").trim() !== (googleItem.rawDescription || "").trim();
          const colorDiffers =
            (localItem.googleColorId || "") !== (googleItem.googleColorId || "");
          const feeDiffers =
            (localItem.fee || 0) !== (googleItem.fee || 0);
          const isPaidDiffers =
            Boolean(localItem.isPaid) !== Boolean(googleItem.isPaid);
          const paidDateDiffers =
            (localItem.paidDate || "") !== (googleItem.paidDate || "");
          const hasScheduleDiff =
            startDiffers || endDiffers || summaryDiffers || locationDiffers || descriptionDiffers || colorDiffers;

          const localUpdatedMs = localItem.updatedAt ? new Date(localItem.updatedAt).getTime() : 0;
          const googleUpdatedMs = googleItem.updatedAt ? new Date(googleItem.updatedAt).getTime() : 0;
          // 💡 PC 시스템 시계와 구글 서버 시계 간 오차로 인해 수정하지 않은 구버전 로컬 일정이 구글 최신 수정본을 덮어쓰지 않도록
          // 명시적 로컬 수정 플래그(pendingLocalSync) 또는 동기화 시작 이후 발생한 로컬 수정만 로컬 우선 반영
          const isPendingLocalSync =
            Boolean((localItem as any).pendingLocalSync) ||
            (localUpdatedMs > 0 && localUpdatedMs >= syncStartTime);
          const localStructured = parseStructuredLectureSections(localItem.rawDescription || "");
          const googleStructured = parseStructuredLectureSections(googleItem.rawDescription || "");
          const googleHasStructuredDesc = Boolean(googleStructured?.isStructured);

          // 로컬(예: PC앱)에는 1~8번 세부 항목(예: 3. 담당자 '최수정 선생님', 8. 강사료)이 입력되어 있는데
          // 구글 캘린더 본문에는 해당 항목이 비어 있는 경우(과거 동기화로 누락된 경우 등) 판별
          let localHasMoreStructuredFields = false;
          if (localStructured?.isStructured && googleStructured?.isStructured) {
            const sectionKeys: Array<keyof typeof localStructured> = [
              "organization",
              "orgAddress",
              "contactPerson",
              "contactPhone1",
              "contactPhone2",
              "visitLocation",
              "lectureLocation",
              "notes",
            ];
            let localExtraCount = 0;
            for (const key of sectionKeys) {
              if (key === "isStructured") continue;
              const lVal = String(localStructured[key] || "").trim();
              const gVal = String(googleStructured[key] || "").trim();
              if (lVal && !gVal) localExtraCount++;
            }
            if ((localStructured.fee || 0) > 0 && !(googleStructured.fee || 0)) {
              localExtraCount++;
            }
            // 담당자, 연락처, 강사료 등 로컬에만 의미 있게 채워진 항목이 있다면 무조건 구글 전송 대상
            if (localExtraCount > 0) {
              localHasMoreStructuredFields = true;
            }
          }

          // 1) 구글 캘린더 본문이 아직 1~8번 양식이 아니거나,
          // 2) 로컬(PC앱 등)에만 추가로 채워진 항목(예: 강사료, 담당자)이 있고 구글에는 비어 있는 경우 -> 로컬을 구글로 전송!
          const needsLectureDescriptionSyncToGoogle =
            isPendingLocalSync &&
            Boolean(localItem.isLecture) &&
            descriptionDiffers &&
            (!googleHasStructuredDesc || localHasMoreStructuredFields) &&
            !startDiffers &&
            !endDiffers &&
            !summaryDiffers;

          // 💡 로컬에서 수정한 종일 일정이 구글에 시간 지정(dateTime)으로 남아있는 경우에만 date(종일)로 자동 보정 전송
          //    (삼성/구글 캘린더에서 종일 일정을 시간 지정으로 수정한 경우에는 로컬의 옛날 종일 상태로 롤백하지 않음)
          const localRange = getEventDateRange(localItem.startDateTime, localItem.endDateTime);
          const isAllDayLoc = Boolean(localRange && localRange.isAllDay);
          const googleIsIso = (googleItem.startDateTime || "").includes("T");
          const needsAllDayFixToGoogle = isPendingLocalSync && isAllDayLoc && googleIsIso;

          // 💡 현재 기기에서 사용자가 강사료(fee), 수납여부(isPaid), 입금일(paidDate)을 직접 수정했거나(isPendingLocalSync),
          //    로컬의 수정 시각이 구글보다 최신이면서 로컬에 수납 완료가 기록되어 있는 경우 구글 캘린더로 즉시 동기화 보장!
          const localPaidIsNewerThanGoogle =
            Boolean(localItem.isPaid) &&
            !googleItem.isPaid &&
            localUpdatedMs > 0 &&
            googleUpdatedMs > 0 &&
            localUpdatedMs >= googleUpdatedMs;

          const hasFeeOrPaymentSync =
            (isPendingLocalSync || localPaidIsNewerThanGoogle) && (
              (feeDiffers && typeof localItem.fee === "number" && localItem.fee > 0) ||
              isPaidDiffers ||
              paidDateDiffers
            );

          // 공통 필드 병합 기준: 현재 기기에서 수정한 변경사항(isPendingLocalSync)이 없다면 원격 구글 캘린더(클라우드)의 최신 상태를 최우선 반영!
          const recoveredByGoogle =
            !localItem.manualLectureOverride &&
            !localItem.organization &&
            Boolean(googleItem.organization) &&
            Boolean(googleItem.isLecture);

          const resolvedFee = isPendingLocalSync
            ? (typeof localItem.fee === "number" && localItem.fee > 0 ? localItem.fee : (googleItem.fee || 0))
            : (typeof googleItem.fee === "number" && googleItem.fee > 0 ? googleItem.fee : (localItem.fee || 0));

          const resolvedIsPaid = (isPendingLocalSync || localPaidIsNewerThanGoogle)
            ? Boolean(localItem.isPaid)
            : (googleItem.isPaid !== undefined ? Boolean(googleItem.isPaid) : Boolean(localItem.isPaid));

          const resolvedIsCompleted = isPendingLocalSync
            ? Boolean(localItem.isCompleted)
            : (googleItem.isCompleted !== undefined ? Boolean(googleItem.isCompleted) : Boolean(localItem.isCompleted));

          const resolvedPaidDate = !resolvedIsPaid
            ? ""
            : (isPendingLocalSync || localPaidIsNewerThanGoogle)
              ? (localItem.paidDate || "")
              : (googleItem.paidDate || localItem.paidDate || "");

          if (isPendingLocalSync || needsLectureDescriptionSyncToGoogle || needsAllDayFixToGoogle || hasFeeOrPaymentSync) {
            // 💡 1) 현재 기기(로컬)에서 직접 수정한 일정 또는 종일 일정 보정 -> 구글 캘린더로 복사!
            toPatchToGoogle.push(localItem);
            mergedLecturesMap.set(localItem.id, localItem);
            copiedToGoogleCount++;
          } else {
            // 💡 2) 다른 기기 또는 구글 캘린더의 최신 데이터를 로컬로 반영 (스마트폰에서 열었을 때 PC에서 완료/수납한 상태가 100% 동기화됨)
            // 수동 강의 설정(manualLectureOverride) 최상위 권한 보장:
            // 클라우드나 로컬 중 사용자가 명시적으로 지정한 수동 설정이 있다면 이를 최우선 반영
            const effectiveManualOverride = recoveredByGoogle
              ? googleItem.manualLectureOverride
              : googleItem.manualLectureOverride !== undefined
                ? googleItem.manualLectureOverride
                : localItem.manualLectureOverride;

            const effectiveIsLecture = effectiveManualOverride !== undefined
              ? (googleItem.manualLectureOverride !== undefined ? Boolean(googleItem.isLecture) : Boolean(localItem.isLecture))
              : (hasScheduleDiff ? Boolean(googleItem.isLecture) : (googleItem.isLecture !== undefined ? Boolean(googleItem.isLecture) : Boolean(localItem.isLecture)));

            const mergedFromGoogle: LectureItem = {
              ...(hasScheduleDiff ? googleItem : { ...localItem, ...googleItem }),
              isLecture: effectiveIsLecture,
              manualLectureOverride: effectiveManualOverride,
              fee: resolvedFee,
              isCompleted: resolvedIsCompleted,
              isPaid: resolvedIsPaid,
              paidDate: resolvedPaidDate,
              colorPresetId: googleItem.colorPresetId || localItem.colorPresetId,
              updatedAt: googleItem.updatedAt || localItem.updatedAt,
            };
            mergedLecturesMap.set(localItem.id, mergedFromGoogle);

            const hasAnyDiff =
              hasScheduleDiff ||
              isPaidDiffers ||
              paidDateDiffers ||
              feeDiffers ||
              Boolean(localItem.isCompleted) !== Boolean(googleItem.isCompleted);

            if (hasAnyDiff) {
              copiedToLocalCount++;
            }
          }
        }

        // 3. 구글 캘린더에만 있는 신규 일정 (구글 웹이나 모바일 앱에서 새로 추가한 일정) -> 강의 캘린더로 복사
        googleEvents.forEach((googleItem) => {
          if (!mergedLecturesMap.has(googleItem.id)) {
            mergedLecturesMap.set(googleItem.id, googleItem);
            if (!googleItem.isTravelItem) {
              newDownloadedCount++;
            }
          }
        });

        // 4. 강의 캘린더의 최신 수정본을 구글 캘린더에 일괄 복사(PATCH) 전송
        if (toPatchToGoogle.length > 0) {
          try {
            const patchRes = await fetch("/api/calendar/events", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ items: toPatchToGoogle }),
            });
            const patchData = await patchRes.json();
            if (patchData.success && !patchData.isMock && Array.isArray(patchData.items)) {
              patchData.items.forEach((pItem: LectureItem) => {
                if (pItem.id && mergedLecturesMap.has(pItem.id)) {
                  const existing = mergedLecturesMap.get(pItem.id)!;
                  const cleaned = { ...existing, updatedAt: pItem.updatedAt };
                  delete (cleaned as any).pendingLocalSync;
                  mergedLecturesMap.set(pItem.id, cleaned);
                }
              });
            }
          } catch (patchErr) {
            console.warn("강의 캘린더 수정사항 구글 캘린더 복사 실패:", patchErr);
          }
        }

        // 동기화 네트워크 요청 도중 사용자가 화면에서 새로 삭제했거나 추가 이동/수정한 최신 로컬 상태를 보존 (중간 조작 덮어쓰기 방지)
        const latestLocalMap = new Map<string, LectureItem>();
        if (loadedYMRef.current === targetYM && lecturesRef.current) {
          lecturesRef.current.forEach((it) => {
            if (it?.id) latestLocalMap.set(it.id, it);
          });
        }
        const finalMergedEvents = Array.from(mergedLecturesMap.values())
          .filter((ev) => !isEventRecentlyDeletedOrPending(ev?.id))
          .map((ev) => {
            const latestLoc = latestLocalMap.get(ev.id);
            if (
              latestLoc &&
              (latestLoc as any).pendingLocalSync &&
              latestLoc.updatedAt &&
              new Date(latestLoc.updatedAt).getTime() >= syncStartTime
            ) {
              return latestLoc;
            }
            return ev;
          });
        saveToLocal(finalMergedEvents, targetYM);

        // 첫 로드 시 버전 이력이 없다면 초기 상태 스냅샷 자동 보관
        if (finalMergedEvents.length > 0 && getVersionsByMonth(targetYM).length === 0) {
          saveVersionSnapshot("초기 캘린더 동기화 상태", "initial_load", finalMergedEvents, targetYM);
        } else if (copiedToGoogleCount > 0 || copiedToLocalCount > 0 || newUploadedCount > 0) {
          saveVersionSnapshot(
            `양방향 동기화 완료 (구글로 ${copiedToGoogleCount}건 복사, 강의 캘린더로 ${copiedToLocalCount}건 복사)`,
            "sync",
            finalMergedEvents,
            targetYM
          );
        }

        // 수동 '동기화' 버튼 클릭 시 상세 피드백 안내 (자동 동기화 중 수동 클릭으로 승격된 경우 포함)
        const effectiveIsManual = isManual || upgradeToManualSyncRef.current;
        upgradeToManualSyncRef.current = false;
        if (effectiveIsManual) {
          const changeNotes: string[] = [];
          if (deletedToGoogleCount > 0) {
            changeNotes.push(`• 강의 캘린더에서 삭제한 ${deletedToGoogleCount}건 ➔ 구글 캘린더에서 삭제 완료`);
          }
          if (copiedToGoogleCount > 0) {
            changeNotes.push(`• 강의 캘린더에서 수정한 ${copiedToGoogleCount}건 ➔ 구글 캘린더로 복사 반영`);
          }
          if (copiedToLocalCount > 0) {
            changeNotes.push(`• 구글 캘린더에서 수정한 ${copiedToLocalCount}건 ➔ 강의 캘린더로 복사 반영`);
          }
          if (newUploadedCount > 0) {
            changeNotes.push(`• 강의 캘린더의 신규 일정 ${newUploadedCount}건 ➔ 구글 캘린더에 새로 등록`);
          }
          if (newDownloadedCount > 0) {
            changeNotes.push(`• 구글 캘린더의 신규 일정 ${newDownloadedCount}건 ➔ 강의 캘린더로 새로 가져옴`);
          }
          if (data.patchedCount && data.patchedCount > 0) {
            changeNotes.push(`• 출발 일정 ${data.patchedCount}개 최신 표준 포맷으로 정리`);
          }

          if (changeNotes.length > 0) {
            alert(
              roleText(String(`✅ 캘린더 양방향 동기화가 완료되었습니다!\n(나중에 수정한 캘린더의 내용이 상대방 캘린더로 복사되었습니다.)\n\n[동기화 내역]\n${changeNotes.join("\n")}`))
            );
          } else {
            alert(roleText(String("✅ 양쪽 캘린더의 모든 일정이 이미 최신 상태로 일치합니다.")));
          }
        }
      } else {
        const memCached = monthMemoryCacheRef.current.get(targetYM);
        const saved = localStorage.getItem(localKey);
        const fallbackSource =
          memCached && memCached.length > 0
            ? memCached
            : saved
              ? JSON.parse(saved)
              : null;
        if (fallbackSource) {
          const cleaned = sanitizeLectures(
            filterLecturesForMonth(fallbackSource, targetYM).filter(
              (it) => !isEventRecentlyDeletedOrPending(it?.id)
            )
          );
          monthMemoryCacheRef.current.set(targetYM, cleaned);
          safeSetLocalStorage(localKey, JSON.stringify(cleaned));
          if (latestYMRef.current === targetYM) {
            loadedYMRef.current = targetYM;
            lecturesRef.current = cleaned;
            setLectures(cleaned);
          }
        }
        const effectiveIsManual = isManual || upgradeToManualSyncRef.current;
        upgradeToManualSyncRef.current = false;

        // 이미 프로필 로그인이 되어 있는데(authenticated) 구글 캘린더 토큰만 만료된 경우 자동 재연결 실행
        if (status === "authenticated" && (data.authExpired || res.status === 401 || data.isMock)) {
          if (effectiveIsManual) {
            alert(roleText(String("Google 캘린더 보안 연결 기한이 만료되어 계정을 자동으로 다시 연결합니다.")));
            void signIn("google", { callbackUrl: window.location.href });
          } else {
            const reauthKey = "lc_auto_reauth_ts";
            const lastReauth = Number(sessionStorage.getItem(reauthKey) || "0");
            if (Date.now() - lastReauth > 60000) {
              sessionStorage.setItem(reauthKey, String(Date.now()));
              void signIn("google", { callbackUrl: window.location.href });
            }
          }
        } else if (effectiveIsManual && data.message) {
          alert(roleText(String(data.message)));
        }
      }
    } catch (e: any) {
      console.error(e);
      const memCached = monthMemoryCacheRef.current.get(targetYM);
      const saved = localStorage.getItem(localKey);
      let fallbackSource: any = null;
      try {
        fallbackSource =
          memCached && memCached.length > 0
            ? memCached
            : saved
              ? JSON.parse(saved)
              : null;
      } catch {
        fallbackSource = memCached || null;
      }
      if (fallbackSource) {
        const cleaned = sanitizeLectures(
          filterLecturesForMonth(fallbackSource, targetYM).filter(
            (it) => !isEventRecentlyDeletedOrPending(it?.id)
          )
        );
        monthMemoryCacheRef.current.set(targetYM, cleaned);
        safeSetLocalStorage(localKey, JSON.stringify(cleaned));
        if (latestYMRef.current === targetYM) {
          loadedYMRef.current = targetYM;
          lecturesRef.current = cleaned;
          setLectures(cleaned);
        }
      }
      const effectiveIsManual = isManual || upgradeToManualSyncRef.current;
      upgradeToManualSyncRef.current = false;
      if (effectiveIsManual) {
        alert(roleText(String("동기화 중 오류가 발생했습니다: " + (e?.message || e))));
      }
    } finally {
      // 데이터 병합이 끝난 즉시 동기화 락을 해제하여 후속 동기화 요청이 회전 애니메이션 대기 시간에 막히지 않도록 보장
      isSyncingInFlightRef.current = false;
      lastSyncCompletedAtRef.current = Date.now();

      // 💡 동기화 진행 도중 사용자가 다른 달로 이동했거나 대기 중인 동기화 요청이 있다면 즉시 최신 달에 대해 이어서 동기화 실행
      if (pendingSyncRef.current || latestYMRef.current !== targetYM) {
        const shouldUpgradeManual = upgradeToManualSyncRef.current;
        pendingSyncRef.current = false;
        upgradeToManualSyncRef.current = false;
        void fetchLecturesRef.current(shouldUpgradeManual);
        return;
      }

      // 💡 자동/수동 동기화 시 사용자가 아이콘 회전을 명확하게 눈으로 확인할 수 있도록 최소 800ms 동안 회전 유지
      const elapsed = Date.now() - syncStartTime;
      const minSpinDuration = 800;
      if (elapsed < minSpinDuration) {
        await new Promise((resolve) => setTimeout(resolve, minSpinDuration - elapsed));
      }
      setIsLoading(false);
    }
  };
  fetchLecturesRef.current = fetchLectures;

  useEffect(() => {
    if (status === "loading") return;
    fetchLectures();
  }, [currentYM, status]);

  // 📱 스마트폰/태블릿 '화면을 아래로 당겼다가 놓기(Pull-to-Refresh)' 수동 동기화 제스처 상태
  const [pullToRefreshDist, setPullToRefreshDist] = useState<number>(0);
  const pullStartYRef = useRef<number | null>(null);
  const pullActiveRef = useRef<boolean>(false);
  const PULL_REFRESH_THRESHOLD = 68;

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleTouchStartPull = (e: TouchEvent) => {
      if (e.touches.length !== 1 || isEditingOrBusy() || isSyncingInFlightRef.current) {
        pullStartYRef.current = null;
        pullActiveRef.current = false;
        return;
      }
      // 페이지 최상단(window.scrollY <= 2)일 때만 당겨서 새로고침 제스처 시작 허용
      if (window.scrollY <= 2) {
        pullStartYRef.current = e.touches[0].clientY;
        pullActiveRef.current = false;
      } else {
        pullStartYRef.current = null;
        pullActiveRef.current = false;
      }
    };

    const handleTouchMovePull = (e: TouchEvent) => {
      if (pullStartYRef.current === null || e.touches.length !== 1) return;
      if (window.scrollY > 5) {
        pullStartYRef.current = null;
        pullActiveRef.current = false;
        setPullToRefreshDist(0);
        return;
      }
      const dy = e.touches[0].clientY - pullStartYRef.current;
      if (dy > 14) {
        pullActiveRef.current = true;
        const damped = Math.min(110, Math.round((dy - 14) * 0.55));
        setPullToRefreshDist(damped);
      } else if (pullActiveRef.current) {
        setPullToRefreshDist(0);
      }
    };

    const handleTouchEndPull = () => {
      if (pullActiveRef.current && pullToRefreshDist >= PULL_REFRESH_THRESHOLD) {
        setPullToRefreshDist(0);
        pullStartYRef.current = null;
        pullActiveRef.current = false;
        void fetchLecturesRef.current(true);
        return;
      }
      if (pullToRefreshDist > 0) {
        setPullToRefreshDist(0);
      }
      pullStartYRef.current = null;
      pullActiveRef.current = false;
    };

    window.addEventListener("touchstart", handleTouchStartPull, { passive: true });
    window.addEventListener("touchmove", handleTouchMovePull, { passive: true });
    window.addEventListener("touchend", handleTouchEndPull, { passive: true });
    window.addEventListener("touchcancel", handleTouchEndPull, { passive: true });

    return () => {
      window.removeEventListener("touchstart", handleTouchStartPull);
      window.removeEventListener("touchmove", handleTouchMovePull);
      window.removeEventListener("touchend", handleTouchEndPull);
      window.removeEventListener("touchcancel", handleTouchEndPull);
    };
  }, [pullToRefreshDist]);

  // 🔄 자동 동기화 (1: 앱 화면 복귀 시 즉시 동기화 / 2: 화면 전환 시 대기분 즉시 전송 / 3: 60초 주기 백그라운드 동기화)
  useEffect(() => {
    if (typeof window === "undefined") return;

    // 1. 앱 화면으로 돌아올 때 (창 클릭 / 스마트폰 화면 켜짐 / 삼성 캘린더에서 복귀 / 네트워크 복구) 즉시 동기화
    const handleAppReturnImmediateSync = () => {
      if (document.visibilityState === "hidden") return;
      if (isEditingOrBusy()) {
        // 모달 창을 열어 수정 중인 상태라면 입력 튕김을 막기 위해 10초 유휴 후 동기화하도록 예약
        scheduleIdleAutoSync(IDLE_SYNC_DELAY_MS);
        return;
      }
      if (isSyncingInFlightRef.current) {
        pendingSyncRef.current = true;
        return;
      }
      // visibilitychange와 focus 이벤트가 동시에 발생하는 경우 중복 호출 방지 (2초 쿨다운)
      if (Date.now() - lastSyncCompletedAtRef.current < 2000) return;

      if (idleAutoSyncTimerRef.current) {
        clearTimeout(idleAutoSyncTimerRef.current);
        idleAutoSyncTimerRef.current = null;
      }
      hasPendingScheduleIdleSyncRef.current = false;
      fetchLecturesRef.current(false);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        handleAppReturnImmediateSync();
      } else if (document.visibilityState === "hidden" && hasPendingScheduleIdleSyncRef.current) {
        // 다른 앱(삼성 캘린더 등)으로 화면을 전환할 때 대기 중인 변경사항이 있으면 미루지 않고 즉시 구글에 동기화
        if (idleAutoSyncTimerRef.current) {
          clearTimeout(idleAutoSyncTimerRef.current);
          idleAutoSyncTimerRef.current = null;
        }
        hasPendingScheduleIdleSyncRef.current = false;
        fetchLecturesRef.current(false);
      }
    };

    // 2. 일정 수정·조작 후 대기 중인 10초 타이머가 있을 때, 사용자의 추가 조작이 감지되면 10초 카운트다운 리셋
    const handleUserActivityResetIdleTimer = () => {
      if (!hasPendingScheduleIdleSyncRef.current) return;
      scheduleIdleAutoSync(IDLE_SYNC_DELAY_MS);
    };

    // 3. 화면을 켜둔 상태에서도 삼성/구글 캘린더 변경사항이 자동 반영되도록 60초 주기 백그라운드 동기화
    const periodicSyncTimer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      if (isEditingOrBusy() || isSyncingInFlightRef.current || hasPendingScheduleIdleSyncRef.current) return;
      fetchLecturesRef.current(false);
    }, 60000);

    window.addEventListener("focus", handleAppReturnImmediateSync);
    window.addEventListener("online", handleAppReturnImmediateSync);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pointerdown", handleUserActivityResetIdleTimer, { passive: true });
    window.addEventListener("keydown", handleUserActivityResetIdleTimer, { passive: true });
    window.addEventListener("touchstart", handleUserActivityResetIdleTimer, { passive: true });

    return () => {
      clearInterval(periodicSyncTimer);
      window.removeEventListener("focus", handleAppReturnImmediateSync);
      window.removeEventListener("online", handleAppReturnImmediateSync);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pointerdown", handleUserActivityResetIdleTimer);
      window.removeEventListener("keydown", handleUserActivityResetIdleTimer);
      window.removeEventListener("touchstart", handleUserActivityResetIdleTimer);
      if (idleAutoSyncTimerRef.current) {
        clearTimeout(idleAutoSyncTimerRef.current);
        idleAutoSyncTimerRef.current = null;
      }
    };
  }, []);

  const saveToLocal = (newLectures: LectureItem[], targetYM: string = currentYM) => {
    const filteredForMonth = filterLecturesForMonth(newLectures, targetYM);
    const cleaned = sanitizeLectures(filteredForMonth);
    monthMemoryCacheRef.current.set(targetYM, cleaned);
    safeSetLocalStorage(`lecture_events_${targetYM}`, JSON.stringify(cleaned));
    // 비동기 응답 도중 사용자가 다른 달로 이동한 경우, 이전 달의 데이터가 현재 화면(setLectures)을 덮어쓰지 않도록 격리
    if (latestYMRef.current === targetYM) {
      loadedYMRef.current = targetYM;
      lecturesRef.current = cleaned;
      setLectures(cleaned);
      setSelectedLecture((prev) => {
        if (!prev?.id) return prev;
        const updated = cleaned.find((it) => it.id === prev.id);
        return updated || prev;
      });
    }
  };

  // 🧠 AI 문맥 분석 기반 모호한 일정 정밀 분류 및 자동 보정
  useEffect(() => {
    // 구글 캘린더 최신 목록 조회(fetchLectures)가 진행 중일 때는 구버전 localStorage 데이터로 먼저 실행되지 않도록 대기
    if (isLoading || isSyncingInFlightRef.current) return;
    if (!lectures || lectures.length === 0) return;
    if (loadedYMRef.current !== currentYM) return;

    let isCancelled = false;
    const startYM = currentYM;

    const runAiClassification = async () => {
      try {
        const { updatedLectures, changedCount } = await enhanceLecturesWithAi(
          lecturesRef.current,
          geminiApiKey
        );

        if (!isCancelled && loadedYMRef.current === startYM && changedCount > 0 && !isSyncingInFlightRef.current) {
          // 비동기 질의 도중 구글 캘린더에서 새로 추가된 일정이 덮어씌워지지 않도록 최신 목록(lecturesRef.current)에 ID 기준으로 안전하게 병합
          const aiUpdatedMap = new Map(updatedLectures.map((it) => [it.id, it]));
          const safelyMerged = lecturesRef.current.map((cur) => {
            const aiItem = aiUpdatedMap.get(cur.id);
            if (!aiItem) return cur;
            return {
              ...cur,
              isLecture: aiItem.isLecture,
              organization: aiItem.organization,
              lectureTopic: aiItem.lectureTopic,
            };
          });
          saveToLocal(safelyMerged, startYM);
        }
      } catch (err) {
        console.warn("[AI Classify] 백그라운드 분류 중 오류:", err);
      }
    };

    runAiClassification();

    return () => {
      isCancelled = true;
    };
  }, [lectures.length, geminiApiKey, currentYM, isLoading]);

  // 당일 2번째 이후 강의(이전 강의장소에서 출발) 또는 자동 생성된 임시 출발일정(travel_)에 대해
  // T맵 이동시간 자동 산출 및 구글 캘린더 자동 동기화
  const syncedChainKeysRef = useRef<Set<string>>(new Set());
  // 출발일정 구글 캘린더 생성/수정이 진행 중인 강의 ID 세트 (중복 POST 경쟁 조건 방지)
  const inFlightTravelSyncIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    // 구글 캘린더 최신 목록 조회(fetchLectures)가 진행 중일 때는 구버전 localStorage 데이터로 출발일정 동기화가 먼저 돌지 않도록 대기
    if (isLoading || isSyncingInFlightRef.current) return;
    if (!lectures || lectures.length === 0) return;

    let isCancelled = false;
    const startYM = loadedYMRef.current || currentYM;

    const runAutoTravelSync = async () => {
      const currentList = lecturesRef.current;
      const lectureItems = currentList.filter((it) => it.isLecture && !it.isTravelItem);

      const autoDeletePassedTravel = getSavedAutoDeletePassedTravel();

      for (const lec of lectureItems) {
        if (isCancelled) return;
        if (lec.hasTravelEvent === false) continue;

        // 이미 다른 핸들러(handleUpdateLecture 등)에서 이 강의의 출발일정을 동기화 중이면 중복 실행 방지
        if (inFlightTravelSyncIdsRef.current.has(lec.id)) {
          continue;
        }

        // 💡 이미 시작된 강의는 T맵 이동시간 계산 및 구글 동기화 건너뜀
        if (autoDeletePassedTravel && isLectureTimePassed(lec, new Date(), "start")) {
          continue;
        }

        const {
          originAddress: effectiveOrigin,
          originOrganization,
          originOrgAddress,
          prevLecture,
        } = getEffectiveOriginForLecture(
          lec,
          currentList,
          originAddress
        );
        const destQuery = extractDestinationQuery(lec);
        const travelEvent = currentList.find((it) => isRelatedTravelEvent(it, lec));
        if (!travelEvent) continue;

        // 💡 이동시간(종료시간)이 이미 끝난 출발 일정도 T맵 계산 및 동기화 건너뜀
        if (autoDeletePassedTravel && isLectureTimePassed(travelEvent, new Date(), "end")) {
          continue;
        }

        const isTempTravel = (travelEvent.id || "").startsWith("travel_");
        const isSystemAutoBadge =
          isTempTravel ||
          ((travelEvent.summary || "").trim().startsWith("🚗") &&
            (travelEvent.notes || "").includes("[권장 출발시간]"));
        const isSecondOrLaterLecture = Boolean(prevLecture);
        const alreadyHasEffectiveOriginNote = (travelEvent.notes || "").includes(
          `출발지: ${effectiveOrigin}`
        );

        // 1) 임시 생성된 출발 일정이거나, 2) 시스템 자동 출발 배지이면서 당일 두 번째 이후 강의인데 아직 이전 강의장소 출발 기준으로 계산되지 않은 경우만 자동 갱신
        // (사용자가 직접 등록하거나 수정한 출발 일정은 절대 덮어쓰지 않음)
        if (!isTempTravel && !(isSystemAutoBadge && isSecondOrLaterLecture && !alreadyHasEffectiveOriginNote)) {
          continue;
        }

        const syncKey = `${lec.id}__${effectiveOrigin}__${destQuery}__${lec.startDateTime}`;
        if (syncedChainKeysRef.current.has(syncKey)) {
          continue;
        }
        syncedChainKeysRef.current.add(syncKey);
        inFlightTravelSyncIdsRef.current.add(lec.id);
        inFlightTravelSyncTimestampRef.current = Date.now();

        try {
          const currentBufferRules = getSavedArrivalBufferRules();
          let resolvedMinutes = lec.travelMinutes || 45;
          if (destQuery || lec.organization || lec.orgAddress) {
            try {
              const tRes = await fetch("/api/traffic", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  origin: effectiveOrigin || DEFAULT_ORIGIN_ADDRESS,
                  originOrganization: originOrganization || "",
                  originOrgAddress: originOrgAddress || "",
                  destination: destQuery,
                  organization: lec.organization || "",
                  orgAddress: lec.orgAddress || "",
                  lectureStartDateTime: lec.startDateTime,
                  tmapApiKey,
                  bufferRules: currentBufferRules,
                }),
              });
              const tData = await tRes.json();
              if (tData.success && typeof tData.travelMinutes === "number") {
                resolvedMinutes = tData.travelMinutes;
              }
            } catch (e) {
              console.warn("자동 이동경로 계산 실패:", e);
            }
          }

          if (isCancelled) continue;

          // 비동기 계산 도중 본 강의가 삭제되었거나 강의OFF로 전환되었는지 재확인
          const latestBeforeSync = lecturesRef.current;
          const activeLec = latestBeforeSync.find((it) => it.id === lec.id && it.isLecture && !it.isTravelItem);
          if (!activeLec) {
            continue;
          }

          // 현재 시점의 최신 출발 일정 재조회 (중복 POST 방지)
          const latestTravel =
            latestBeforeSync.find((it) => isRelatedTravelEvent(it, activeLec)) || travelEvent;
          const isStillTempTravel = (latestTravel.id || "").startsWith("travel_");

          const traffic = calculateDepartureSchedule(
            activeLec.startDateTime,
            effectiveOrigin,
            activeLec.orgAddress,
            resolvedMinutes,
            currentBufferRules
          );

          const updatedTravel: LectureItem = {
            ...latestTravel,
            summary: formatTravelSummary(traffic.departureTime, traffic.arrivalTargetTime),
            startDateTime: traffic.departureTime,
            endDateTime: traffic.arrivalTargetTime,
            organization: "",
            isTravelItem: true,
            isLecture: false,
            googleColorId: "8",
            colorPresetId: "gray-travel",
            relatedLectureId: activeLec.id,
            travelMinutes: resolvedMinutes,
            notes: `[권장 출발시간]\n출발지: ${effectiveOrigin}\n출발: ${format24HourTime(traffic.departureTime)}\n도착: ${format24HourTime(traffic.arrivalTargetTime)} (${traffic.arrivalBufferMinutes}분 전 도착)\n소요시간: ${resolvedMinutes}분`,
          };

          if (isStillTempTravel) {
            const res = await fetch("/api/calendar/events", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ items: [updatedTravel] }),
            });
            const data = await res.json();
            const savedTravel: LectureItem =
              data.success && data.items && data.items[0]
                ? {
                    ...updatedTravel,
                    ...data.items[0],
                    isTravelItem: true,
                    isLecture: false,
                    relatedLectureId: activeLec.id,
                    notes: updatedTravel.notes,
                  }
                : updatedTravel;

            const latest = lecturesRef.current;
            const lecStillActive = latest.some((it) => it.id === activeLec.id && it.isLecture && !it.isTravelItem);
            if (!lecStillActive) {
              // 생성 도중 본 강의가 삭제/해제된 경우 방금 생성된 구글 캘린더 출발일정 즉시 삭제
              if (savedTravel.id && !savedTravel.id.startsWith("travel_")) {
                fetch(`/api/calendar/events?id=${encodeURIComponent(savedTravel.id)}`, {
                  method: "DELETE",
                }).catch(() => {});
              }
              continue;
            }

            if (loadedYMRef.current === startYM) {
              saveToLocal(
                latest.map((item) => {
                  if (item.id === latestTravel.id || item.id === travelEvent.id) return savedTravel;
                  if (item.id === activeLec.id) return { ...item, travelMinutes: resolvedMinutes };
                  return item;
                }),
                startYM
              );
            }
          } else {
            await fetch("/api/calendar/events", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ item: updatedTravel }),
            });
            const latest = lecturesRef.current;
            const lecStillActive = latest.some((it) => it.id === activeLec.id && it.isLecture && !it.isTravelItem);
            if (!lecStillActive) {
              if (updatedTravel.id && !updatedTravel.id.startsWith("travel_")) {
                fetch(`/api/calendar/events?id=${encodeURIComponent(updatedTravel.id)}`, {
                  method: "DELETE",
                }).catch(() => {});
              }
              continue;
            }
            if (loadedYMRef.current === startYM) {
              saveToLocal(
                latest.map((item) => {
                  if (item.id === latestTravel.id || item.id === travelEvent.id) return updatedTravel;
                  if (item.id === activeLec.id) return { ...item, travelMinutes: resolvedMinutes };
                  return item;
                }),
                startYM
              );
            }
          }
        } catch (err) {
          console.warn("자동 출발일정 구글 캘린더 동기화 실패:", err);
        } finally {
          inFlightTravelSyncIdsRef.current.delete(lec.id);
        }
      }
    };

    runAutoTravelSync();

    return () => {
      isCancelled = true;
    };
  }, [lectures, originAddress, tmapApiKey, isLoading]);

  // 🚗 본 강의가 삭제된 잔여 출발일정 및 강의시간 경과 출발일정표 실시간 자동 감지 및 삭제 (30초마다 주기적 검사)
  useEffect(() => {
    const checkAndPurgePassedTravels = () => {
      // 구글 캘린더 최신 목록 동기화가 진행 중일 때는 구버전 데이터로 정리 작업이 돌지 않도록 건너뜀
      if (isSyncingInFlightRef.current) return;
      if (loadedYMRef.current !== currentYM) return;
      const autoDeleteEnabled = getSavedAutoDeletePassedTravel();
      const now = new Date();
      const currentList = lecturesRef.current;
      if (!currentList || currentList.length === 0) return;

      const validLectures = currentList.filter((it) => it.isLecture && !it.isTravelItem);
      const validLectureIds = new Set(validLectures.map((l) => l.id));

      const travelsToDelete: LectureItem[] = [];

      // 1. 자동 삭제가 활성화된 경우, 본 강의와 연관된 출발 일정 중 이동시간(종료시간)이 끝난 일정 수집
      if (autoDeleteEnabled) {
        const addedTravelIds = new Set<string>();
        validLectures.forEach((lec) => {
          const related = currentList.filter((it) => isRelatedTravelEvent(it, lec, validLectureIds));
          related.forEach((rel) => {
            if (!addedTravelIds.has(rel.id) && isLectureTimePassed(rel, now, "end")) {
              addedTravelIds.add(rel.id);
              travelsToDelete.push(rel);
            }
          });
        });
      }

      // 2. 사용자가 직접 등록한 출발/이동 일정이나 겹치는 기존 출발 일정이 임의로 삭제되지 않도록
      //    연관 강의를 찾지 못했다는 이유(!hasMatchingLecture)로 자동 삭제하지 않음
      //    (단, 임시 생성된 로컬 플레이스홀더 travel_ 중 연관 강의가 사라진 경우에만 로컬 정리)
      currentList.forEach((it) => {
        if (!(it.id || "").startsWith("travel_")) return;
        const hasMatchingLecture = validLectures.some((lec) =>
          isRelatedTravelEvent(it, lec, validLectureIds)
        );
        if (!hasMatchingLecture) {
          travelsToDelete.push(it);
        }
      });

      // 3. 강의 종료시간이 지난 미완료 강의 일정 자동 '강의 완료' 처리
      const newlyCompletedLectures: LectureItem[] = [];
      validLectures.forEach((lec) => {
        if (!lec.isCompleted && isLectureTimePassed(lec, now, "end")) {
          newlyCompletedLectures.push({ ...lec, isCompleted: true });
        }
      });

      if (travelsToDelete.length === 0 && newlyCompletedLectures.length === 0) return;

      const deleteIds = new Set(travelsToDelete.map((t) => t.id));
      const completedMap = new Map(newlyCompletedLectures.map((l) => [l.id, l]));
      const nextList = currentList
        .filter((it) => !deleteIds.has(it.id))
        .map((it) => completedMap.get(it.id) || it);

      // 화면 상태 및 로컬 스토리지 즉시 갱신
      lecturesRef.current = nextList;
      setLectures(nextList);
      safeSetLocalStorage(`lecture_events_${currentYM}`, JSON.stringify(nextList));

      // 구글 캘린더에 실제 등록되어 있는 일정이면 백그라운드 비동기 DELETE / PATCH 호출
      for (const t of travelsToDelete) {
        if (t.id && !t.id.startsWith("travel_") && !t.id.startsWith("local_")) {
          fetch(`/api/calendar/events?id=${encodeURIComponent(t.id)}`, {
            method: "DELETE",
          }).catch((err) => console.warn("실시간 지난 출발일정 구글 캘린더 삭제 실패:", err));
        }
      }
      if (newlyCompletedLectures.length > 0) {
        const syncTargets = newlyCompletedLectures.filter(
          (l) => l.id && !l.id.startsWith("travel_") && !l.id.startsWith("local_") && !l.id.startsWith("new_") && !l.id.startsWith("lec_")
        );
        if (syncTargets.length > 0) {
          fetch("/api/calendar/events", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ items: syncTargets }),
          }).catch((err) => console.warn("강의 종료시간 경과 자동 완료 구글 캘린더 동기화 실패:", err));
        }
      }
    };

    // 마운트 시 즉시 1회 실행 후 30초마다 지속 감지
    checkAndPurgePassedTravels();
    const intervalTimer = setInterval(checkAndPurgePassedTravels, 30000);
    return () => clearInterval(intervalTimer);
  }, [currentYM]);

  /**
   * 일정표에 있는 강의 일정(강의ON)에 대해 'T맵 출발시간 기준 계산' 실행 및 출발시간 일정표 정정
   * @param mode 'all' (전체 강의) | 'tomorrow' (내일 강의만)
   * @param skipConfirm 사용자 confirm 팝업을 건너뛸지 여부 (모달에서 이미 선택한 경우 true)
   * @param overrideOriginAddress 새로 변경된 기본 주소 직접 반영 (React 상태 비동기 커밋 지연 방지)
   */
  const handleBatchRecalculateTmap = async (
    mode: "all" | "tomorrow" = "all",
    skipConfirm = false,
    overrideOriginAddress?: string
  ) => {
    if (isBatchCalculatingTmap) return;

    // 현재 등록된 일정 중 강의ON(강의 일정)만 추출 (출발 일정 제외)
    const currentList = lecturesRef.current;
    const allLectures = currentList
      .filter((it) => it.isLecture && !it.isTravelItem)
      .sort((a, b) => new Date(a.startDateTime).getTime() - new Date(b.startDateTime).getTime());

    if (allLectures.length === 0) {
      alert(roleText("일정표에 등록된 강의 일정(강의ON)이 없습니다."));
      return;
    }

    const now = new Date();
    const todayStr = getKstDateString(now);
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const tomorrowStr = getKstDateString(tomorrow);

    let lectureList = allLectures;
    if (mode === "tomorrow") {
      // 오늘 및 내일 강의(강의ON) 일정 추출 (오늘 강의 포함)
      lectureList = allLectures.filter((it) => {
        const d = getKstDateString(new Date(it.startDateTime));
        return d === todayStr || d === tomorrowStr;
      });

      if (lectureList.length === 0) {
        alert(roleText(`오늘(${todayStr}) 및 내일(${tomorrowStr}) 예정된 강의 일정(강의ON)이 없습니다.`));
        return;
      }
    }

    if (!skipConfirm) {
      const confirmMsg =
        mode === "tomorrow"
          ? `오늘 및 내일(${todayStr} ~ ${tomorrowStr}) 예정된 총 ${lectureList.length}건의 강의 일정에 대해 '출발시간 다시계산'을 실행하시겠습니까?\n\n각 강의의 목적지와 시간 기준 T맵 예측 소요시간 및 도착 여유시간 버퍼를 적용하여 출발시간 일정표(🚗)를 정정하고 구글 캘린더에 동기화합니다.`
          : `일정표에 있는 총 ${lectureList.length}건의 모든 강의 일정에 대해 '출발시간 전체 다시계산'을 실행하시겠습니까?\n\n각 강의의 목적지와 날짜·시간 기준 T맵 예측 소요시간 및 도착 여유시간 버퍼를 적용하여 출발시간 일정표(🚗)를 정정하고 구글 캘린더에 동기화합니다.`;
      const confirmed = window.confirm(roleText(String(confirmMsg)));
      if (!confirmed) return;
    }

    // 변경 전 현재 상태를 버전 스냅샷으로 자동 백업
    const snapshotLabel =
      mode === "tomorrow"
        ? "내일까지 강의 T맵 출발시간 계산 전 백업"
        : "T맵 출발시간 일괄 계산 전 백업";
    saveVersionSnapshot(snapshotLabel, "batch_tmap", currentList, currentYM);
    pushUndoState(snapshotLabel, currentList);

    // 열려있는 모달 및 드롭다운 정리 (계산 도중 충돌 방지)
    setIsDetailModalOpen(false);
    setSelectedLecture(null);
    setIsAddMenuOpen(false);
    setIsMobileToolsOpen(false);
    setIsStatsModalOpen(false);
    setIsVersionModalOpen(false);
    setIsSettingsOpen(false);
    setIsRecalculatePromptOpen(false);
    cancelBatchTmapRef.current = false;

    setIsBatchCalculatingTmap(true);
    setBatchTmapProgress({
      current: 0,
      total: lectureList.length,
      statusText: `T맵 경로 계산을 준비 중입니다... (${mode === "tomorrow" ? "오늘~내일 일정" : "전체 일정"})`,
    });

    const bufferRules = getSavedArrivalBufferRules();
    const autoDeletePassedTravel = getSavedAutoDeletePassedTravel();
    let successCount = 0;
    let failCount = 0;
    let updatedLecturesList = [...currentList];
    const effectiveBaseOrigin = overrideOriginAddress || originAddressRef.current || originAddress;

    try {
      for (let i = 0; i < lectureList.length; i++) {
        // 사용자가 중단 요청을 한 경우 루프 탈출
        if (cancelBatchTmapRef.current) {
          break;
        }

        const lec = lectureList[i];
        const lectureTitle = lec.summary || lec.organization || "강의";

      // 💡 강의가 이미 시작되었거나 연관된 출발일정의 이동시간(종료시간)이 이미 지난 경우 재계산을 건너뛰고 기존 출발일정 정리
      if (autoDeletePassedTravel) {
        const relatedTravels = updatedLecturesList.filter((it) => isRelatedTravelEvent(it, lec));
        const hasPassedTravel = relatedTravels.some((t) => isLectureTimePassed(t, now, "end"));
        if (isLectureTimePassed(lec, now, "start") || hasPassedTravel) {
          if (relatedTravels.length > 0) {
            const deleteIds = new Set(relatedTravels.map((t) => t.id));
            updatedLecturesList = updatedLecturesList.filter((it) => !deleteIds.has(it.id));
            for (const rel of relatedTravels) {
              if (rel.id && !rel.id.startsWith("travel_") && !rel.id.startsWith("local_")) {
                fetch(`/api/calendar/events?id=${encodeURIComponent(rel.id)}`, {
                  method: "DELETE",
                }).catch((err) => console.warn("일괄 계산 중 지난 출발일정 삭제 실패:", err));
              }
            }
          }
          continue;
        }
      }

      setBatchTmapProgress({
        current: i + 1,
        total: lectureList.length,
        statusText: `[${i + 1}/${lectureList.length}] '${lectureTitle}' T맵 소요시간 계산 중...`,
      });

      // 1. 유효 출발지 판별 (당일 직전 강의가 있으면 직전 강의 장소 출발: 기관주소 최우선 > 기관명)
      const {
        originAddress: effectiveOrigin,
        originOrganization,
        originOrgAddress,
      } = getEffectiveOriginForLecture(
        lec,
        updatedLecturesList,
        effectiveBaseOrigin
      );

      const destQuery = extractDestinationQuery(lec);
      let resolvedMinutes = lec.travelMinutes || 45;
      let resolvedDestAddress = lec.orgAddress || "";

      // 2. 목적지 또는 기관 정보가 있으면 T맵 API (/api/traffic) 호출
      if (destQuery || lec.organization || lec.orgAddress) {
        try {
          const res = await fetch("/api/traffic", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              origin: effectiveOrigin || DEFAULT_ORIGIN_ADDRESS,
              originOrganization: originOrganization || "",
              originOrgAddress: originOrgAddress || "",
              destination: destQuery,
              organization: lec.organization || "",
              orgAddress: lec.orgAddress || "",
              lectureStartDateTime: lec.startDateTime,
              tmapApiKey,
              bufferRules,
            }),
          });
          const data = await res.json();
          if (data.success && typeof data.travelMinutes === "number") {
            resolvedMinutes = data.travelMinutes;
            if (!resolvedDestAddress && data.destAddress) {
              resolvedDestAddress = data.destAddress;
            }
          }
        } catch (err) {
          console.warn(`[${lectureTitle}] T맵 계산 실패:`, err);
        }
      }

      // 3. 권장 출발시간 및 도착 목표시간 산출 (도착 여유시간 버퍼 적용)
      const traffic = calculateDepartureSchedule(
        lec.startDateTime,
        effectiveOrigin,
        resolvedDestAddress,
        resolvedMinutes,
        bufferRules
      );

      // 4. 본 강의 업데이트 객체 생성
      const updatedLecture: LectureItem = {
        ...lec,
        travelMinutes: resolvedMinutes,
        orgAddress: resolvedDestAddress || lec.orgAddress,
      };

      // 5. 연관된 출발 일정(travelItem) 찾기 및 기존 일정 대체
      const relatedTravels = updatedLecturesList.filter((it) => isRelatedTravelEvent(it, lec));
      let updatedTravelItem: LectureItem;

      if (relatedTravels.length > 0) {
        // 기존 출발 일정 중 실제 구글 캘린더 ID를 가진 것을 우선 선택
        const primaryTravel =
          relatedTravels.find((t) => t.id && !t.id.startsWith("travel_")) ||
          relatedTravels[0];

        updatedTravelItem = {
          ...primaryTravel,
          summary: formatTravelSummary(traffic.departureTime, traffic.arrivalTargetTime),
          startDateTime: traffic.departureTime,
          endDateTime: traffic.arrivalTargetTime,
          organization: "",
          isTravelItem: true,
          isLecture: false,
          googleColorId: "8",
          colorPresetId: "gray-travel",
          relatedLectureId: lec.id,
          travelMinutes: resolvedMinutes,
          departureTime: traffic.departureTime,
          arrivalTargetTime: traffic.arrivalTargetTime,
          notes: `[권장 출발시간]\n출발지: ${effectiveOrigin}\n출발: ${format24HourTime(traffic.departureTime)}\n도착: ${format24HourTime(traffic.arrivalTargetTime)} (${traffic.arrivalBufferMinutes}분 전 도착)\n소요시간: ${resolvedMinutes}분`,
        };

        // primaryTravel을 제외한 나머지 중복 출발 일정 식별 및 제거
        const duplicateTravels = relatedTravels.filter((t) => t.id !== primaryTravel.id);
        const duplicateIds = new Set(duplicateTravels.map((t) => t.id));

        updatedLecturesList = updatedLecturesList
          .filter((it) => !duplicateIds.has(it.id))
          .map((it) => (it.id === primaryTravel.id ? updatedTravelItem : it));

        // 중복 출발 일정들은 구글 캘린더에서 비동기 삭제
        for (const dup of duplicateTravels) {
          if (dup.id && !dup.id.startsWith("travel_")) {
            fetch(`/api/calendar/events?id=${encodeURIComponent(dup.id)}`, {
              method: "DELETE",
            }).catch((err) => console.warn("일괄 계산 중복 출발일정 삭제 실패:", err));
          }
        }
      } else {
        updatedTravelItem = createTravelScheduleItem(
          updatedLecture,
          effectiveOrigin,
          bufferRules
        );
        updatedLecturesList = [updatedTravelItem, ...updatedLecturesList];
      }

      // 본 강의 교체
      updatedLecturesList = updatedLecturesList.map((it) => (it.id === lec.id ? updatedLecture : it));

      // 6. 구글 캘린더 동기화 전송
      try {
        // 출발 일정 동기화
        if ((updatedTravelItem.id || "").startsWith("travel_")) {
          const postRes = await fetch("/api/calendar/events", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ items: [updatedTravelItem] }),
          });
          const postData = await postRes.json();
          if (postData.success && postData.items && postData.items[0]) {
            const savedTravel = {
              ...updatedTravelItem,
              ...postData.items[0],
              isTravelItem: true,
              isLecture: false,
              relatedLectureId: lec.id,
            };
            updatedLecturesList = updatedLecturesList.map((it) =>
              it.id === updatedTravelItem.id ? savedTravel : it
            );
          }
        } else {
          await fetch("/api/calendar/events", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ item: updatedTravelItem }),
          });
        }

        // 본 강의 일정 수정 (임시/로컬 ID 제외)
        if (!lec.id.startsWith("new_") && !lec.id.startsWith("local_")) {
          await fetch("/api/calendar/events", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ item: updatedLecture }),
          });
        }

        successCount++;
      } catch (syncErr) {
        console.warn(`[${lectureTitle}] 구글 캘린더 동기화 실패:`, syncErr);
        failCount++;
      }

      // 로컬 스토리지 및 화면 중간 반영
      saveToLocal(updatedLecturesList);

      // T맵 API Rate Limit 및 브라우저 이벤트 루프를 위한 짧은 딜레이
      await new Promise((r) => setTimeout(r, 150));
      }

      if (cancelBatchTmapRef.current) {
        alert(
          roleText(String(`출발시간 일괄 계산이 중단되었습니다.\n(현재까지 완료: ${successCount}건${failCount > 0 ? `, 캘린더 동기화 실패: ${failCount}건` : ""})`))
        );
      } else {
        const successMsg =
          mode === "tomorrow"
            ? `✅ 오늘 및 내일(${todayStr} ~ ${tomorrowStr}) 총 ${lectureList.length}건의 강의 일정에 대해 T맵 출발시간 기준 계산이 완료되었습니다!\n(성공: ${successCount}건${failCount > 0 ? `, 캘린더 동기화 실패: ${failCount}건` : ""})\n\n출발시간 일정표(🚗)가 정상적으로 정정되었습니다.`
            : `✅ 총 ${lectureList.length}건의 강의 일정에 대해 T맵 출발시간 기준 계산이 완료되었습니다!\n(성공: ${successCount}건${failCount > 0 ? `, 캘린더 동기화 실패: ${failCount}건` : ""})\n\n모든 출발시간 일정표(🚗)가 정상적으로 정정되었습니다.`;
        alert(roleText(String(successMsg)));
      }
    } finally {
      setIsBatchCalculatingTmap(false);
      setBatchTmapProgress({ current: 0, total: 0, statusText: "" });
    }
  };

  /**
   * 모든 일정에 대해 최신 강의/일반 분류 판정 기준(docs/강의 판정기준.txt) 및 정제 파서를
   * 일괄 적용하고 로컬 및 구글 캘린더에 동기화 (비강의 일정에 잘못 붙은 출발 일정 자동 삭제 포함)
   */
  const handleBatchAutoParseAll = async () => {
    if (isBatchParsing) return;

    const currentList = lecturesRef.current;
    const nonTravelList = currentList.filter((it) => !it.isTravelItem);

    if (nonTravelList.length === 0) {
      alert(roleText(String("일정표에 등록된 일정이 없습니다.")));
      return;
    }

    const confirmed = window.confirm(
      roleText(String(`일정표의 모든 일정(총 ${nonTravelList.length}건)에 대해 최신 강의 판정 기준 및 자동 파싱(강의/일반 재분류, 기관명 정상화, 도로명 주소 분리, 실내 강의실 추출, 비강의 출발일정 정리 등)을 일괄 적용하고 구글 캘린더에 동기화하시겠습니까?`))
    );
    if (!confirmed) return;

    // 변경 전 현재 상태를 버전 스냅샷으로 자동 백업
    saveVersionSnapshot("전체 일정 자동 파싱 및 정제 전 백업", "batch_parse", currentList, currentYM);
    pushUndoState("전체 일정 자동 파싱", currentList);

    setIsBatchParsing(true);
    try {
      // 1. 먼저 각 비이동 일정에 대해 최신 판정 기준을 재평가하여 강의->일반 전환된 일정 식별
      const demotedToGeneralIds = new Set<string>();
      const reevaluatedList = currentList.map((it) => {
        if (it.isTravelItem) return it;
        const s = (it.summary || "").trim();
        const isExcluded = checkIfExcludedNonLectureEvent(s, it.rawDescription || "");
        const reparsed = parseLectureText({
          title: s,
          description: it.rawDescription || "",
          location: it.rawLocation || it.orgAddress || "",
        });
        const validOrg = isValidOrganizationName(it.organization)
          ? it.organization
          : (reparsed.organization || "");
        const evaluatedIsLec = checkIfLectureEvent(
          s,
          it.rawDescription || "",
          it.fee || reparsed.fee || 0,
          validOrg,
          {
            orgAddress: it.orgAddress || reparsed.orgAddress || "",
            contactPerson: it.contactPerson || reparsed.contactPerson || "",
            contactPhone1: it.contactPhone1 || reparsed.contactPhone1 || "",
            lectureLocation: it.lectureLocation || reparsed.lectureLocation || "",
            visitLocation: it.visitLocation || reparsed.visitLocation || "",
            parking: it.parking || reparsed.parking || "",
            googleColorId: it.googleColorId,
          }
        );

        // 💡 수동 조정 최상위 권한: 사용자가 명시적으로 강의 여부를 지정한 일정은 일괄 재평가에서도 변경하지 않음
        const nextIsLecture = it.manualLectureOverride !== undefined
          ? Boolean(it.isLecture)
          : isExcluded || !isEligibleLectureColor(it.googleColorId)
            ? false
            : evaluatedIsLec;
        if (it.isLecture && !nextIsLecture) {
          demotedToGeneralIds.add(it.id);
        }
        return {
          ...it,
          isLecture: nextIsLecture,
        };
      });

      // 2. 비강의(일반 일정)로 판정된 일정에 연결되어 있던 불필요한 출발 일정(🚗) 추출 및 구글 캘린더 삭제
      const orphanTravels = reevaluatedList.filter((it) => {
        if (!it.isTravelItem) return false;
        if (it.relatedLectureId && demotedToGeneralIds.has(it.relatedLectureId)) return true;
        return reevaluatedList.some(
          (demoted) => demotedToGeneralIds.has(demoted.id) && isRelatedTravelEvent(it, demoted)
        );
      });
      const orphanTravelIds = new Set(orphanTravels.map((t) => t.id));

      for (const orphan of orphanTravels) {
        if (orphan.id && !orphan.id.startsWith("travel_")) {
          fetch(`/api/calendar/events?id=${encodeURIComponent(orphan.id)}`, {
            method: "DELETE",
          }).catch((err) => console.warn("비강의 전환 출발일정 삭제 실패:", err));
        }
      }

      const filteredList = reevaluatedList.filter((it) => !orphanTravelIds.has(it.id));
      const sanitized = sanitizeLectures(filteredList);
      saveToLocal(sanitized);

      // 3. 구글 캘린더에 등록된 강의 일정 및 재분류된 일정들에 대해 순차 PATCH 동기화
      let patchedCount = 0;
      const lectureCountAfter = sanitized.filter((it) => it.isLecture && !it.isTravelItem).length;

      for (const item of sanitized) {
        if (item.isTravelItem) continue;
        if (!item.id || item.id.startsWith("new_") || item.id.startsWith("local_") || item.id.startsWith("lec_")) {
          continue;
        }
        if (!item.isLecture && !demotedToGeneralIds.has(item.id)) continue;

        try {
          await fetch("/api/calendar/events", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ item }),
          });
          patchedCount++;
        } catch (e) {
          console.warn(`[${item.summary}] 캘린더 패치 실패:`, e);
        }
      }

      alert(
        roleText(`✅ 전체 일정 판정 및 정제가 완료되었습니다!\n- 분류된 강의 일정: ${lectureCountAfter}건\n- 비강의 전환 및 정리: ${demotedToGeneralIds.size}건\n- 구글 캘린더 동기화: ${patchedCount}건`)
      );
    } catch (err: any) {
      alert(roleText(String("일괄 파싱 중 오류가 발생했습니다: " + (err?.message || err))));
    } finally {
      setIsBatchParsing(false);
    }
  };

  /**
   * 단일 일정 업데이트 및 강의ON/OFF에 따른 출발시간 일정표 자동 기록/삭제
   */
  const handleUpdateLecture = async (updated: LectureItem, syncTravel: boolean = true) => {
    if (isBatchCalculatingTmap) {
      alert(roleText(String("출발시간을 계산중입니다. 잠시만 기다려주세요.")));
      return;
    }

    // 변경 전 현재 상태를 버전 스냅샷으로 자동 백업
    if (lecturesRef.current && lecturesRef.current.length > 0) {
      const isNew =
        (updated.id || "").startsWith("new_") ||
        (updated.id || "").startsWith("lec_") ||
        (updated.id || "").startsWith("local_");
      const label = isNew
        ? `새 일정 추가 전: ${updated.summary || "일정"}`
        : `일정 수정 전: ${updated.summary || "일정"}`;
      saveVersionSnapshot(label, "update", lecturesRef.current, currentYM);
      pushUndoState(updated.summary || "일정 수정", lecturesRef.current);
    }

    const nowIso = new Date().toISOString();
    // 💡 로컬에는 0ms 즉각 반영하여 연속 수정 시 버벅거림을 차단하고,
    //    동시에 백그라운드 비차단 PATCH 큐(queueAndExecuteEventPatch)로 구글 캘린더에도 즉시 반영 보장
    const targetItem: LectureItem = {
      ...updated,
      updatedAt: nowIso,
      pendingLocalSync: true,
    } as any;

    const currentLectures = lecturesRef.current;
    const prevItem = currentLectures.find((it) => it.id === targetItem.id);
    const existsInList = Boolean(prevItem);
    let nextList = existsInList
      ? currentLectures.map((it) => (it.id === targetItem.id ? targetItem : it))
      : [targetItem, ...currentLectures];

    const itemsToPatchImmediately: LectureItem[] = [targetItem];

    // 1. '강의ON'이 설정된 경우 -> 출발시간 일정표 로컬 즉시 생성/대체 및 함께 이동
    if (targetItem.isLecture && syncTravel && targetItem.hasTravelEvent !== false) {
      const { originAddress: effectiveOrigin } = getEffectiveOriginForLecture(
        targetItem,
        nextList,
        originAddress
      );

      const savedRules = getSavedArrivalBufferRules();
      const traffic = calculateDepartureSchedule(
        targetItem.startDateTime,
        effectiveOrigin,
        targetItem.orgAddress,
        targetItem.travelMinutes || 45,
        savedRules
      );

      // 💡 강의를 다른 날짜나 시간대로 이동했을 때도 이동 전 위치(prevItem)에 있던 기존 출발 일정을 놓치지 않고 함께 찾아 이동!
      const relatedTravels = nextList.filter(
        (it) =>
          isRelatedTravelEvent(it, targetItem) ||
          (prevItem ? isRelatedTravelEvent(it, prevItem) : false)
      );

      if (relatedTravels.length > 0) {
        const sortedRelated = [...relatedTravels].sort((a, b) => {
          const aReal = a.id && !a.id.startsWith("travel_") ? 1 : 0;
          const bReal = b.id && !b.id.startsWith("travel_") ? 1 : 0;
          if (aReal !== bReal) return bReal - aReal;
          const aUpd = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
          const bUpd = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
          return bUpd - aUpd;
        });
        const primaryTravel = sortedRelated[0];

        const updatedTravel: LectureItem = {
          ...primaryTravel,
          summary: formatTravelSummary(traffic.departureTime, traffic.arrivalTargetTime),
          startDateTime: traffic.departureTime,
          endDateTime: traffic.arrivalTargetTime,
          organization: "",
          isTravelItem: true,
          isLecture: false,
          googleColorId: "8",
          colorPresetId: "gray-travel",
          relatedLectureId: targetItem.id,
          travelMinutes: traffic.travelMinutes,
          departureTime: traffic.departureTime,
          arrivalTargetTime: traffic.arrivalTargetTime,
          notes: `[권장 출발시간]\n출발지: ${effectiveOrigin}\n출발: ${format24HourTime(traffic.departureTime)}\n도착: ${format24HourTime(traffic.arrivalTargetTime)} (${traffic.arrivalBufferMinutes}분 전 도착)\n소요시간: ${traffic.travelMinutes}분`,
          updatedAt: nowIso,
          pendingLocalSync: true,
        } as any;

        itemsToPatchImmediately.push(updatedTravel);

        // 💡 기존에 등록되어 있던 다른 중복 출발 일정(이동 전 위치 잔여 배지 포함) 정리
        const duplicateTravels = relatedTravels.filter((t) => t.id !== primaryTravel.id);
        const duplicateIds = new Set(duplicateTravels.map((t) => t.id));
        const realDupIdsToDelete = duplicateTravels
          .map((t) => t.id)
          .filter((id) => Boolean(id) && !id.startsWith("travel_"));
        if (realDupIdsToDelete.length > 0) {
          queueAndExecuteEventDelete(realDupIdsToDelete);
        }

        nextList = nextList
          .filter((it) => !duplicateIds.has(it.id))
          .map((it) => (it.id === primaryTravel.id ? updatedTravel : it));
      } else {
        const newTravelItem = {
          ...createTravelScheduleItem(targetItem, effectiveOrigin, savedRules),
          updatedAt: nowIso,
          pendingLocalSync: true,
        } as any;
        nextList = [newTravelItem, ...nextList];
      }
    } else if (!targetItem.isLecture || targetItem.hasTravelEvent === false) {
      // 2. '강의ON'이 해제(일반OFF)된 경우 -> 연관되어 있던 출발시간 일정표(이동 전 위치 포함) 삭제
      const travelsToDelete = nextList.filter(
        (it) =>
          isRelatedTravelEvent(it, targetItem) ||
          (prevItem ? isRelatedTravelEvent(it, prevItem) : false)
      );
      if (travelsToDelete.length > 0) {
        const deleteIds = new Set(travelsToDelete.map((t) => t.id));
        const googleIdsToDelete = travelsToDelete
          .map((t) => t.id)
          .filter((id) => Boolean(id) && !id.startsWith("travel_"));
        if (googleIdsToDelete.length > 0) {
          queueAndExecuteEventDelete(googleIdsToDelete);
        }
        nextList = nextList.filter((it) => !deleteIds.has(it.id));
      }
    }

    // 다른 연월(타월)로 날짜가 이동된 경우, 이동된 대상 연월의 캐시 및 로컬 스토리지에도 즉시 반영하여 유실 방지
    const targetRange = getEventDateRange(targetItem.startDateTime, targetItem.endDateTime);
    const movedYM = targetRange ? targetRange.startDayStr.slice(0, 7) : "";
    if (movedYM && /^\d{4}-\d{2}$/.test(movedYM) && movedYM !== currentYM) {
      try {
        const destKey = `lecture_events_${movedYM}`;
        const existingDest =
          monthMemoryCacheRef.current.get(movedYM) ||
          (() => {
            const raw = localStorage.getItem(destKey);
            return raw ? JSON.parse(raw) : [];
          })();
        const movedItems = nextList.filter(
          (it) =>
            it.id === targetItem.id ||
            itemsToPatchImmediately.some((p) => p.id === it.id)
        );
        const mergedDest = [
          ...movedItems,
          ...(Array.isArray(existingDest)
            ? existingDest.filter((d: LectureItem) => !movedItems.some((m) => m.id === d?.id))
            : []),
        ];
        const cleanedDest = sanitizeLectures(filterLecturesForMonth(mergedDest, movedYM));
        monthMemoryCacheRef.current.set(movedYM, cleanedDest);
        safeSetLocalStorage(destKey, JSON.stringify(cleanedDest));
      } catch (e) {
        console.warn("타월 이동 일정 캐시 반영 중 오류:", e);
      }
    }

    saveToLocal(nextList);

    // 💡 수정/이동된 일정(본 강의 및 함께 이동된 출발 일정)을 백그라운드에서 즉시 구글 캘린더에 PATCH 전송
    queueAndExecuteEventPatch(itemsToPatchImmediately);

    // 신규 미등록 일정(new_, lec_, local_)인 경우에는 빠르게 POST 동기화가 일어나도록 타이머 단축
    const isNewLocalItem =
      (targetItem.id || "").startsWith("new_") ||
      (targetItem.id || "").startsWith("lec_") ||
      (targetItem.id || "").startsWith("local_");
    scheduleIdleAutoSync(isNewLocalItem ? 1500 : IDLE_SYNC_DELAY_MS);
  };

  /**
   * 단일 일정 삭제 (0ms 로컬 즉각 반영 + 백그라운드 비차단 즉시 구글 캘린더 삭제 + 영구 삭제 큐로 부활 원천 차단)
   */
  const handleDeleteLecture = async (item: LectureItem) => {
    if (isBatchCalculatingTmap) {
      alert(roleText(String("출발시간을 계산중입니다. 잠시만 기다려주세요.")));
      return;
    }

    const currentList = lecturesRef.current && lecturesRef.current.length > 0 ? lecturesRef.current : lectures;

    // 삭제 전 현재 상태를 버전 스냅샷으로 자동 백업
    if (currentList.length > 0) {
      saveVersionSnapshot(`일정 삭제 전: ${item.summary || "일정"}`, "delete", currentList, currentYM);
      pushUndoState(`삭제: ${item.summary || "일정"}`, currentList);
    }

    const isDeletingTravelOnly =
      Boolean(item.isTravelItem) ||
      (item.id || "").startsWith("travel_") ||
      (item.summary || "").trim().startsWith("🚗") ||
      (item.summary || "").trim().startsWith("[출발]");

    const relatedTravels = isDeletingTravelOnly
      ? []
      : currentList.filter((it) => isRelatedTravelEvent(it, item));
    const relatedIds = new Set(relatedTravels.map((t) => t.id));

    // 1. 상태 및 로컬 스토리지에서 삭제 (0ms 즉각 반영)
    //    만약 출발 일정(🚗)만 단독 삭제한 경우, 연결된 본 강의의 hasTravelEvent를 false로 설정하여
    //    sanitizeLectures 및 runAutoTravelSync가 삭제된 출발 일정을 즉시 재생성(부활)하지 않도록 처리
    const nowIso = new Date().toISOString();
    const updatedParentLectures: LectureItem[] = [];
    const nextList = currentList
      .filter((it) => it.id !== item.id && !relatedIds.has(it.id))
      .map((it) => {
        if (isDeletingTravelOnly && it.isLecture && !it.isTravelItem && isRelatedTravelEvent(item, it)) {
          const updatedParent: LectureItem = {
            ...it,
            hasTravelEvent: false,
            updatedAt: nowIso,
            pendingLocalSync: true,
          } as any;
          updatedParentLectures.push(updatedParent);
          return updatedParent;
        }
        return it;
      });
    saveToLocal(nextList);

    if (updatedParentLectures.length > 0) {
      queueAndExecuteEventPatch(updatedParentLectures);
    }

    // 2. 삭제할 구글 ID들을 로컬 스토리지 기반 삭제 큐/블랙리스트에 즉시 기록하고 백그라운드에서 비차단 삭제 전송
    const idsToDelete = [item.id, ...relatedTravels.map((t) => t.id)].filter(Boolean);
    queueAndExecuteEventDelete(idsToDelete);

    scheduleIdleAutoSync(IDLE_SYNC_DELAY_MS);
  };

  // 💡 강의 완료 토글 핸들러: 로컬 즉각 반영 + handleUpdateLecture 내 queueAndExecuteEventPatch로 구글 캘린더 즉시 백그라운드 동기화
  const handleToggleCompleted = async (e: React.MouseEvent, item: LectureItem) => {
    e.stopPropagation();
    const nextCompleted = !item.isCompleted;
    const nowIso = new Date().toISOString();
    const updated: LectureItem = {
      ...item,
      isCompleted: nextCompleted,
      updatedAt: nowIso,
    };
    await handleUpdateLecture(updated, false);
  };

  // 💡 수납 완료 토글 핸들러: 로컬 즉각 반영 + handleUpdateLecture 내 queueAndExecuteEventPatch로 구글 캘린더 즉시 백그라운드 동기화
  const handleTogglePaid = async (e: React.MouseEvent, item: LectureItem) => {
    e.stopPropagation();
    const nextIsPaid = !item.isPaid;
    const nowIso = new Date().toISOString();
    const updated: LectureItem = {
      ...item,
      isPaid: nextIsPaid,
      paidDate: nextIsPaid ? item.paidDate : "",
      updatedAt: nowIso,
    };
    await handleUpdateLecture(updated, false);
  };

  const handleBatchImport = async (rawItems: Partial<LectureItem>[]) => {
    try {
      // 연속강의(10~20분 차이)가 남아있을 경우 1개의 긴 일정으로 병합 보장
      const mergedRawItems = mergeConsecutiveLectures(rawItems, { maxGapMinutes: 30 });

      // 일괄 추가 전 현재 상태를 버전 스냅샷으로 자동 백업
      if (lecturesRef.current && lecturesRef.current.length > 0) {
        saveVersionSnapshot(`일정 일괄 추가 전 백업 (${mergedRawItems.length}건)`, "batch_import", lecturesRef.current, currentYM);
        pushUndoState(`일괄 추가 (${mergedRawItems.length}건)`, lecturesRef.current);
      }

      const currentBufferRules = getSavedArrivalBufferRules();
      const lecturesToCreate: Partial<LectureItem>[] = [];

      for (const it of mergedRawItems) {
        const parsedStart = it.startDateTime ? new Date(it.startDateTime) : new Date();
        const safeStart = isNaN(parsedStart.getTime()) ? new Date() : parsedStart;
        const parsedEnd = it.endDateTime ? new Date(it.endDateTime) : new Date(safeStart.getTime() + 3600000);
        const safeEnd =
          isNaN(parsedEnd.getTime()) || parsedEnd.getTime() <= safeStart.getTime()
            ? new Date(safeStart.getTime() + 3600000)
            : parsedEnd;

        const fullItem: LectureItem = {
          id: it.id || "lec_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7),
          summary: it.summary || `[강의] ${it.organization || "출강"}`,
          startDateTime: safeStart.toISOString(),
          endDateTime: safeEnd.toISOString(),
          organization: it.organization || "",
          orgAddress: it.orgAddress || "",
          contactPerson: it.contactPerson || "",
          contactPhone1: it.contactPhone1 || "",
          contactPhone2: it.contactPhone2 || "",
          visitLocation: it.visitLocation || "",
          lectureLocation: it.lectureLocation || "",
          targetAgeOrGrade: it.targetAgeOrGrade || "",
          targetHeadcount: it.targetHeadcount || "",
          fee: it.fee || 0,
          parking: it.parking || "",
          supplies: it.supplies || "",
          notes: it.notes || "",
          isCompleted: false,
          isPaid: false,
          colorPresetId: "blue-modern",
          isLecture: true,
          hasTravelEvent: true,
          travelMinutes: it.travelMinutes || 45,
        };

        // 일괄 등록 시에도 강의 날짜 및 출발시간(도착 여유시간 목표) 기준 T맵 예측 소요시간 산출
        const destQuery = extractDestinationQuery(fullItem);
        if (destQuery || fullItem.organization || fullItem.orgAddress) {
          try {
            const trafficRes = await fetch("/api/traffic", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                origin: originAddress || DEFAULT_ORIGIN_ADDRESS,
                destination: destQuery,
                organization: fullItem.organization,
                orgAddress: fullItem.orgAddress,
                lectureStartDateTime: fullItem.startDateTime,
                tmapApiKey,
                bufferRules: currentBufferRules,
              }),
            });
            const trafficData = await trafficRes.json();
            if (trafficData.success && typeof trafficData.travelMinutes === "number") {
              fullItem.travelMinutes = trafficData.travelMinutes;
              if (!fullItem.orgAddress && trafficData.destAddress && isLikelyAddress(trafficData.destAddress)) {
                fullItem.orgAddress = trafficData.destAddress;
              }
            }
          } catch (trafficErr) {
            console.warn("일괄 등록 중 T맵 예측 소요시간 조회 실패:", trafficErr);
          }
        }

        lecturesToCreate.push(fullItem);
      }

      // 1. 본 강의 일정들을 먼저 구글 캘린더에 생성하여 고유 구글 이벤트 ID를 확보
      const lecRes = await fetch("/api/calendar/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: lecturesToCreate }),
      });
      const lecData = await lecRes.json();
      if (!lecData.success) {
        throw new Error(lecData.message || "구글 캘린더 강의 등록 실패");
      }
      const savedLectures: LectureItem[] =
        Array.isArray(lecData.items) && lecData.items.length > 0
          ? lecData.items
          : (lecturesToCreate as LectureItem[]);

      // 2. 발급받은 실제 구글 캘린더 강의 ID를 연동하여 출발 일정 생성 (ID 불일치로 인한 중복 생성 원천 차단)
      const travelItemsToCreate: LectureItem[] = [];
      for (const savedLec of savedLectures) {
        const { originAddress: effectiveOrigin } = getEffectiveOriginForLecture(
          savedLec,
          savedLectures,
          originAddress
        );
        const travel = createTravelScheduleItem(savedLec, effectiveOrigin, currentBufferRules);
        travel.relatedLectureId = savedLec.id; // 실제 구글 캘린더 ID로 100% 일치 바인딩!
        travelItemsToCreate.push(travel);
      }

      // 3. 생성된 출발 일정들을 구글 캘린더에 생성
      const travelRes = await fetch("/api/calendar/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: travelItemsToCreate }),
      });
      const travelData = await travelRes.json();
      const savedTravels: LectureItem[] =
        travelData.success && Array.isArray(travelData.items) && travelData.items.length > 0
          ? travelData.items
          : travelItemsToCreate;

      // 💡 기존 캘린더에 등록된 과거 일정과 시간이 겹치더라도 기존 일정을 삭제하지 않고 둘 다 유지
      const nextList = [...savedTravels, ...savedLectures, ...lectures];
      saveToLocal(nextList);
      scheduleIdleAutoSync(IDLE_SYNC_DELAY_MS);
      alert(roleText(`총 ${savedLectures.length}건의 강의와 출발 일정이 구글 캘린더에 성공적으로 등록되었습니다.`));
    } catch (e: any) {
      alert(roleText(String("일괄 등록 중 오류가 발생했습니다: " + (e?.message || e))));
    }
  };

  /**
   * 일정 수정 버전 복원(되돌리기) 핸들러
   */
  const handleRestoreVersion = async (
    snapshot: CalendarVersionSnapshot,
    syncToGoogle: boolean
  ) => {
    const currentList = lecturesRef.current;

    // 1. 안전장치: 현재 상태를 '되돌리기 직전 상태 백업'으로 먼저 안전하게 보관
    if (currentList && currentList.length > 0) {
      saveVersionSnapshot(
        `되돌리기 직전 상태 백업 (${snapshot.formattedTime}으로 복원 전)`,
        "rollback",
        currentList,
        currentYM
      );
    }

    // 2. 화면 및 로컬 스토리지 상태를 스냅샷의 일정 데이터로 즉시 복원 (삭제 블랙리스트 해제 포함)
    const targetLectures = snapshot.lectures || [];
    unmarkDeletedEventIds(targetLectures.map((it) => it.id));
    saveToLocal(targetLectures);
    scheduleIdleAutoSync(IDLE_SYNC_DELAY_MS);

    // 3. 구글 캘린더 동기화 옵션이 켜져있고 로그인되어 있는 경우
    if (syncToGoogle && status === "authenticated" && (session as any)?.accessToken) {
      try {
        const targetIds = new Set(targetLectures.map((it) => it.id));
        // 현재는 존재하지만 복원 시점에는 없던 일정 식별 후 구글 캘린더에서 삭제
        const itemsToDelete = currentList.filter(
          (cur) =>
            cur.id &&
            !cur.id.startsWith("lec_") &&
            !cur.id.startsWith("new_") &&
            !cur.id.startsWith("local_") &&
            !targetIds.has(cur.id)
        );

        for (const delItem of itemsToDelete) {
          fetch(`/api/calendar/events?id=${encodeURIComponent(delItem.id)}`, {
            method: "DELETE",
          }).catch((err) => console.warn(`[복원 동기화] 일정(${delItem.id}) 삭제 오류:`, err));
        }

        // 복원 대상 중 실제 구글 캘린더에 존재하던 일정은 PATCH 업데이트
        const existingItemsToSync = targetLectures.filter(
          (it) =>
            it.id &&
            !it.id.startsWith("lec_") &&
            !it.id.startsWith("new_") &&
            !it.id.startsWith("local_") &&
            !it.id.startsWith("travel_")
        );
        for (const item of existingItemsToSync) {
          fetch("/api/calendar/events", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ item }),
          }).catch((err) => console.warn(`[복원 동기화] 일정(${item.id}) 패치 오류:`, err));
        }

        // 신규로 생성되어야 하는 일정들은 POST 일괄 등록
        const newItemsToCreate = targetLectures.filter(
          (it) =>
            !it.id ||
            it.id.startsWith("lec_") ||
            it.id.startsWith("new_") ||
            it.id.startsWith("local_")
        );
        if (newItemsToCreate.length > 0) {
          fetch("/api/calendar/events", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ items: newItemsToCreate }),
          }).catch((err) => console.warn("[복원 동기화] 신규 일정 일괄 생성 실패:", err));
        }
      } catch (err) {
        console.error("구글 캘린더 복원 동기화 오류:", err);
      }
    }
  };

  /**
   * ↩ 일정표 수정을 잘못했을 때 바로 이전 상태로 1칸 되돌리는 핸들러 (PC/스마트폰 공통)
   */
  const handleUndoLastAction = async () => {
    if (undoStack.length === 0) return;

    const lastSnapshot = undoStack[undoStack.length - 1];
    const currentList = lecturesRef.current;
    const targetLectures = lastSnapshot.lectures || [];

    // 1. 스택에서 마지막 상태 pop 및 화면/로컬스토리지 즉시 복원 (삭제 블랙리스트 해제 포함)
    setUndoStack((prev) => prev.slice(0, -1));
    unmarkDeletedEventIds(targetLectures.map((it) => it.id));
    saveToLocal(targetLectures);
    scheduleIdleAutoSync(IDLE_SYNC_DELAY_MS);

    // 2. 토스트 안내 표시
    if (undoToastTimerRef.current) clearTimeout(undoToastTimerRef.current);
    setUndoToast(`↩ 되돌리기 완료: ${lastSnapshot.label}`);
    undoToastTimerRef.current = setTimeout(() => {
      setUndoToast("");
    }, 2800);

    // 3. 구글 캘린더에 변경된 항목만 빠르게 차분(Diff) 동기화
    if (status === "authenticated" && (session as any)?.accessToken) {
      try {
        const currentMap = new Map(currentList.map((it) => [it.id, it]));
        const targetMap = new Map(targetLectures.map((it) => [it.id, it]));

        // (a) 방금 추가되었다가 취소되어야 할 일정 -> DELETE
        for (const cur of currentList) {
          if (
            cur.id &&
            !cur.id.startsWith("lec_") &&
            !cur.id.startsWith("new_") &&
            !cur.id.startsWith("local_") &&
            !cur.id.startsWith("travel_") &&
            !targetMap.has(cur.id)
          ) {
            fetch(`/api/calendar/events?id=${encodeURIComponent(cur.id)}`, {
              method: "DELETE",
            }).catch((err) => console.warn(`[되돌리기] 추가 취소 일정(${cur.id}) 삭제 실패:`, err));
          }
        }

        // (b) 방금 수정되었다가 이전 값으로 되돌려야 할 일정 -> PATCH
        // (c) 방금 삭제되었다가 다시 복구되어야 할 일정 -> POST
        const itemsToRecreate: LectureItem[] = [];
        for (const target of targetLectures) {
          const cur = currentMap.get(target.id);
          if (!cur) {
            if (!target.isTravelItem) {
              itemsToRecreate.push(target);
            }
          } else {
            const changed =
              cur.startDateTime !== target.startDateTime ||
              cur.endDateTime !== target.endDateTime ||
              cur.summary !== target.summary ||
              cur.isLecture !== target.isLecture ||
              cur.isCompleted !== target.isCompleted ||
              cur.isPaid !== target.isPaid ||
              cur.fee !== target.fee ||
              cur.organization !== target.organization ||
              cur.orgAddress !== target.orgAddress ||
              cur.lectureLocation !== target.lectureLocation ||
              cur.notes !== target.notes;
            if (
              changed &&
              target.id &&
              !target.id.startsWith("lec_") &&
              !target.id.startsWith("new_") &&
              !target.id.startsWith("local_") &&
              !target.id.startsWith("travel_")
            ) {
              fetch("/api/calendar/events", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ item: target }),
              }).catch((err) => console.warn(`[되돌리기] 일정(${target.id}) 복원 패치 실패:`, err));
            }
          }
        }

        if (itemsToRecreate.length > 0) {
          fetch("/api/calendar/events", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ items: itemsToRecreate }),
          }).catch((err) => console.warn("[되돌리기] 삭제 일정 복구 생성 실패:", err));
        }
      } catch (err) {
        console.warn("되돌리기 구글 캘린더 동기화 오류:", err);
      }
    }
  };

  /**
   * 사용자 수동 백업 핸들러
   */
  const handleManualBackup = (label: string) => {
    const currentList = lecturesRef.current;
    if (!currentList || currentList.length === 0) {
      alert(roleText(String("백업할 일정이 없습니다.")));
      return;
    }
    saveVersionSnapshot(label || "사용자 수동 백업", "manual_backup", currentList, currentYM);
  };

  const handleImageParsed = (items: Partial<LectureItem>[], meta?: ParseImageMeta) => {
    setBatchItems(items);
    setBatchParseMeta(meta || null);
    setIsBatchModalOpen(true);
  };

  // '+ 새 강의 등록' 드롭다운 외부 클릭 시 닫기
  useEffect(() => {
    if (!isAddMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        mobileAddMenuRef.current &&
        !mobileAddMenuRef.current.contains(target) &&
        desktopAddMenuRef.current &&
        !desktopAddMenuRef.current.contains(target)
      ) {
        setIsAddMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handleClickOutside);
    return () => window.removeEventListener("mousedown", handleClickOutside);
  }, [isAddMenuOpen]);

  // ✨ AI 프롬프트 강의 등록 모달 열기
  const handleOpenAiPrompt = () => {
    setIsAddMenuOpen(false);
    pushModalHistoryStep();
    setIsAiPromptModalOpen(true);
  };

  // 직접 입력 강의 등록 모달 열기
  const handleOpenDirectAdd = () => {
    setIsAddMenuOpen(false);
    const newItem: LectureItem = {
      id: "new_" + Date.now(),
      summary: "",
      startDateTime: new Date().toISOString(),
      endDateTime: new Date(Date.now() + 3600000).toISOString(),
      organization: "",
      orgAddress: "",
      contactPerson: "",
      contactPhone1: "",
      contactPhone2: "",
      visitLocation: "",
      lectureLocation: "",
      fee: 0,
      parking: "",
      supplies: "",
      notes: "",
      isCompleted: false,
      isPaid: false,
      colorPresetId: "blue-modern",
      isLecture: true,
      hasTravelEvent: true,
      travelMinutes: 45,
    };
    pushModalHistoryStep();
    setSelectedLecture(newItem);
    setIsDetailModalOpen(true);
  };

  const handlePrev = () => {
    if (viewMode === "week") {
      setCurrentDate((prev) => subWeeks(prev, 1));
    } else {
      setCurrentDate((prev) => subMonths(prev, 1));
    }
  };

  const handleNext = () => {
    if (viewMode === "week") {
      setCurrentDate((prev) => addWeeks(prev, 1));
    } else {
      setCurrentDate((prev) => addMonths(prev, 1));
    }
  };

  // 🗓️ 통계 및 캘린더 월 단위 직접 이동 핸들러 (항상 1개월 단위)
  const handlePrevMonth = () => {
    setCurrentDate((prev) => subMonths(prev, 1));
  };

  const handleNextMonth = () => {
    setCurrentDate((prev) => addMonths(prev, 1));
  };

  // 🗓️ 기준 월(currentDate)에 속하는 유효 강의 목록 필터링 (월단위 통계 및 모달용)
  const currentMonthLectures = useMemo(() => {
    const targetYear = currentDate.getFullYear();
    const targetMonth = currentDate.getMonth();

    return lectures.filter((it) => {
      // 출발 일정 제외
      if (it.isTravelItem) return false;
      const s = (it.summary || "").trim();
      if (s.startsWith("🚗") || s.startsWith("[출발]") || s.includes("출발 (권장)")) return false;
      if ((it.id || "").startsWith("travel_")) return false;

      // 강의 일정이 아니면 통계 대상 제외
      if (!it.isLecture) return false;

      // 해당 월 시작일시 일치 여부 확인
      if (!it.startDateTime) return false;
      const d = new Date(it.startDateTime);
      if (isNaN(d.getTime())) return false;
      return d.getFullYear() === targetYear && d.getMonth() === targetMonth;
    });
  }, [lectures, currentDate]);

  // 📊 기준 월 기준 정산 및 수납 현황 통계
  const stats: MonthlyStats = useMemo(() => {
    let totalFee = 0;
    let paidFee = 0;
    let unpaidFee = 0;
    let completedCount = 0;
    let paidCount = 0;
    const totalCount = currentMonthLectures.length;

    currentMonthLectures.forEach((it) => {
      // 강의 1개당 200만 원을 초과하는 숫자는 계좌/사업자번호 등 오인식이므로 0 처리 (MAX_LECTURE_FEE = 2,000,000)
      const fee = sanitizeLectureFee(it.fee || 0);
      totalFee += fee;
      if (it.isPaid) {
        paidFee += fee;
        paidCount++;
      } else {
        unpaidFee += fee;
      }
      if (it.isCompleted) {
        completedCount++;
      }
    });

    return {
      totalFee,
      paidFee,
      unpaidFee,
      totalCount,
      completedCount,
      paidCount,
    };
  }, [currentMonthLectures]);

  const filteredLectures = useMemo(() => {
    const trimmedQuery = searchQuery.trim().toLowerCase();

    // 1단계: 검색어에 매칭되는 강의 ID 수집 (출발 일정 연동용)
    const matchedLectureIds = new Set<string>();
    if (trimmedQuery) {
      lectures.forEach((it) => {
        if (!it.isTravelItem && matchLectureSearch(it, trimmedQuery)) {
          matchedLectureIds.add(it.id);
        }
      });
    }

    return lectures.filter((it) => {
      const s = (it.summary || "").trim();
      const isTravel =
        Boolean(it.isTravelItem) ||
        (it.id || "").startsWith("travel_") ||
        s.startsWith("🚗") ||
        s.startsWith("[출발]") ||
        s.includes("출발 (권장)");

      // 월간 캘린더에서는 출발지/이동 일정표를 필수적으로 숨김
      if (viewMode === "month" && isTravel) {
        return false;
      }

      // 검색어가 있는 경우 검색 필터링 적용
      if (trimmedQuery) {
        if (isTravel) {
          // 해당 출발 일정이 검색된 강의와 연동되어 있거나, 출발 일정 자체에 검색어가 매칭되는 경우만 표시
          const isRelatedToMatched =
            (it.relatedLectureId && matchedLectureIds.has(it.relatedLectureId)) ||
            (it.id && it.id.startsWith("travel_") && matchedLectureIds.has(it.id.replace("travel_", "")));
          const selfMatch = matchLectureSearch(it, trimmedQuery);
          if (!isRelatedToMatched && !selfMatch) {
            return false;
          }
        } else {
          // 일반/강의 일정: 검색어와 매칭되지 않으면 제외
          if (!matchLectureSearch(it, trimmedQuery)) {
            return false;
          }
        }
      }

      // 주간 캘린더에서는 강의ON 일정에 연동된 출발일정(isTravel)이 무조건 함께 표시되도록 보장
      if (viewMode === "week" && isTravel) {
        return true;
      }

      // 💡 주간 캘린더 상단 '종일' 영역에 표시되는 종일/다일 일정(휴일, 출장, 귀향귀가 등)은 '강의만 보기' 필터로 인해 숨겨지지 않도록 보장
      const range = getEventDateRange(it.startDateTime, it.endDateTime);
      if (viewMode === "week" && range && (range.isAllDay || range.isMultiDay)) {
        return true;
      }

      // 주간/월간 공통: '강의 일정만 보기' 체크 시 강의 일정만 표시
      if (monthlyLectureOnly && !it.isLecture) {
        return false;
      }

      if (filter === "completed") return Boolean(it.isLecture && it.isCompleted);
      if (filter === "uncompleted") return Boolean(it.isLecture && !it.isCompleted);
      if (filter === "paid") return Boolean(it.isLecture && it.isPaid);
      if (filter === "unpaid") return Boolean(it.isLecture && !it.isPaid);
      return true;
    });
  }, [lectures, filter, viewMode, monthlyLectureOnly, searchQuery]);

  return (
    <div
      className={`min-h-screen overflow-x-clip sm:overflow-x-hidden max-w-full flex flex-col ${
        viewMode === "week"
          ? "pb-16 sm:pb-0 sm:h-screen sm:overflow-hidden"
          : "pb-16 sm:pb-3"
      }`}
    >
      {/* 📱 스마트폰 화면을 아래로 당겼다가 놓을 때(Pull-to-Refresh) 표시되는 상단 동기화 인디케이터 */}
      {pullToRefreshDist > 0 && (
        <div
          style={{ height: `${pullToRefreshDist}px` }}
          className="fixed top-12 left-0 right-0 z-[65] flex items-center justify-center pointer-events-none transition-all duration-75"
        >
          <div className="px-3.5 py-1.5 rounded-full bg-blue-600 text-white text-xs font-bold shadow-lg flex items-center gap-1.5 border border-blue-400">
            <RefreshCw
              className={`w-3.5 h-3.5 ${
                pullToRefreshDist >= PULL_REFRESH_THRESHOLD ? "animate-spin" : ""
              }`}
            />
            <span>
              {pullToRefreshDist >= PULL_REFRESH_THRESHOLD
                ? "손을 떼면 즉시 동기화합니다"
                : "아래로 당겨서 캘린더 동기화"}
            </span>
          </div>
        </div>
      )}

      {/* 🔴 화면 상단 영역: 스마트폰에서는 '강의 캘린더' 라인이 최상단(top-0)에 상시 고정되고(하단엔 요일/종일 박스 고정), PC(sm 이상)에서는 상단 전체 고정 */}
      <div className="relative sm:sticky sm:top-0 z-40 bg-white sm:bg-white/95 sm:backdrop-blur-md border-b border-slate-200/90 shadow-xs transition-all shrink-0">
        <Header
          onRefresh={() => fetchLectures(true)}
          isLoading={isLoading}
          onOpenSettings={() => {
            setSettingsAlertMode(
              trialStatus?.isTrialExpired && (!tmapApiKey || !geminiApiKey) ? "expired" : null
            );
            pushModalHistoryStep();
            setIsSettingsOpen(true);
          }}
          onOpenVersionHistory={() => {
            pushModalHistoryStep();
            setIsVersionModalOpen(true);
          }}
          originAddress={originAddress}
          trialStatus={trialStatus}
        />
        <div className="max-w-7xl mx-auto px-2.5 sm:px-4 lg:px-8 pb-1.5 sm:pb-2 pt-0.5 sm:border-t sm:border-slate-100">
          <MonthNavigator
            currentDate={currentDate}
            viewMode={viewMode}
            onChangeViewMode={setViewMode}
            onPrev={handlePrev}
            onNext={handleNext}
            onToday={() => setCurrentDate(getKstNow())}
            canUndo={undoStack.length > 0}
            undoLabel={undoStack[undoStack.length - 1]?.label}
            onUndo={handleUndoLastAction}
            onOpenVersionHistory={() => {
              pushModalHistoryStep();
              setIsVersionModalOpen(true);
            }}
            monthlyLectureOnly={monthlyLectureOnly}
            onToggleMonthlyLectureOnly={handleToggleMonthlyLectureOnly}
          />
          {/* 숨김 파일 업로더 및 전역 클립보드(Ctrl+V) 핸들러 */}
          <ImageParserDropzone
            ref={imageParserRef}
            onParsed={handleImageParsed}
            geminiApiKey={geminiApiKey}
            hidden
          />
        </div>

        {/* ↩ 일정 되돌리기 완료 토스트 배너 */}
        {undoToast && (
          <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[70] px-4 py-2 rounded-full bg-slate-900/95 text-white text-xs sm:text-sm font-bold shadow-lg border border-slate-700 whitespace-nowrap animate-in fade-in slide-in-from-bottom-2 duration-150">
            {roleText(undoToast)}
          </div>
        )}

        {/* 📱 QR 기기 동기화 성공 시 화면 중앙 플로팅 알림 배너 */}
        {syncCenterNotice && (
          <div
            className={`fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs transition-opacity duration-300 pointer-events-none ${
              isSyncCenterFading ? "opacity-0" : "opacity-100 animate-in fade-in zoom-in-95 duration-200"
            }`}
          >
            <div className="bg-slate-900/95 text-white px-7 py-6 rounded-3xl shadow-2xl border border-slate-700/80 flex flex-col items-center text-center max-w-[280px] sm:max-w-xs space-y-3.5">
              <div className="w-12 h-12 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center shadow-inner">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <p className="text-sm sm:text-base font-extrabold leading-snug text-slate-50 tracking-tight whitespace-pre-line">
                {syncCenterNotice}
              </p>
            </div>
          </div>
        )}

        {/* 📱 모바일 전용 3줄 툴바: [🛠 도구 더보기] · [📊 수납확인] · [+ 새 강의 등록] 한 줄(3버튼, h-9) 통합 */}
        <div className="sm:hidden px-2.5 pb-1.5 pt-1 border-t border-slate-100/80 space-y-1.5">
          <div className="flex items-center justify-between gap-1.5">
            {/* 좌측: 도구 더보기 */}
            <button
              type="button"
              onClick={() => setIsMobileToolsOpen((prev) => !prev)}
              className={`flex-1 flex items-center justify-center h-9 gap-1 px-2 rounded-xl text-xs font-bold border transition-all whitespace-nowrap ${
                isMobileToolsOpen
                  ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                  : "bg-slate-100 text-slate-700 border-slate-200/80"
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span>도구 더보기</span>
              {isMobileToolsOpen ? (
                <ChevronUp className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              )}
            </button>

            {/* 중앙: 수납확인 (산뜻한 에메랄드 톤, h-9 통일) */}
            {!isSocialWorker && <FilterTabs
              currentDate={currentDate}
              onPrevMonth={handlePrevMonth}
              onNextMonth={handleNextMonth}
              onResetToday={() => setCurrentDate(getKstNow())}
              paidCount={stats.paidCount}
              totalCount={stats.totalCount}
              onOpenStats={() => {
                pushModalHistoryStep();
                setIsStatsModalOpen(true);
              }}
            />}

            {/* 우측: + 새 강의 등록 (부드러운 파란 톤, h-9 통일) */}
            <div className="relative flex-1" ref={mobileAddMenuRef}>
              <button
                type="button"
                onClick={() => setIsAddMenuOpen((prev) => !prev)}
                className="w-full flex items-center justify-center h-9 space-x-1 px-2.5 rounded-xl text-xs font-bold text-white bg-blue-500/85 hover:bg-blue-500 border border-blue-400/30 active:scale-95 transition-all shadow-2xs whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>{roleText("새 강의 등록")}</span>
                <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${isAddMenuOpen ? "rotate-180" : ""}`} />
              </button>

              {isAddMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-48 bg-white rounded-xl shadow-xl border border-slate-200/90 py-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
                  <button
                    type="button"
                    onClick={handleOpenAiPrompt}
                    className="w-full flex items-center justify-between px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-indigo-50 hover:text-indigo-700 transition-colors text-left group"
                  >
                    <div className="flex items-center space-x-2">
                      <Sparkles className="w-3.5 h-3.5 text-indigo-600 group-hover:scale-110 transition-transform shrink-0" />
                      <span>AI 등록</span>
                    </div>
                    <span className="text-[9px] px-1 py-0.5 rounded bg-indigo-100 text-indigo-700 font-bold shrink-0">
                      Gemini
                    </span>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onClick={handleOpenDirectAdd}
                    className="w-full flex items-center space-x-2.5 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-blue-50 hover:text-blue-700 transition-colors text-left"
                  >
                    <PenLine className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span>직접 입력</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* 모바일에서 [도구 더보기 ▾] 버튼을 눌렀을 때만 펼쳐지는 일괄 정리 도구 패널 */}
          {isMobileToolsOpen && (
            <div className="p-2 bg-slate-50 rounded-xl border border-slate-200/80 animate-in fade-in duration-150">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => handleBatchRecalculateTmap("all", false)}
                  disabled={isBatchCalculatingTmap}
                  className="flex items-center justify-center space-x-1 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-400 bg-white border border-slate-200 active:scale-95 transition-all disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-slate-400 shrink-0 ${isBatchCalculatingTmap ? "animate-spin" : ""}`} />
                  <span>출발시간 전체 다시계산</span>
                </button>

                <button
                  type="button"
                  onClick={handleBatchAutoParseAll}
                  disabled={isBatchParsing}
                  className="flex items-center justify-center space-x-1 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-400 bg-white border border-slate-200 active:scale-95 transition-all disabled:opacity-50 whitespace-nowrap"
                >
                  <Sparkles className={`w-3.5 h-3.5 text-slate-400 shrink-0 ${isBatchParsing ? "animate-spin" : ""}`} />
                  <span>{roleText("강의정보 전체 다시정리")}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 💻 PC 데스크톱 전용 3줄 도구바: 좌측 [일괄 자동화 도구] | 정중앙 [일정 검색] | 우측 [수납확인 + 새 강의 등록] (전 버튼 높이 h-9 통일) */}
        <div className="hidden sm:flex lg:grid lg:grid-cols-[1fr_auto_1fr] max-w-7xl mx-auto px-4 lg:px-8 pb-2.5 pt-1.5 border-t border-slate-100/80 items-center justify-between gap-3">
          {/* 1. 좌측: 일괄 자동화 도구 그룹 */}
          <div className="flex flex-wrap items-center gap-2 lg:justify-self-start">
            {/* 🔄 출발시간 전체 다시계산 일괄 실행 버튼 */}
            <button
              type="button"
              onClick={() => handleBatchRecalculateTmap("all", false)}
              disabled={isBatchCalculatingTmap}
              className="flex items-center h-9 space-x-1.5 px-3 rounded-xl text-xs font-medium text-slate-300 hover:text-slate-400 bg-white hover:bg-slate-50 border border-slate-200/70 hover:border-slate-300 shadow-2xs active:scale-95 transition-all disabled:opacity-50 whitespace-nowrap"
              title={roleText(roleText("일정표에 있는 모든 강의 일정(강의ON)의 출발시간을 다시 계산하여 출발시간 일정표를 정정합니다"))}
            >
              <RefreshCw className={`w-3.5 h-3.5 text-slate-300 shrink-0 ${isBatchCalculatingTmap ? "animate-spin" : ""}`} />
              <span>
                {isBatchCalculatingTmap
                  ? `출발시간 계산중... (${batchTmapProgress.current}/${batchTmapProgress.total})`
                  : "출발시간 전체 다시계산"}
              </span>
            </button>

            {/* ⚡ 강의정보 전체 다시정리 일괄 실행 버튼 */}
            <button
              type="button"
              onClick={handleBatchAutoParseAll}
              disabled={isBatchParsing}
              className="flex items-center h-9 space-x-1.5 px-3 rounded-xl text-xs font-medium text-slate-300 hover:text-slate-400 bg-white hover:bg-slate-50 border border-slate-200/70 hover:border-slate-300 shadow-2xs active:scale-95 transition-all disabled:opacity-50 whitespace-nowrap"
              title={roleText(roleText("모든 일정의 기관명 정제, 실내 강의장소 추출, 도로명 주소 분리, 단축장소 변환을 일괄 실행하고 구글 캘린더에 동기화합니다"))}
            >
              <Sparkles className={`w-3.5 h-3.5 text-slate-300 shrink-0 ${isBatchParsing ? "animate-spin" : ""}`} />
              <span>
                {isBatchParsing ? roleText("강의정보 정리 중...") : roleText("강의정보 전체 다시정리")}
              </span>
            </button>
          </div>

          {/* 2. 정중앙: 일정 검색 바 */}
          <div className="flex items-center justify-center lg:justify-self-center">
            <ScheduleSearchBar
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              lectures={lectures}
              onSelectLecture={(item) => {
                const itemDate = new Date(item.startDateTime);
                if (!isNaN(itemDate.getTime())) {
                  setCurrentDate(itemDate);
                }
                pushModalHistoryStep();
                setSelectedLecture(item);
                setIsDetailModalOpen(true);
              }}
            />
          </div>

          {/* 3. 우측: 수납확인 정산 요약 + 새 강의 등록 버튼 */}
          <div className="flex items-center space-x-2 lg:justify-self-end shrink-0">
            {!isSocialWorker && <FilterTabs
              currentDate={currentDate}
              onPrevMonth={handlePrevMonth}
              onNextMonth={handleNextMonth}
              onResetToday={() => setCurrentDate(getKstNow())}
              paidCount={stats.paidCount}
              totalCount={stats.totalCount}
              onOpenStats={() => {
                pushModalHistoryStep();
                setIsStatsModalOpen(true);
              }}
            />}

            <div className="relative shrink-0" ref={desktopAddMenuRef}>
              <button
                type="button"
                onClick={() => setIsAddMenuOpen((prev) => !prev)}
                className="flex items-center h-9 space-x-1.5 px-3.5 rounded-xl text-xs font-bold text-white bg-blue-500/85 hover:bg-blue-500 border border-blue-400/30 shadow-2xs active:scale-95 transition-all shrink-0 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>{roleText("새 강의 등록")}</span>
                <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${isAddMenuOpen ? "rotate-180" : ""}`} />
              </button>

              {isAddMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-52 bg-white rounded-xl shadow-xl border border-slate-200/90 py-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
                  <button
                    type="button"
                    onClick={handleOpenAiPrompt}
                    className="w-full flex items-center justify-between px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-800 hover:bg-indigo-50 hover:text-indigo-700 transition-colors text-left group"
                  >
                    <div className="flex items-center space-x-2.5">
                      <Sparkles className="w-4 h-4 text-indigo-600 group-hover:scale-110 transition-transform shrink-0" />
                      <span>AI 등록</span>
                    </div>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 font-bold shrink-0">
                      Gemini
                    </span>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onClick={handleOpenDirectAdd}
                    className="w-full flex items-center space-x-2.5 px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-700 hover:bg-blue-50 hover:text-blue-700 transition-colors text-left"
                  >
                    <PenLine className="w-4 h-4 text-blue-600 shrink-0" />
                    <span>직접 입력</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 🚗 T맵 출발시간 일괄 계산 진행 상황 실시간 배너 */}
        {isBatchCalculatingTmap && (
          <div className="bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white px-4 lg:px-8 py-2 text-xs flex items-center justify-between shadow-inner animate-pulse">
            <div className="flex items-center space-x-2 truncate mr-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0 text-blue-200" />
              <span className="font-semibold truncate">
                {batchTmapProgress.statusText}
              </span>
            </div>
            <div className="flex items-center space-x-2 shrink-0">
              <span className="font-black bg-white/20 px-2.5 py-0.5 rounded-full text-[11px]">
                {batchTmapProgress.current} / {batchTmapProgress.total} (
                {Math.round((batchTmapProgress.current / Math.max(1, batchTmapProgress.total)) * 100)}%)
              </span>
            </div>
          </div>
        )}
      </div>

      <main
        className={`relative z-10 isolate w-full max-w-7xl mx-auto px-2 sm:px-4 lg:px-8 pt-2 sm:pt-3 ${
          viewMode === "week"
            ? "sm:pb-2 sm:flex-1 sm:min-h-0 sm:flex sm:flex-col"
            : "space-y-3 sm:space-y-4 sm:flex-1 sm:flex sm:flex-col"
        }`}
      >

        {/* 주간 캘린더 또는 월간 캘린더 표시 */}
        {viewMode === "week" ? (
          <WeeklyCalendarView
            currentDate={currentDate}
            lectures={filteredLectures}
            allLectures={lectures}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onSelectSearchResult={(item) => {
              const itemDate = new Date(item.startDateTime);
              if (!isNaN(itemDate.getTime())) {
                setCurrentDate(itemDate);
              }
              pushModalHistoryStep();
              setSelectedLecture(item);
              setIsDetailModalOpen(true);
            }}
            monthlyLectureOnly={monthlyLectureOnly}
            onToggleMonthlyLectureOnly={handleToggleMonthlyLectureOnly}
            onSelectLecture={(item) => {
              pushModalHistoryStep();
              setSelectedLecture(item);
              setIsDetailModalOpen(true);
            }}
            onPrevWeek={handlePrev}
            onNextWeek={handleNext}
            onToggleLecture={(item) => {
              const nextIsLecture = !item.isLecture;
              handleUpdateLecture(
                {
                  ...item,
                  isLecture: nextIsLecture,
                  manualLectureOverride: true,
                  hasTravelEvent: nextIsLecture,
                },
                true
              );
            }}
            onCreateLectureAtSlot={(startIso, endIso) => {
              const newItem: LectureItem = {
                id: "new_" + Date.now(),
                summary: "",
                startDateTime: startIso,
                endDateTime: endIso,
                rawLocation: "",
                rawDescription: "",
                lectureTopic: "",
                organization: "",
                orgAddress: "",
                contactPerson: "",
                contactPhone1: "",
                contactPhone2: "",
                visitLocation: "",
                lectureLocation: "",
                fee: 0,
                parking: "",
                supplies: "",
                notes: "",
                isCompleted: false,
                isPaid: false,
                colorPresetId: "blue-modern",
                isLecture: true,
                hasTravelEvent: true,
                travelMinutes: 45,
              };
              setSelectedLecture(newItem);
              setIsDetailModalOpen(true);
            }}
            onMoveLecture={(item, newStartIso, newEndIso) => {
              handleUpdateLecture(
                {
                  ...item,
                  startDateTime: newStartIso,
                  endDateTime: newEndIso,
                },
                true
              );
            }}
          />
        ) : (
          <div className="flex flex-col gap-2 sm:flex-1">
            {/* 📱 모바일 월간 캘린더 상단 컨트롤 바: 주간 캘린더와 동일하게 [일정 검색] + [강의만 보기] 상시 유지 */}
            <div className="relative z-40 flex sm:hidden items-center justify-between gap-1.5 bg-white rounded-xl border border-slate-200/90 px-2 py-1.5 shadow-2xs select-none">
              <ScheduleSearchBar
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                lectures={lectures}
                onSelectLecture={(item) => {
                  const itemDate = new Date(item.startDateTime);
                  if (!isNaN(itemDate.getTime())) {
                    setCurrentDate(itemDate);
                  }
                  setSelectedLecture(item);
                  setIsDetailModalOpen(true);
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
                  onChange={(e) => handleToggleMonthlyLectureOnly(e.target.checked)}
                  className="w-3 h-3 rounded accent-blue-600"
                />
                <span>{roleText("강의만 보기")}</span>
              </label>
            </div>

            <MonthlyCalendarView
              currentDate={currentDate}
              lectures={filteredLectures}
              onlyLectures={monthlyLectureOnly}
              onPrevMonth={handlePrevMonth}
              onNextMonth={handleNextMonth}
              onSelectLecture={(item) => {
                pushModalHistoryStep();
                setSelectedLecture(item);
                setIsDetailModalOpen(true);
              }}
            />
          </div>
        )}
      </main>

      {/* 11개 필드 상세 조회 & 권장 출발시간 캘린더 기록 모달 */}
      <LectureDetailModal
        key={selectedLecture?.id || (isDetailModalOpen ? "open_new" : "closed")}
        item={selectedLecture}
        isOpen={isDetailModalOpen}
        onClose={() => {
          setIsDetailModalOpen(false);
          setSelectedLecture(null);
        }}
        onSave={async (updated, syncTravel) => {
          await handleUpdateLecture(updated, syncTravel);
        }}
        onDelete={handleDeleteLecture}
        originAddress={originAddress}
        allLectures={lectures}
        tmapApiKey={tmapApiKey}
        onOpenSettings={() => {
          pushModalHistoryStep();
          setIsSettingsOpen(true);
        }}
      />

      {/* ✨ AI 프롬프트 자연어 일정 등록 모달 */}
      <AiPromptModal
        isOpen={isAiPromptModalOpen}
        onClose={() => setIsAiPromptModalOpen(false)}
        onSuccess={(items, meta) => {
          handleImageParsed(items, meta);
        }}
        geminiApiKey={geminiApiKey}
        sharedGeminiAvailable={Boolean(trialStatus?.isTrialActive)}
        userName={session?.user?.name || undefined}
        onOpenSettings={() => {
          pushModalHistoryStep();
          setIsSettingsOpen(true);
        }}
      />

      <BatchImportModal
        items={batchItems}
        isOpen={isBatchModalOpen}
        onClose={() => {
          setIsBatchModalOpen(false);
          setBatchItems([]);
          setBatchParseMeta(null);
        }}
        onImport={handleBatchImport}
        parseMeta={batchParseMeta}
        onOpenSettings={() => {
          pushModalHistoryStep();
          setIsSettingsOpen(true);
        }}
        geminiApiKey={geminiApiKey}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => {
          setIsSettingsOpen(false);
          setSettingsAlertMode(null);
        }}
        originAddress={originAddress}
        tmapApiKey={tmapApiKey}
        geminiApiKey={geminiApiKey}
        alertMode={settingsAlertMode}
        trialStatus={trialStatus}
        onSaveOriginAddress={handleSaveOriginAddress}
        onImportConfig={(data) => {
          setIsSettingsOpen(false);
          setSettingsAlertMode(null);
          processedSyncHashRef.current = "";
          setSyncImportData(data);
          setIsSyncImportModalOpen(true);
        }}
      />

      {/* 📱 QR 코드 스캔을 통한 기기 간 설정 동기화 적용 모달 */}
      <SyncImportModal
        isOpen={isSyncImportModalOpen}
        onClose={handleCloseSyncImportModal}
        data={syncImportData}
        onApply={handleApplySyncData}
      />

      {/* 🚗 기본 주소 변경 시 강의 출발시간 재계산 선택 모달 */}
      <RecalculatePromptModal
        isOpen={isRecalculatePromptOpen}
        onClose={() => setIsRecalculatePromptOpen(false)}
        newAddress={newOriginForRecalc}
        onSelectOption={(option) => {
          setIsRecalculatePromptOpen(false);
          handleBatchRecalculateTmap(option, true, newOriginForRecalc);
        }}
      />

      {/* 🕒 일정 수정 버전 이력 및 되돌리기 모달 */}
      <VersionHistoryModal
        isOpen={isVersionModalOpen}
        onClose={() => setIsVersionModalOpen(false)}
        currentMonthKey={currentYM}
        currentLectures={lectures}
        onRestore={handleRestoreVersion}
        onManualBackup={handleManualBackup}
      />

      {/* 📊 정산 및 강의 현황 모달 (수납확인 클릭 시 팝업으로 표시) */}
      <DashboardStatsModal
        isOpen={!isSocialWorker && isStatsModalOpen}
        onClose={() => setIsStatsModalOpen(false)}
        stats={stats}
        currentYearMonth={`${currentDate.getFullYear()}년 ${currentDate.getMonth() + 1}월`}
        lectures={currentMonthLectures}
        onPrevMonth={handlePrevMonth}
        onNextMonth={handleNextMonth}
        onSelectLecture={(item) => {
          pushModalHistoryStep();
          setSelectedLecture(item);
          setIsDetailModalOpen(true);
        }}
      />

      {/* 🚗 T맵 출발시간 일괄 계산 진행 중 전체 화면 차단 오버레이 (일정 변경에 의한 롤백 원천 방지) */}
      {isBatchCalculatingTmap && (
        <div
          className="fixed inset-0 z-[9999] bg-slate-900/60 backdrop-blur-xs flex flex-col items-center justify-center p-4 select-none cursor-wait animate-in fade-in duration-200"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onTouchStart={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-label="출발시간 계산 중"
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-100 p-6 sm:p-8 max-w-sm sm:max-w-md w-full mx-4 text-center animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* 회전 로딩 애니메이션 & 자동차 아이콘 */}
            <div className="relative w-16 h-16 mx-auto mb-4 flex items-center justify-center">
              <div className="absolute inset-0 rounded-full border-4 border-blue-100 border-t-blue-600 animate-spin" />
              <Car className="w-7 h-7 text-blue-600 animate-pulse" />
            </div>

            {/* 사용자 요청 안내 문구 */}
            <h3 className="text-base sm:text-lg font-bold text-slate-800 mb-1.5 tracking-tight">
              출발시간을 계산중입니다. 잠시만 기다려주세요
            </h3>

            {/* 상세 설명 */}
            <p className="text-xs text-slate-500 mb-5 leading-relaxed">
              {roleText("전체 강의 일정의 실시간 교통정보와 권장 출발시간(🚗)을 정정하고 있습니다.\r\n              ")}<br className="hidden sm:inline" />
              데이터 정합성을 위해 계산이 완료될 때까지 잠시만 기다려주세요.
            </p>

            {/* 프로그레스 바 */}
            <div className="w-full bg-slate-100 rounded-full h-2.5 mb-2.5 overflow-hidden">
              <div
                className="bg-gradient-to-r from-blue-500 to-indigo-600 h-2.5 rounded-full transition-all duration-300 ease-out"
                style={{
                  width: `${Math.max(
                    5,
                    Math.round(
                      (batchTmapProgress.current /
                        Math.max(1, batchTmapProgress.total)) *
                        100
                    )
                  )}%`,
                }}
              />
            </div>

            {/* 진행 건수 및 상세 상태 */}
            <div className="flex items-center justify-between text-xs text-slate-500 font-medium mb-2">
              <span className="truncate max-w-[200px] text-left text-slate-600">
                {batchTmapProgress.statusText || "계산 중..."}
              </span>
              <span className="font-bold text-blue-600 shrink-0 ml-2">
                {batchTmapProgress.current} / {batchTmapProgress.total} (
                {Math.round(
                  (batchTmapProgress.current /
                    Math.max(1, batchTmapProgress.total)) *
                    100
                )}
                %)
              </span>
            </div>

            {/* 안전 중단 버튼 */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (
                  window.confirm(
                    roleText(String("출발시간 계산을 중단하시겠습니까?\n(이미 계산 완료된 일정은 유지됩니다)"))
                  )
                ) {
                  cancelBatchTmapRef.current = true;
                }
              }}
              className="mt-2 text-[11px] font-medium text-slate-400 hover:text-slate-600 underline cursor-pointer transition-colors"
            >
              계산 중단
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
