"use client";
import { useUserRole } from "@/components/UserRoleProvider";

import React, { useState, useRef, useEffect, useMemo } from "react";
import { LectureItem } from "@/types/lecture";
import { Search, X, Calendar, MapPin, Clock, GraduationCap, ChevronRight, Loader2 } from "lucide-react";
import { format, isValid } from "date-fns";
import { ko } from "date-fns/locale";
import { hasActiveModal } from "@/lib/useModalEscape";

interface ScheduleSearchBarProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  lectures: LectureItem[];
  onSelectLecture: (lecture: LectureItem) => void;
  placeholder?: string;
  compactMobile?: boolean;
}

/**
 * 일정 항목이 주어진 검색어에 매칭되는지 확인하는 헬퍼 함수
 */
export function matchLectureSearch(item: LectureItem, query: string): boolean {
  if (!query || !query.trim()) return true;
  const keywords = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

  const targetText = [
    item.summary,
    item.lectureTopic,
    item.organization,
    item.contactPerson,
    item.contactPhone1,
    item.contactPhone2,
    item.lectureLocation,
    item.visitLocation,
    item.targetAgeOrGrade,
    item.targetHeadcount,
    item.orgAddress,
    item.rawLocation,
    item.rawDescription,
    item.notes,
    item.parking,
    item.supplies,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return keywords.every((kw) => targetText.includes(kw));
}

const REMOTE_SEARCH_DEBOUNCE_MS = 300;
const REMOTE_SEARCH_CACHE_TTL_MS = 30_000;
const REMOTE_SEARCH_CACHE_MAX_SIZE = 30;

interface RemoteSearchCacheEntry {
  events: LectureItem[];
  isMock: boolean;
  fetchedAt: number;
}

// PC/모바일 검색 바 인스턴스 간 중복 요청을 방지하는 모듈 레벨 캐시 및 인플라이트 맵
const remoteSearchCache = new Map<string, RemoteSearchCacheEntry>();
const inFlightRemoteSearches = new Map<string, Promise<RemoteSearchCacheEntry>>();

function getCachedRemoteSearch(key: string): RemoteSearchCacheEntry | null {
  const entry = remoteSearchCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > REMOTE_SEARCH_CACHE_TTL_MS) {
    remoteSearchCache.delete(key);
    return null;
  }
  return entry;
}

function setCachedRemoteSearch(key: string, entry: RemoteSearchCacheEntry) {
  if (remoteSearchCache.size >= REMOTE_SEARCH_CACHE_MAX_SIZE) {
    const oldestKey = remoteSearchCache.keys().next().value;
    if (oldestKey !== undefined) {
      remoteSearchCache.delete(oldestKey);
    }
  }
  remoteSearchCache.set(key, entry);
}

async function fetchRemoteCalendarSearch(query: string): Promise<RemoteSearchCacheEntry> {
  const normalizedKey = query.trim().toLowerCase();
  const cached = getCachedRemoteSearch(normalizedKey);
  if (cached) return cached;

  const existing = inFlightRemoteSearches.get(normalizedKey);
  if (existing) return existing;

  const promise = (async (): Promise<RemoteSearchCacheEntry> => {
    try {
      const res = await fetch(
        `/api/calendar/search?q=${encodeURIComponent(query.trim())}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (data?.isMock) {
        const mockEntry: RemoteSearchCacheEntry = {
          events: [],
          isMock: true,
          fetchedAt: Date.now(),
        };
        setCachedRemoteSearch(normalizedKey, mockEntry);
        return mockEntry;
      }
      if (!res.ok || !data?.success || !Array.isArray(data.events)) {
        return { events: [], isMock: false, fetchedAt: Date.now() };
      }
      const entry: RemoteSearchCacheEntry = {
        events: data.events,
        isMock: false,
        fetchedAt: Date.now(),
      };
      setCachedRemoteSearch(normalizedKey, entry);
      return entry;
    } catch {
      return { events: [], isMock: false, fetchedAt: Date.now() };
    } finally {
      inFlightRemoteSearches.delete(normalizedKey);
    }
  })();

  inFlightRemoteSearches.set(normalizedKey, promise);
  return promise;
}

/**
 * 일정 검색 바 컴포넌트
 * - 검색어 실시간 입력 및 초기화(X 버튼)
 * - 현재 월 일정 즉시 필터링 + 디바운스 후 구글 캘린더 전체 기간 서버 검색 병합
 * - 검색어 입력 시 드롭다운 팝오버로 검색 결과 목록 표시
 * - 위/아래 방향키(↑/↓)로 목록 하이라이트 탐색 및 Enter 선택 지원
 * - 결과 클릭/엔터 시 해당 일정 날짜로 이동 및 상세 정보 모달 열기 지원
 */
export const ScheduleSearchBar: React.FC<ScheduleSearchBarProps> = ({
  searchQuery,
  onSearchChange,
  lectures,
  onSelectLecture,
  placeholder = "전체 기간 일정 검색 (강의명, 기관, 장소 등)...",
  compactMobile = false,
}) => {
  const { roleText } = useUserRole();
  const [isOpen, setIsOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState<number>(-1);
  const [remoteResults, setRemoteResults] = useState<LectureItem[]>([]);
  const [isRemoteSearching, setIsRemoteSearching] = useState(false);
  const [hasRemoteSearched, setHasRemoteSearched] = useState(false);
  const [isRemoteMock, setIsRemoteMock] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const latestQueryRef = useRef<string>("");

  // 검색어 입력 시 디바운스 후 구글 캘린더 전체 기간 검색 API 호출
  useEffect(() => {
    const trimmed = searchQuery.trim();
    latestQueryRef.current = trimmed;

    if (!trimmed || !isOpen) {
      setIsRemoteSearching(false);
      if (!trimmed) {
        setRemoteResults([]);
        setHasRemoteSearched(false);
      }
      return;
    }

    const normalizedKey = trimmed.toLowerCase();
    const cached = getCachedRemoteSearch(normalizedKey);
    if (cached) {
      setRemoteResults(cached.events);
      setIsRemoteMock(cached.isMock);
      setHasRemoteSearched(!cached.isMock);
      setIsRemoteSearching(false);
      return;
    }

    setIsRemoteSearching(true);
    let cancelled = false;

    const timer = setTimeout(async () => {
      const result = await fetchRemoteCalendarSearch(trimmed);
      if (cancelled || latestQueryRef.current !== trimmed) return;
      setRemoteResults(result.events);
      setIsRemoteMock(result.isMock);
      setHasRemoteSearched(!result.isMock);
      setIsRemoteSearching(false);
    }, REMOTE_SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery, isOpen]);

  // 현재 월 로컬 검색 결과 + 구글 캘린더 전체 기간 원격 검색 결과 병합 (이동/출발 일정 제외, ID 중복 제거, 날짜순 정렬)
  const searchResults = useMemo(() => {
    const query = searchQuery.trim();
    if (!query) return [];

    const isExcludedTravel = (it: LectureItem): boolean => {
      if (it.isTravelItem || (it.id && it.id.startsWith("travel_"))) return true;
      const s = (it.summary || "").trim();
      return s.startsWith("🚗") || s.startsWith("[출발]");
    };

    const mergedMap = new Map<string, LectureItem>();

    // 1. 현재 월 메모리 일정(최신 로컬 상태) 우선 등록
    for (const it of lectures) {
      if (isExcludedTravel(it)) continue;
      if (matchLectureSearch(it, query)) {
        mergedMap.set(it.id, it);
      }
    }

    // 2. 전체 기간 구글 서버 검색 결과 병합 (로컬에 없는 타월 일정 추가)
    for (const it of remoteResults) {
      if (!it?.id || mergedMap.has(it.id)) continue;
      if (isExcludedTravel(it)) continue;
      mergedMap.set(it.id, it);
    }

    return Array.from(mergedMap.values()).sort((a, b) => {
      const timeA = new Date(a.startDateTime).getTime();
      const timeB = new Date(b.startDateTime).getTime();
      return timeA - timeB;
    });
  }, [lectures, remoteResults, searchQuery]);

  // 검색어가 변경되거나 결과가 바뀌면 하이라이트 인덱스 초기화 (검색어가 비워지면 팝업창도 즉시 닫기)
  useEffect(() => {
    setSelectedIndex(-1);
    itemRefs.current = [];
    if (!searchQuery.trim()) {
      setIsOpen(false);
    }
  }, [searchQuery, searchResults]);

  // 선택된 인덱스가 바뀔 때 해당 항목으로 부드럽게 스크롤
  useEffect(() => {
    if (selectedIndex >= 0 && itemRefs.current[selectedIndex]) {
      itemRefs.current[selectedIndex]?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
    }
  }, [selectedIndex]);

  // 외부 클릭 시 드롭다운 닫기
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setSelectedIndex(-1);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  // PC 환경에서 검색어가 입력된 상태로 전역 Esc 키 입력 시 검색어 삭제 및 원래 일정표 복원
  // (스마트폰에서는 키보드 내리기 ▽ 버튼이 Esc 이벤트를 발생시킬 수 있으므로 터치 기기에서는 팝업을 유지하고 키보드만 내림)
  useEffect(() => {
    if (!searchQuery && !isOpen) return;
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // 상세 모달 등이 열려 있을 때는 모달 닫기가 우선 동작하도록 예외 처리
        if (hasActiveModal() || document.querySelector(".fixed.inset-0")) return;
        const isTouchDevice =
          typeof window !== "undefined" &&
          (window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 640);
        if (isTouchDevice) {
          inputRef.current?.blur();
          return;
        }
        onSearchChange("");
        setIsOpen(false);
        setSelectedIndex(-1);
        inputRef.current?.blur();
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown);
    };
  }, [searchQuery, isOpen, onSearchChange]);

  const handleClear = () => {
    onSearchChange("");
    setIsOpen(false);
    setSelectedIndex(-1);
    inputRef.current?.focus();
  };

  const handleSelect = (item: LectureItem) => {
    onSelectLecture(item);
    setIsOpen(false);
    setSelectedIndex(-1);
  };

  // 키보드 네비게이션: 위/아래 방향키, 엔터키, Esc(PC에서 검색어 초기화 및 전체 일정 복원)
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      const isTouchDevice =
        typeof window !== "undefined" &&
        (window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 640);
      // 스마트폰에서 키보드 내리기(▽) 동작으로 Esc가 전달된 경우 팝업창은 유지하고 키보드만 내림
      if (isTouchDevice) {
        inputRef.current?.blur();
        return;
      }
      onSearchChange("");
      setIsOpen(false);
      setSelectedIndex(-1);
      inputRef.current?.blur();
      return;
    }

    // 한글 IME 조합 중에는 엔터 등의 중복 이벤트 방지
    if (e.nativeEvent.isComposing) return;

    if (!isOpen || searchResults.length === 0) {
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && searchResults.length > 0) {
        setIsOpen(true);
        setSelectedIndex(0);
        e.preventDefault();
      }
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev < searchResults.length - 1 ? prev + 1 : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : searchResults.length - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (selectedIndex >= 0 && selectedIndex < searchResults.length) {
        handleSelect(searchResults[selectedIndex]);
      } else if (searchResults.length > 0) {
        // 하이라이트가 없어도 엔터 시 첫 번째 항목 선택
        handleSelect(searchResults[0]);
      }
    }
  };

  const formatScheduleTime = (startStr: string, endStr: string) => {
    try {
      const start = new Date(startStr);
      const end = new Date(endStr);
      if (!isValid(start) || !isValid(end)) return { datePart: "", timePart: "" };

      const datePart = format(start, "yyyy.MM.dd(EEE)", { locale: ko });
      const timePart = `${format(start, "HH:mm")} ~ ${format(end, "HH:mm")}`;
      return { datePart, timePart };
    } catch {
      return { datePart: "", timePart: "" };
    }
  };

  return (
    <div
      ref={containerRef}
      className={compactMobile ? "sm:relative flex-1 min-w-0" : "relative flex-1 sm:flex-initial"}
    >
      {/* 검색 입력창 필드 */}
      <div className="relative flex items-center">
        <div
          className={`absolute ${
            compactMobile ? "left-2" : "left-2.5"
          } pointer-events-none text-slate-400`}
        >
          <Search className={compactMobile ? "w-3 h-3" : "w-3.5 h-3.5 sm:w-4 sm:h-4"} />
        </div>

        <input
          ref={inputRef}
          data-search-input="true"
          type="text"
          value={searchQuery}
          onChange={(e) => {
            onSearchChange(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onFocus={() => {
            if (searchQuery.trim()) {
              setIsOpen(true);
            }
          }}
          onKeyDown={handleKeyDown}
          placeholder={roleText(placeholder)}
          className={
            compactMobile
              ? "w-full pl-6 pr-6 py-1 text-[11px] bg-slate-50 hover:bg-slate-100/90 focus:bg-white text-slate-800 placeholder:text-slate-400 rounded-lg border border-slate-200 focus:border-blue-500 focus:ring-1 focus:ring-blue-100 outline-none transition-all shadow-2xs"
              : "w-full sm:w-64 md:w-72 lg:w-80 h-9 pl-8 sm:pl-9 pr-8 text-xs sm:text-sm bg-slate-50 hover:bg-slate-100/90 focus:bg-white text-slate-800 placeholder:text-slate-400 rounded-xl border border-slate-200 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all shadow-2xs"
          }
        />

        {/* 검색어가 있을 때 지우기 버튼 및 개수 배지 */}
        {searchQuery && (
          <div className={`absolute ${compactMobile ? "right-1" : "right-2"} flex items-center space-x-1`}>
            <button
              type="button"
              onClick={handleClear}
              className="p-0.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-200/80 transition-colors"
              title="검색어 지우기"
            >
              <X className={compactMobile ? "w-3 h-3" : "w-3.5 h-3.5"} />
            </button>
          </div>
        )}
      </div>

      {/* 검색 결과 드롭다운 팝오버 (모바일/PC 공통으로 캘린더 날짜 라벨보다 항상 최상위에 표시) */}
      {isOpen && searchQuery.trim().length > 0 && (
        <div className="absolute left-0 right-0 sm:right-auto top-full mt-1.5 w-full sm:w-[380px] max-h-84 bg-white rounded-2xl shadow-xl border border-slate-200 z-[60] overflow-hidden flex flex-col animate-in fade-in-0 zoom-in-95 duration-100">
          {/* 상단 검색 결과 헤더 */}
          <div className="px-3.5 py-2 bg-slate-50/90 border-b border-slate-100 flex items-center justify-between text-xs text-slate-600">
            <span className="font-semibold text-slate-700 flex items-center gap-1.5">
              {isRemoteSearching ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" />
                  <span>전체 기간 검색 중...</span>
                  {searchResults.length > 0 && (
                    <span className="text-blue-600 font-bold">({searchResults.length}건)</span>
                  )}
                </>
              ) : (
                <>
                  <span>{hasRemoteSearched && !isRemoteMock ? "전체 기간 검색 결과" : "검색 결과"}</span>
                  <span className="text-blue-600 font-bold">{searchResults.length}</span>
                  <span>건</span>
                </>
              )}
            </span>
            <span className="text-[11px] text-slate-400">↑↓ 이동 · Enter 선택</span>
          </div>

          {/* 일정 목록 리스트 */}
          <div className="overflow-y-auto max-h-68 divide-y divide-slate-100">
            {searchResults.length === 0 ? (
              isRemoteSearching ? (
                <div className="px-4 py-8 text-center text-xs text-slate-400">
                  <Loader2 className="w-7 h-7 mx-auto mb-2 text-blue-500 animate-spin" />
                  <p className="font-medium text-slate-600">전체 기간 일정을 검색하고 있습니다...</p>
                </div>
              ) : (
                <div className="px-4 py-8 text-center text-xs text-slate-400">
                  <Search className="w-8 h-8 mx-auto mb-2 text-slate-300 stroke-1" />
                  <p className="font-medium text-slate-600">검색된 일정이 없습니다</p>
                  <p className="text-[11px] text-slate-400 mt-1">다른 검색어로 다시 시도해보세요</p>
                </div>
              )
            ) : (
              searchResults.map((item, index) => {
                const isHighlighted = index === selectedIndex;
                const { datePart, timePart } = formatScheduleTime(item.startDateTime, item.endDateTime);

                return (
                  <button
                    key={item.id}
                    ref={(el) => {
                      itemRefs.current[index] = el;
                    }}
                    type="button"
                    onClick={() => handleSelect(item)}
                    onMouseEnter={() => setSelectedIndex(index)}
                    className={`relative w-full px-3.5 py-2.5 text-left transition-colors flex items-start justify-between gap-2 group ${
                      isHighlighted
                        ? "bg-blue-50/90"
                        : "hover:bg-slate-50"
                    }`}
                  >
                    {/* 커서가 가리키거나 키보드로 선택된 항목 왼쪽 세로줄 파란색 바 (divide-y 테두리 간섭 없이 항상 표시) */}
                    {isHighlighted && (
                      <span
                        className="absolute left-0 top-0 bottom-0 w-1 bg-blue-600 z-10"
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      {/* 태그 & 날짜/시간 */}
                      <div className="flex items-center space-x-1.5 mb-1 flex-wrap">
                        {item.isLecture ? (
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              isHighlighted
                                ? "bg-blue-600 text-white"
                                : "bg-blue-100 text-blue-700"
                            }`}
                          >
                            <GraduationCap className="w-2.5 h-2.5 mr-0.5" />
                            {roleText("강의")}
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              isHighlighted
                                ? "bg-slate-700 text-white"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            일반
                          </span>
                        )}

                        {datePart && (
                          <span
                            className={`text-[11px] font-semibold ${
                              isHighlighted ? "text-blue-900" : "text-slate-600"
                            }`}
                          >
                            {datePart}
                          </span>
                        )}
                        {timePart && (
                          <span
                            className={`text-[11px] ${
                              isHighlighted ? "text-blue-700/80" : "text-slate-400"
                            }`}
                          >
                            {timePart}
                          </span>
                        )}
                      </div>

                      {/* 제목 */}
                      <p
                        className={`text-xs sm:text-sm font-bold truncate transition-colors ${
                          isHighlighted ? "text-blue-950 font-extrabold" : "text-slate-800"
                        }`}
                      >
                        {roleText((item.summary || "(제목 없음)") || "")}
                      </p>
                      {item.isLecture && item.lectureTopic && (
                        <p className="text-[11px] font-semibold text-indigo-600 truncate mt-0.5">
                          주제: {item.lectureTopic}
                        </p>
                      )}

                      {/* 부가 정보: 기관/장소 */}
                      {(item.organization || item.lectureLocation || item.visitLocation) && (
                        <div
                          className={`flex items-center space-x-2 mt-1 text-[11px] truncate ${
                            isHighlighted ? "text-blue-800/80" : "text-slate-500"
                          }`}
                        >
                          {item.organization && (
                            <span className="font-medium truncate">
                              {item.organization}
                            </span>
                          )}
                          {(item.lectureLocation || item.visitLocation) && (
                            <span className="flex items-center truncate opacity-80">
                              <MapPin className="w-3 h-3 mr-0.5 shrink-0" />
                              {item.lectureLocation || item.visitLocation}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <ChevronRight
                      className={`w-4 h-4 shrink-0 self-center transition-colors ${
                        isHighlighted ? "text-blue-600 translate-x-0.5" : "text-slate-300"
                      }`}
                    />
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
