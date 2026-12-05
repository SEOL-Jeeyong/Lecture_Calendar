"use client";
import { useUserRole } from "@/components/UserRoleProvider";

import React, { useState, useEffect, useRef } from "react";
import { ImageParserDropzone, ImageParserDropzoneHandle } from "./ImageParserDropzone";
import { flushSync } from "react-dom";
import { useSession } from "next-auth/react";
import { LectureItem } from "@/types/lecture";
import { formatCurrency, formatDateTimeRange, getEventDateRange, addDaysToDateStr } from "@/lib/utils";
import {
  useModalEscape,
  pushModalHistoryStep,
  markModalClosedNow,
} from "@/lib/useModalEscape";
import { useBackdropClose } from "@/lib/useBackdropClose";
import {
  calculateDepartureSchedule,
  format24HourTime,
  extractDestinationQuery,
  extractRegionHint,
  sanitizeAddressField,
  isLikelyAddress,
  resolveShortLocationName,
  getEffectiveOriginForLecture,
  DEFAULT_ORIGIN_ADDRESS,
  GEMINI_API_KEY_STORAGE_KEY,
  ArrivalBufferRule,
  getSavedArrivalBufferRules,
  DEFAULT_ARRIVAL_BUFFER_RULES,
  extractSimpleRegion,
  resolveDestinationRegionLabel,
  isLectureTimePassed,
  isRelatedTravelEventCommon,
  getSavedAutoDeletePassedTravel,
  AUTO_DELETE_PASSED_TRAVEL_STORAGE_KEY,
  EARLY_DEPARTURE_ALARM_STORAGE_KEY,
  getSavedEarlyDepartureAlarm,
  isEarlyDepartureTime,
  getWakeUpTime,
  EARLY_DEPARTURE_REMINDER_MINUTES,
} from "@/lib/traffic";
import {
  resolveEventColors,
  GOOGLE_CALENDAR_COLORS,
  GOOGLE_CALENDAR_12_PALETTE,
  COLOR_LABELS_STORAGE_KEY,
  USER_COLOR_LABELS_STORAGE_KEY,
  DEFAULT_COLOR_LABELS,
  MASTER_EMAIL,
  MASTER_COLOR_LABELS,
} from "@/lib/googleColors";
import {
  X,
  Building,
  MapPin,
  User,
  Phone,
  Car,
  Bell,
  Briefcase,
  FileText,
  UploadCloud,
  DollarSign,
  CheckCircle2,
  Circle,
  CreditCard,
  Save,
  Wand2,
  GraduationCap,
  Navigation,
  CalendarCheck,
  Calendar,
  ArrowRight,
  Palette,
  Check,
  Trash2,
  Clock,
  RefreshCw,
  Key,
  Settings,
  SlidersHorizontal,
  Users,
  Pencil,
  Eye,
} from "lucide-react";
import {
  parseLectureText,
  sortContactPhones,
  mergeNotesWithReparsed,
  isValidOrganizationName,
  isValidContactPerson,
  cleanLectureRoomField,
  KOREAN_ADDRESS_REGEX,
  formatStructuredLectureText,
  parseStructuredLectureSections,
  sanitizeLectureFee,
} from "@/lib/parser";
import {
  checkIfLectureEvent,
  checkIfTravelEvent,
  checkIfExcludedNonLectureEvent,
  isEligibleLectureColor,
} from "@/lib/lectureClassifier";
import { cleanHtmlToPlainText, getKstDateString, checkIsMobileDevice } from "@/lib/utils";
import { ArrivalBufferModal } from "@/components/ArrivalBufferModal";

interface LectureDetailModalProps {
  item: LectureItem | null;
  isOpen: boolean;
  onClose: () => void;
  onSave: (updatedItem: LectureItem, syncTravelSchedule?: boolean) => Promise<void>;
  onDelete?: (item: LectureItem) => Promise<void>;
  originAddress: string;
  allLectures?: LectureItem[];
  tmapApiKey?: string;
  onOpenSettings?: () => void;
}

// 구글 캘린더 12가지 공식 색상 팔레트
const COLOR_PALETTE = GOOGLE_CALENDAR_12_PALETTE;

// PC 버전 모달 창 사용자 정의 높이 저장 키
const LECTURE_MODAL_HEIGHT_STORAGE_KEY = "lecture_modal_pc_height";

/**
 * T맵 경로 요약 텍스트 정돈 헬퍼
 * - 자택 출발 시 긴 주소 대신 사용자가 요청한 '우리집'으로 표기
 * - 목적지에는 T맵이 파악한 간단한 지역명(예: "청림중학교(화성시)")이 괄호 안에 깔끔히 표시되도록 정돈
 */
function formatTmapRouteDisplay(summary: string, isFromHome: boolean): string {
  if (!summary) return "";
  let s = summary;
  // 기존 "(15km · 07:49 출발)" 등 부가 괄호 정보 제거 (km 포함 정보만 제거)
  s = s.replace(/\s*\([^)]*km[^)]*\)/g, "").trim();

  // 화살표 구분자 기준 분리
  const arrow = s.includes("→") ? "→" : s.includes("->") ? "->" : "";
  if (arrow) {
    const [rawOrigin, ...rest] = s.split(arrow);
    let originPart = rawOrigin.trim();
    let destPart = rest.join(arrow).trim();

    // 목적지의 괄호 내 지역명을 간단한 시/군/구로 정돈 (예: "청림중학교(화성시 동탄구 산척동)" -> "청림중학교(화성시)")
    const parenMatch = destPart.match(/^([^(]+)\(([^)]+)\)$/);
    if (parenMatch) {
      const nameOnly = parenMatch[1].trim();
      const insideParen = parenMatch[2].trim();
      const simpleReg = extractSimpleRegion(insideParen);
      destPart = simpleReg ? `${nameOnly}(${simpleReg})` : `${nameOnly}`;
    }

    if (
      isFromHome ||
      originPart.includes("성호") ||
      originPart.includes("병점") ||
      originPart === DEFAULT_ORIGIN_ADDRESS
    ) {
      originPart = "우리집";
    }

    return `${originPart} → ${destPart}`;
  }

  return s;
}

/**
 * 세부 내용 텍스트 내의 모든 한국 전화번호(010, 02, 031~064, 070, 050x, 080, 1588 등)를
 * 스마트폰 앱 환경에서만 터치/클릭 시 다이얼 키패드 화면으로 바로 연결되는 파란색 링크 텍스트로 활성화하여 렌더링
 * (PC 앱에서는 순수 텍스트 그대로 표시)
 */
function renderTextWithPhoneLinks(text: string, isMobile: boolean = true): React.ReactNode {
  if (!text) return null;
  if (!isMobile) return text;

  // 010(모바일), 02(서울), 031~064(전국 유선), 070(인터넷), 050x, 080 및 전국대표번호(15xx, 16xx, 18xx) 정규식
  const phoneRegex =
    /(?:(?:01[016789]|02|0[3-6][1-5]|070|050[2-7]?|080)[-.\s]?\d{3,4}[-.\s]?\d{4}|(?:15[4-8]\d|16[0-8]\d|18\d{2})[-.\s]?\d{4})/g;

  const elements: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = phoneRegex.exec(text)) !== null) {
    const matchedText = match[0];
    const matchStart = match.index;

    // 매칭 앞부분 일반 텍스트
    if (matchStart > lastIndex) {
      elements.push(text.slice(lastIndex, matchStart));
    }

    // 다이얼러 전달용 숫자만 추출
    const cleanDigits = matchedText.replace(/[^0-9]/g, "");

    // 활성화된 전화번호 텍스트 (클릭 시 스마트폰 다이얼 화면으로 이동)
    elements.push(
      <a
        key={`phone-${matchStart}-${cleanDigits}`}
        href={`tel:${cleanDigits}`}
        onClick={(e) => {
          e.stopPropagation();
        }}
        className="text-blue-600 hover:text-blue-800 underline font-bold cursor-pointer inline-flex items-center gap-0.5 px-0.5 rounded hover:bg-blue-50 active:bg-blue-100 transition-colors select-text"
        title={`${matchedText} (터치 시 스마트폰 다이얼 화면으로 이동)`}
      >
        <Phone className="w-3 h-3 text-blue-500 inline shrink-0" />
        <span>{matchedText}</span>
      </a>
    );

    lastIndex = matchStart + matchedText.length;
  }

  // 매칭 뒷부분 남은 텍스트
  if (lastIndex < text.length) {
    elements.push(text.slice(lastIndex));
  }

  return elements;
}

export const LectureDetailModal: React.FC<LectureDetailModalProps> = ({
  item,
  isOpen,
  onClose,
  onSave,
  onDelete,
  originAddress,
  allLectures = [],
  tmapApiKey = "",
  onOpenSettings,
}) => {
  const { isSocialWorker, roleText } = useUserRole();
  const { data: session } = useSession();
  const currentEmail = (session?.user?.email || "").toLowerCase().trim();
  const isMaster = currentEmail === MASTER_EMAIL;

  const [formData, setFormData] = useState<LectureItem | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isExtractingCoreInfo, setIsExtractingCoreInfo] = useState(false);
  const [applyTravelSchedule, setApplyTravelSchedule] = useState(true);
  // T맵 실시간 경로 계산 상태
  const [isCalculatingTmap, setIsCalculatingTmap] = useState(false);
  const [tmapRouteSummary, setTmapRouteSummary] = useState<string>("");
  const [tmapDestRegion, setTmapDestRegion] = useState<string>("");
  const [tmapError, setTmapError] = useState<string>("");
  const [tmapNeedsKey, setTmapNeedsKey] = useState<boolean>(false);
  const [tmapSuccessNotice, setTmapSuccessNotice] = useState<string>("");
  // 12가지 색상 팔레트별 사용자 지정 텍스트 라벨 (마스터는 기존 설정 영구 보존, 신규 계정은 '강의' 외 모두 빈칸)
  const [colorLabels, setColorLabels] = useState<Record<string, string>>(
    isMaster ? MASTER_COLOR_LABELS : DEFAULT_COLOR_LABELS
  );
  // 이동시간 구간별 도착 여유시간 설정 모달 상태
  const [isBufferModalOpen, setIsBufferModalOpen] = useState(false);
  const [bufferRules, setBufferRules] = useState<ArrivalBufferRule[]>(DEFAULT_ARRIVAL_BUFFER_RULES);
  // 출발 일정표 자동 삭제 옵션 모달 상태
  const [isTravelDeleteModalOpen, setIsTravelDeleteModalOpen] = useState(false);
  const [autoDeleteTravel, setAutoDeleteTravel] = useState<boolean>(true);
  const [earlyDepartureAlarm, setEarlyDepartureAlarm] = useState<boolean>(true);
  // 스마트폰(모바일) 환경 감지 (전화번호 활성화 및 모바일 전용 기능 분기)
  const [isMobileDevice, setIsMobileDevice] = useState<boolean>(() => checkIsMobileDevice());
  // 세부 내용 편집 모드 여부 (스마트폰에서는 보기 모드 기본, PC에서는 항상 편집 모드 유지)
  const detailImageParserRef = useRef<ImageParserDropzoneHandle>(null);
  const [isDetailImageDragging, setIsDetailImageDragging] = useState(false);
  const detailDragDepthRef = useRef(0);

  useEffect(() => {
    const resetDrag = () => {
      detailDragDepthRef.current = 0;
      setIsDetailImageDragging(false);
    };
    resetDrag();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") resetDrag();
    };
    window.addEventListener("dragend", resetDrag);
    window.addEventListener("drop", resetDrag);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("dragend", resetDrag);
      window.removeEventListener("drop", resetDrag);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, item?.id]);
  const [isEditingDescription, setIsEditingDescription] = useState<boolean>(false);

  // PC 버전 모달 창 사용자 정의 높이 상태 (localStorage 연동)
  const [customModalHeight, setCustomModalHeight] = useState<number | null>(null);
  const [isResizing, setIsResizing] = useState<boolean>(false);
  const modalContainerRef = useRef<HTMLDivElement | null>(null);
  const isResizingRef = useRef<boolean>(false);
  const currentHeightRef = useRef<number | null>(null);

  // 저장된 사용자 모달 높이 불러오기
  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem(LECTURE_MODAL_HEIGHT_STORAGE_KEY);
        if (saved) {
          const parsed = parseInt(saved, 10);
          if (!isNaN(parsed) && parsed >= 400) {
            const maxAllowed = Math.max(450, window.innerHeight - 48);
            const clamped = Math.min(parsed, maxAllowed);
            setCustomModalHeight(clamped);
            currentHeightRef.current = clamped;
          }
        }
      } catch (err) {
        console.error("모달 높이 불러오기 오류:", err);
      }
    }
  }, []);

  // 브라우저 윈도우 리사이즈 시 현재 모달 높이가 화면을 벗어나지 않도록 보정
  useEffect(() => {
    const handleWindowResize = () => {
      if (typeof window === "undefined") return;
      const maxAllowed = Math.max(450, window.innerHeight - 48);
      setCustomModalHeight((prev) => {
        if (prev && prev > maxAllowed) {
          currentHeightRef.current = maxAllowed;
          return maxAllowed;
        }
        return prev;
      });
    };
    window.addEventListener("resize", handleWindowResize);
    return () => window.removeEventListener("resize", handleWindowResize);
  }, []);

  // PC버전 모달 창 높이 조절 마우스 드래그 핸들러
  const handleResizeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (!modalContainerRef.current) return;
    const startY = e.clientY;
    const startRect = modalContainerRef.current.getBoundingClientRect();
    const startHeight = startRect.height;

    isResizingRef.current = true;
    setIsResizing(true);

    document.body.style.userSelect = "none";
    document.body.style.cursor = "ns-resize";

    const onMouseMove = (moveEvent: MouseEvent) => {
      if (!isResizingRef.current) return;
      moveEvent.preventDefault();
      const deltaY = moveEvent.clientY - startY;
      const minHeight = 450;
      const maxHeight = Math.max(minHeight, window.innerHeight - 48);
      const nextHeight = Math.round(Math.min(Math.max(startHeight + deltaY, minHeight), maxHeight));

      setCustomModalHeight(nextHeight);
      currentHeightRef.current = nextHeight;
    };

    const onMouseUp = () => {
      if (!isResizingRef.current) return;
      isResizingRef.current = false;
      setIsResizing(false);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";

      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);

      // 조절된 길이를 localStorage에 저장하여 다음번에도 기본값으로 유지
      if (currentHeightRef.current) {
        try {
          localStorage.setItem(
            LECTURE_MODAL_HEIGHT_STORAGE_KEY,
            String(currentHeightRef.current)
          );
        } catch (err) {
          console.error("모달 높이 저장 오류:", err);
        }
      }
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  // 우측 하단 손잡이 더블클릭 시 기본 크기로 복원 (초기화)
  const handleResetModalHeight = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setCustomModalHeight(null);
    currentHeightRef.current = null;
    try {
      localStorage.removeItem(LECTURE_MODAL_HEIGHT_STORAGE_KEY);
    } catch (err) {
      console.error("모달 높이 초기화 오류:", err);
    }
  };

  // 세부 내용(메모) 영역 동적 최대 높이 계산
  // - 스마트폰(모바일)에서는 내부 스크롤 박스로 가두지 않고(null), 모달 본문 스크롤을 통해 전체 내용을 끝까지 시원하게 볼 수 있도록 함
  // - PC에서는 사용자가 모달 길이를 늘리면 세부 내용 영역도 비례하여 확장
  const dynamicNotesMaxHeight = React.useMemo(() => {
    if (isMobileDevice) return null;
    if (customModalHeight) {
      // 기본 모달 높이(약 650px) 대비 확장된 길이만큼 세부 내용 영역의 최대 높이도 비례하여 확장
      const extra = Math.max(0, customModalHeight - 650);
      return Math.max(360, 360 + extra);
    }
    return 360;
  }, [isMobileDevice, customModalHeight]);

  useEffect(() => {
    const handleDeviceChange = () => {
      setIsMobileDevice(checkIsMobileDevice());
    };
    handleDeviceChange();
    window.addEventListener("resize", handleDeviceChange);
    return () => window.removeEventListener("resize", handleDeviceChange);
  }, []);

  const { backdropProps, contentProps } = useBackdropClose(onClose);
  const {
    backdropProps: travelDeleteBackdropProps,
    contentProps: travelDeleteContentProps,
  } = useBackdropClose(() => {
    lastBufferClosedAtRef.current = Date.now();
    markModalClosedNow();
    setIsTravelDeleteModalOpen(false);
  });

  const formRef = useRef<HTMLFormElement | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const titleInputRef = useRef<HTMLTextAreaElement | null>(null);
  const paidDateInputRef = useRef<HTMLInputElement | null>(null);
  const touchStartYRef = useRef<number>(0);
  const touchStartScrollTopRef = useRef<number>(0);
  const isTouchDraggingRef = useRef<boolean>(false);
  const formDataRef = useRef<LectureItem | null>(null);
  const isOpenRef = useRef<boolean>(isOpen);
  const lastInitializedKeyRef = useRef<string | null>(null);

  formDataRef.current = formData;
  isOpenRef.current = isOpen;

  // 모달 내부에서 수납 상태·입금일·강의완료 상태를 변경할 때 하단 저장 버튼을 누르지 않고 닫더라도 즉시 로컬 및 구글 캘린더에 반영
  const persistStatusChangeImmediately = (nextItem: LectureItem) => {
    if (!nextItem.id || nextItem.id.startsWith("new_")) return;
    Promise.resolve(onSave(nextItem, false)).catch((err) => {
      console.warn("모달 상태 변경 즉시 저장 오류:", err);
    });
  };

  // 세부내용 텍스트 유무 및 엔터(줄바꿈)에 따른 스마트 높이 자동 조절
  // - 텍스트가 없으면 3~4칸 높이(약 88px)로 축소하여 하단 버튼이 바로 보이도록 함
  // - 텍스트 입력 및 엔터 줄바꿈 시 내용에 맞춰 자동 확장
  // - PC에서는 dynamicNotesMaxHeight까지 확장 후 스크롤 생성, 모바일에서는 내용 전체 높이만큼 자연스럽게 자동 확장되어 내부 스크롤 갇힘 방지
  const adjustTextareaHeight = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const rawVal = el.value || "";
    const minHeight = 88; // 3~4칸 기본 높이
    const maxHeight = dynamicNotesMaxHeight;

    if (!rawVal.trim()) {
      el.style.height = `${minHeight}px`;
      el.style.overflowY = "hidden";
      return;
    }

    if (maxHeight) {
      const calculatedHeight = Math.min(Math.max(el.scrollHeight, minHeight), maxHeight);
      el.style.height = `${calculatedHeight}px`;
      el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
    } else {
      // 모바일 등 maxHeight 제한이 없는 경우 내용 전체 높이에 맞춰 자동 확장
      el.style.height = `${Math.max(el.scrollHeight, minHeight)}px`;
      el.style.overflowY = "hidden";
    }
  };

  // 스마트폰 환경에서 보기 모드 -> 편집 모드 전환 시 사용자 제스처 컨텍스트를 유지한 채 즉시 커서 포커스 부여
  const enterDescriptionEditMode = () => {
    // 텍스트 드래그 선택(복사) 직후에는 편집 모드 전환을 건너뜀
    if (typeof window !== "undefined" && window.getSelection()?.toString()) {
      return;
    }
    flushSync(() => {
      setIsEditingDescription(true);
    });
    adjustTextareaHeight();
    textareaRef.current?.focus();
  };

  useEffect(() => {
    if (isOpen) {
      const t = setTimeout(adjustTextareaHeight, 0);
      return () => clearTimeout(t);
    }
  }, [isOpen, formData?.rawDescription, formData?.isLecture, dynamicNotesMaxHeight]);

  // 신규 일정 생성(또는 제목이 비어 있는 일정)으로 팝업창이 열릴 때 '일정 제목' 입력란으로 자동 포커스 이동
  useEffect(() => {
    if (isOpen && formData) {
      const isNew = Boolean((formData.id || "").startsWith("new_") || !formData.summary);
      if (isNew) {
        // DOM 마운트 및 브라우저 렌더링 완료 후 안정적으로 포커스 부여
        const timer = setTimeout(() => {
          if (titleInputRef.current) {
            titleInputRef.current.focus();
            const len = titleInputRef.current.value.length;
            titleInputRef.current.setSelectionRange(len, len);
          }
        }, 50);
        return () => clearTimeout(timer);
      }
    }
  }, [isOpen, formData?.id]);

  // 스마트폰 터치 환경에서 세부내용 박스(textarea)를 터치하고 위아래로 쓸어올려도
  // 팝업창 본문 스크롤이 멈추지 않고 부드럽게 스크롤되도록 터치 이벤트 연동
  const handleTextareaTouchStart = (e: React.TouchEvent<HTMLTextAreaElement>) => {
    if (e.touches.length === 1) {
      touchStartYRef.current = e.touches[0].clientY;
      touchStartScrollTopRef.current = scrollBodyRef.current?.scrollTop || 0;
      isTouchDraggingRef.current = true;
    }
  };

  const handleTextareaTouchMove = (e: React.TouchEvent<HTMLTextAreaElement>) => {
    if (!isTouchDraggingRef.current || e.touches.length !== 1) return;
    const textarea = e.currentTarget;
    const scrollContainer = scrollBodyRef.current;
    if (!scrollContainer) return;

    const currentY = e.touches[0].clientY;
    const deltaY = touchStartYRef.current - currentY; // 위로 쓸어올리면 양수(화면 아래로 스크롤)

    const isTextareaScrollable =
      textarea.scrollHeight > textarea.clientHeight + 4 &&
      textarea.style.overflowY !== "hidden";

    if (!isTextareaScrollable) {
      // textarea 내부에 스크롤할 내용이 없으면 모달 팝업 본문 스크롤 전체를 직접 스크롤
      scrollContainer.scrollTop = touchStartScrollTopRef.current + deltaY;
      return;
    }

    // textarea 내부에 자체 스크롤할 내용이 있는 경우:
    // 맨 위에서 더 아래로 내리거나 맨 아래에서 더 위로 올릴 때 본문 스크롤 연동
    const atTop = textarea.scrollTop <= 0 && deltaY < 0;
    const atBottom =
      textarea.scrollTop + textarea.clientHeight >= textarea.scrollHeight - 2 && deltaY > 0;

    if (atTop || atBottom) {
      scrollContainer.scrollTop = touchStartScrollTopRef.current + deltaY;
    }
  };

  const handleTextareaTouchEnd = () => {
    isTouchDraggingRef.current = false;
  };

  useEffect(() => {
    if (isOpen) {
      setBufferRules(getSavedArrivalBufferRules());
      setAutoDeleteTravel(getSavedAutoDeletePassedTravel());
      setEarlyDepartureAlarm(getSavedEarlyDepartureAlarm());
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    // 마스터 계정(mr7035@gmail.com)은 기존 전체 팔레트 라벨 유지, 신규/일반 사용자는 '강의'만 기본값 유지
    const baseDefault = isMaster ? MASTER_COLOR_LABELS : DEFAULT_COLOR_LABELS;
    const activeStorageKey = isMaster
      ? COLOR_LABELS_STORAGE_KEY
      : currentEmail
      ? `${COLOR_LABELS_STORAGE_KEY}_${currentEmail}`
      : null;
    const activeUserKey = isMaster
      ? USER_COLOR_LABELS_STORAGE_KEY
      : currentEmail
      ? `${USER_COLOR_LABELS_STORAGE_KEY}_${currentEmail}`
      : null;

    // 로컬 저장소의 사용자 직접 수정 내역을 읽어들이는 헬퍼 (사용자의 직접 수정이 최종 권한)
    const getLocalUserLabels = (): {
      legacyNonEmpty: Record<string, string>;
      userOverrides: Record<string, string>;
    } => {
      const legacyNonEmpty: Record<string, string> = {};
      let userOverrides: Record<string, string> = {};
      if (typeof window === "undefined") {
        return { legacyNonEmpty, userOverrides };
      }

      if (activeStorageKey) {
        try {
          const savedLegacy = localStorage.getItem(activeStorageKey);
          if (savedLegacy) {
            const parsedLegacy = JSON.parse(savedLegacy);
            if (parsedLegacy && typeof parsedLegacy === "object") {
              for (const [k, v] of Object.entries(parsedLegacy)) {
                if (typeof v === "string" && v.trim() !== "") {
                  legacyNonEmpty[k] = v;
                }
              }
            }
          }
        } catch (e) {
          console.warn("색상 라벨 로컬 저장소 불러오기 실패:", e);
        }
      }

      if (activeUserKey) {
        try {
          const savedUser = localStorage.getItem(activeUserKey);
          if (savedUser) {
            const parsedUser = JSON.parse(savedUser);
            if (parsedUser && typeof parsedUser === "object") {
              userOverrides = parsedUser;
            }
          }
        } catch (e) {
          console.warn("사용자 지정 색상 라벨 불러오기 실패:", e);
        }
      }

      return { legacyNonEmpty, userOverrides };
    };

    // 1. 브라우저 localStorage에서 먼저 읽어 즉각 반영 (사용자 직접 수정본 최우선)
    const { legacyNonEmpty, userOverrides } = getLocalUserLabels();
    const initialMerged: Record<string, string> = {
      ...baseDefault,
      ...legacyNonEmpty,
      ...userOverrides,
    };
    setColorLabels(initialMerged);
    if (typeof window !== "undefined" && activeStorageKey) {
      localStorage.setItem(activeStorageKey, JSON.stringify(initialMerged));
    }

    // 2. 서버 설정 파일과 동기화하되, 사용자의 직접 수정값(userOverrides / legacyNonEmpty)을 최우선으로 유지
    const fetchUrl = currentEmail
      ? `/api/settings/color-labels?email=${encodeURIComponent(currentEmail)}`
      : "/api/settings/color-labels";

    fetch(fetchUrl, { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.labels) {
          const { legacyNonEmpty: latestLegacy, userOverrides: latestUser } = getLocalUserLabels();
          const serverNonEmpty: Record<string, string> = {};
          for (const [k, v] of Object.entries(data.labels)) {
            if (typeof v === "string" && v.trim() !== "") {
              serverNonEmpty[k] = v;
            }
          }

          setColorLabels((prev) => {
            const prevNonEmpty: Record<string, string> = {};
            for (const [k, v] of Object.entries(prev)) {
              if (typeof v === "string" && v.trim() !== "") {
                prevNonEmpty[k] = v;
              }
            }
            // 우선순위: 기본값 < 서버 저장값 < 로컬 기존 비어있지 않은 값 < 사용자 직접 수정값(최종 권한)
            const merged: Record<string, string> = {
              ...baseDefault,
              ...serverNonEmpty,
              ...prevNonEmpty,
              ...latestLegacy,
              ...latestUser,
            };
            if (typeof window !== "undefined" && activeStorageKey) {
              localStorage.setItem(activeStorageKey, JSON.stringify(merged));
            }
            return merged;
          });
        }
      })
      .catch((err) => console.warn("서버 색상 라벨 동기화 오류:", err));
  }, [isOpen, currentEmail, isMaster]);

  const handleColorLabelChange = (colorId: string, labelText: string) => {
    const key = colorId || "default";
    setColorLabels((prev) => {
      const next = { ...prev, [key]: labelText };
      const activeStorageKey = isMaster
        ? COLOR_LABELS_STORAGE_KEY
        : currentEmail
        ? `${COLOR_LABELS_STORAGE_KEY}_${currentEmail}`
        : null;
      const activeUserKey = isMaster
        ? USER_COLOR_LABELS_STORAGE_KEY
        : currentEmail
        ? `${USER_COLOR_LABELS_STORAGE_KEY}_${currentEmail}`
        : null;

      if (typeof window !== "undefined") {
        try {
          if (activeUserKey) {
            const rawOverrides = localStorage.getItem(activeUserKey);
            const currentOverrides = rawOverrides ? JSON.parse(rawOverrides) : {};
            const nextOverrides = { ...currentOverrides, [key]: labelText };
            localStorage.setItem(activeUserKey, JSON.stringify(nextOverrides));
          }
          if (activeStorageKey) {
            localStorage.setItem(activeStorageKey, JSON.stringify(next));
          }
        } catch (e) {
          console.warn("로컬 색상 라벨 저장 오류:", e);
        }
      }
      // 사용자가 수정한 내용을 서버에 비동기 저장
      fetch("/api/settings/color-labels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ labels: next, email: currentEmail }),
      }).catch((err) => console.error("서버 색상 라벨 영구 저장 실패:", err));
      return next;
    });
  };

  // T맵 API를 호출하여 강의 날짜 및 출발시간(강의 30분 전 도착 목표, 당일 이전 강의가 있으면 이전 강의장소 출발) 기준 예측 소요시간 산출
  // (오로지 '강의ON' 일정에 대해서만 작동)
  const fetchTmapTravelTime = async (
    targetItem: LectureItem,
    manual: boolean = false,
    regionOnly: boolean = false
  ) => {
    if (!targetItem.isLecture || targetItem.isTravelItem) {
      return;
    }
    const destQuery = extractDestinationQuery(targetItem);
    if (!destQuery && !targetItem.organization && !targetItem.orgAddress) {
      if (manual) {
        setTmapError("목적지(기관주소, 기관명 또는 일정 제목)를 먼저 입력해 주세요.");
      }
      return;
    }

    const {
      originAddress: effectiveOrigin,
      originOrganization,
      originOrgAddress,
      prevLecture: targetPrevLecture,
    } = getEffectiveOriginForLecture(
      targetItem,
      allLectures,
      originAddress
    );

    if (!regionOnly) {
      setIsCalculatingTmap(true);
      setTmapError("");
      setTmapNeedsKey(false);
    }

    try {
      const res = await fetch("/api/traffic", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin: effectiveOrigin || DEFAULT_ORIGIN_ADDRESS,
          originOrganization: originOrganization || "",
          originOrgAddress: originOrgAddress || "",
          destination: destQuery,
          organization: targetItem.organization || "",
          orgAddress: targetItem.orgAddress || "",
          lectureStartDateTime: targetItem.startDateTime,
          tmapApiKey,
          bufferRules,
        }),
      });
      const data = await res.json();

      if (data.success && typeof data.travelMinutes === "number") {
        const newMinutes = data.travelMinutes;
        const isFromHome = !targetPrevLecture;
        const originDisplay = isFromHome ? "우리집" : (originOrganization || effectiveOrigin);

        // 목적지 표시: T맵이 파악한 간단한 지역명(예: "화성시")을 괄호에 포함 (예: "청림중학교(화성시)")
        const baseDestName = (targetItem.organization || data.destName || destQuery || "").replace(/\s*\([^)]*\)/g, "").trim();
        const simpleReg = data.destRegion || extractSimpleRegion(data.destAddress || targetItem.orgAddress || "");
        if (simpleReg) {
          setTmapDestRegion(simpleReg);
        }
        const destDisplay = simpleReg ? `${baseDestName}(${simpleReg})` : baseDestName;

        const rawSummary = data.routeSummary || `${originDisplay} → ${destDisplay}`;
        setTmapRouteSummary(formatTmapRouteDisplay(rawSummary, isFromHome));

        // 이미 달력에 출발일정 배지가 있어 지역명(괄호 표기)만 보강하는 모드일 때는 기존 출발시각/소요시간을 덮어쓰지 않음
        if (regionOnly) {
          return;
        }

        // 비동기 T맵 응답 대기 중 모달이 닫혔거나 다른 일정으로 전환되었다면 덮어쓰지 않음
        if (!isOpenRef.current) {
          return;
        }
        const latestBaseItem =
          formDataRef.current && formDataRef.current.id === targetItem.id
            ? formDataRef.current
            : targetItem;

        // 새로 산출된 권장 출발 및 도착 시간 계산
        const newTraffic = calculateDepartureSchedule(
          latestBaseItem.startDateTime,
          effectiveOrigin || DEFAULT_ORIGIN_ADDRESS,
          latestBaseItem.orgAddress,
          newMinutes,
          bufferRules
        );

        const updatedItem: LectureItem = {
          ...latestBaseItem,
          travelMinutes: newMinutes,
          departureTime: newTraffic.departureTime,
          arrivalTargetTime: newTraffic.arrivalTargetTime,
        };

        setFormData(updatedItem);

        // 이미 등록된 강의인 경우: 팝업과 달력 출발일정 배지가 엇갈리지 않도록 즉시 동기화
        if (
          (manual || newMinutes !== latestBaseItem.travelMinutes) &&
          updatedItem.id &&
          !updatedItem.id.startsWith("new_") &&
          updatedItem.isLecture
        ) {
          try {
            await onSave(updatedItem, true);
            if (manual) {
              setTmapSuccessNotice("출발일정표가 갱신되었습니다.");
              setTimeout(() => setTmapSuccessNotice(""), 3000);
            }
          } catch (saveErr) {
            console.warn("T맵 계산 결과 즉시 대체 실패:", saveErr);
          }
        }
      } else {
        if (data.needsApiKey) {
          setTmapNeedsKey(true);
        }
        setTmapError(data.message || "T맵 경로 계산 실패");
      }
    } catch (e: any) {
      setTmapError("T맵 서버 통신 오류");
    } finally {
      setIsCalculatingTmap(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !item) {
      lastInitializedKeyRef.current = null;
      if (!item) {
        setFormData(null);
      }
      return;
    }

    // 동일한 일정 팝업이 열려 있는 동안 백그라운드 저장(saveToLocal 등)으로 item 참조만 바뀐 경우에는
    // 사용자가 모달에서 수정 중인 폼 데이터(수납 여부, 입금일, 텍스트 등)를 초기화하지 않고 보존
    const currentInitKey = `${item.id}|${originAddress || ""}|${tmapApiKey || ""}`;
    if (lastInitializedKeyRef.current === currentInitKey && formDataRef.current?.id === item.id) {
      return;
    }
    lastInitializedKeyRef.current = currentInitKey;

    if (item) {
      const summary = (item.summary || "").trim();
      const combinedDescForTravel = [item.rawDescription, item.notes].filter(Boolean).join("\n");
      // 제목이 실제로 🚗 또는 [출발] 형태이거나 travel_ ID, 또는 checkIfTravelEvent에 부합하는 경우 출발 일정으로 엄격 인정!
      const isActualTravel =
        Boolean(item.isTravelItem) ||
        (item.id || "").startsWith("travel_") ||
        checkIfTravelEvent(summary, combinedDescForTravel);

      // 💡 출발/이동 일정인 경우: 일반 강의 파싱(parseLectureText)을 건너뛰어 기관명, 방문장소 등이 잘못 채워지는 현상을 원천 방지
      if (isActualTravel) {
        const initialData: LectureItem = {
          ...item,
          rawDescription: cleanHtmlToPlainText(item.rawDescription || ""),
          organization: "", // 출발/이동 일정은 목적지 기관명을 표시하지 않음
          orgAddress: item.orgAddress || "",
          contactPerson: item.contactPerson || "",
          contactPhone1: item.contactPhone1 || "",
          contactPhone2: item.contactPhone2 || "",
          visitLocation: "", // 출발/이동 일정은 방문장소를 비워둠
          lectureLocation: "", // 출발/이동 일정은 강의장소를 비워둠
          targetAgeOrGrade: "",
          targetHeadcount: "",
          parking: "",
          supplies: "",
          notes: cleanHtmlToPlainText(item.notes || item.rawDescription || ""),
          isTravelItem: true,
          isLecture: false,
          hasTravelEvent: false,
          travelMinutes: item.travelMinutes || 45,
          googleColorId: item.googleColorId || "8", // 회색 기본값 유지
        };

        setFormData(initialData);
        setApplyTravelSchedule(false);
        setTmapRouteSummary("");
        setTmapError("");
        setTmapNeedsKey(false);
        const currentIsMobile = checkIsMobileDevice();
        setIsMobileDevice(currentIsMobile);
        const isNewItem = Boolean((item.id || "").startsWith("new_") || !item.summary);
        // 스마트폰 환경에서는 기존 일정 조회 시 전화번호 링크가 활성화되는 보기 모드(false)로 시작
        setIsEditingDescription(!currentIsMobile ? true : isNewItem);
        return;
      }

      const isExcluded = checkIfExcludedNonLectureEvent(summary, item.rawDescription || "");
      const eligibleColor = isEligibleLectureColor(item.googleColorId);
      const isLec =
        item.manualLectureOverride !== undefined
          ? Boolean(item.isLecture)
          : isExcluded || !eligibleColor
            ? false
            : item.isLecture !== undefined
              ? Boolean(item.isLecture)
              : false;
      // 강의장소는 도로명 주소가 아닌 건물 실내 공간(몇 층, 어느 실 - 교실, 과학실, 시청각실 등)만 정제 추출
      const cleanedLectureLoc = cleanLectureRoomField(item.lectureLocation);

      // 만약 item.lectureLocation에 도로명/지번 주소가 섞여있었고 orgAddress가 비어있다면 주소 자동 구출
      let resolvedOrgAddr = item.orgAddress || "";
      if (!isLikelyAddress(resolvedOrgAddr)) {
        resolvedOrgAddr = "";
      }
      if (!resolvedOrgAddr && item.lectureLocation) {
        const addrMatch = item.lectureLocation.match(KOREAN_ADDRESS_REGEX);
        if (addrMatch && isLikelyAddress(addrMatch[0].trim())) {
          resolvedOrgAddr = addrMatch[0].trim();
        }
      }

      const cleanedOrgAddr = isLikelyAddress(resolvedOrgAddr)
        ? sanitizeAddressField(resolvedOrgAddr, cleanedLectureLoc, item.visitLocation)
        : "";

      // 과거 T맵 자동완성 등으로 인해 제목/설명에 없는 임의 상호명(예: "선아기획")이나 문법 오류("매니저라고" 등)가 들어간 경우 정제
      const rawOrg = (item.organization || "").trim();
      const isInvalidOrg = Boolean(rawOrg) && !isValidOrganizationName(rawOrg);
      const sourceText = `${item.summary || ""} ${item.rawDescription || ""}`;
      const isForcedBogusOrg =
        Boolean(rawOrg) &&
        !sourceText.includes(rawOrg) &&
        !cleanedOrgAddr &&
        Boolean(item.orgAddress && item.orgAddress.includes(rawOrg));
      const cleanedOrg = (isForcedBogusOrg || isInvalidOrg) ? "" : rawOrg;

      // 원문(rawDescription / rawLocation) 또는 참고사항(notes)이 있을 때 누락되거나 과거 버그로 잘못 파싱된('교사', '선생님', '안녕하세' 등 단독 직함/인사말) 담당자·연락처·기관명 자동 보완
      const combinedDescription = [item.rawDescription, item.notes].filter(Boolean).join("\n");
      const autoReparsed = parseLectureText({
        title: item.summary || "",
        description: combinedDescription,
        location: item.rawLocation || cleanedOrgAddr || "",
      });
      const rawContact = (item.contactPerson || "").trim();
      const isInvalidContact = !isValidContactPerson(rawContact);
      const resolvedContactPerson = isInvalidContact
        ? (isValidContactPerson(autoReparsed.contactPerson) ? autoReparsed.contactPerson || "" : "")
        : rawContact;

      let initialRawDescription = cleanHtmlToPlainText(
        item.rawDescription !== undefined && item.rawDescription !== ""
          ? item.rawDescription
          : item.notes || ""
      );
      if (isInvalidOrg && rawOrg && initialRawDescription) {
        initialRawDescription = initialRawDescription
          .split(/\r?\n/)
          .filter((line) => line.trim() !== rawOrg)
          .join("\n")
          .trim();
      }

      const existingStructured = parseStructuredLectureSections(initialRawDescription);
      const resolvedLectureLocation =
        (existingStructured?.isStructured ? existingStructured.lectureLocation : "") ||
        autoReparsed.lectureLocation ||
        cleanedLectureLoc ||
        "";

      // 기존 주차(parking), 준비물(supplies), 참고사항(notes) 및 원문(rawDescription)의 1~6번 외 모든 내용을 통합
      // 이때 강의장소(resolvedLectureLocation)로 배정된 줄(예: ". 장소: 본교 3층 강당")은 참고사항에서 중복 제거
      const mergedNotes = mergeNotesWithReparsed(
        item.notes,
        autoReparsed.notes,
        item.parking,
        item.supplies,
        resolvedLectureLocation
      );

      const rawPhone1 = (item.contactPhone1 || autoReparsed.contactPhone1 || "").trim();
      const rawPhone2 = (item.contactPhone2 || autoReparsed.contactPhone2 || "").trim();
      // 연락처1에는 010 번호, 연락처2에는 지역번호가 우선 배정되도록 자동 정렬
      const { contactPhone1: resolvedPhone1, contactPhone2: resolvedPhone2 } = sortContactPhones(rawPhone1, rawPhone2);

      const reparsedOrgAddr = (autoReparsed.orgAddress && isLikelyAddress(autoReparsed.orgAddress)) ? autoReparsed.orgAddress : "";
      const rawLocCandidate = (
        item.rawLocation !== undefined
          ? item.rawLocation
          : cleanedOrgAddr || reparsedOrgAddr || ""
      ).trim();
      const initialRawLocation =
        rawLocCandidate && !isLikelyAddress(rawLocCandidate) && !isValidOrganizationName(rawLocCandidate)
          ? ""
          : rawLocCandidate;

      const candidateOrg = resolveShortLocationName(cleanedOrg || autoReparsed.organization || "");
      const validOrg = isValidOrganizationName(candidateOrg) ? candidateOrg : "";
      const finalInitialOrgAddr =
        cleanedOrgAddr ||
        reparsedOrgAddr ||
        (isLikelyAddress(initialRawLocation) ? initialRawLocation : "");
      const finalInitialFee = item.fee || autoReparsed.fee || 0;

      // 이미 등록된 일정도 최신 분류 기준 소급 적용
      const evaluatedModalIsLec =
        !isExcluded && eligibleColor
          ? checkIfLectureEvent(summary, initialRawDescription, finalInitialFee, validOrg, {
              orgAddress: finalInitialOrgAddr,
              contactPerson: resolvedContactPerson,
              contactPhone1: resolvedPhone1,
              lectureLocation: resolvedLectureLocation,
              visitLocation: item.visitLocation || autoReparsed.visitLocation || "",
              parking: item.parking || autoReparsed.parking || "",
              googleColorId: item.googleColorId,
            })
          : false;

      const wasMissingStructuredOrg =
        !rawOrg || (existingStructured?.isStructured && !existingStructured.organization);
      // 사용자가 수동으로 강의 여부를 직접 지정하지 않은 경우(!item.manualLectureOverride)에만 자동 복원 적용
      const isRecoveredSchoolOrg =
        !item.manualLectureOverride &&
        wasMissingStructuredOrg &&
        Boolean(validOrg) &&
        evaluatedModalIsLec &&
        eligibleColor &&
        !isExcluded;
      const effectiveModalManualOverride = isRecoveredSchoolOrg
        ? undefined
        : item.manualLectureOverride !== undefined
          ? Boolean(item.manualLectureOverride)
          : undefined;
      // 수동 지정(manualLectureOverride)이 있는 경우 사용자의 의도를 최우선으로 반영하고,
      // 수동 지정이 없는 경우에만 비강의 제외 키워드(isExcluded) 및 색상 기준(eligibleColor)을 적용
      const resolvedModalIsLec = effectiveModalManualOverride !== undefined
        ? Boolean(item.isLecture)
        : isExcluded || !eligibleColor
          ? false
          : evaluatedModalIsLec;
      const finalVisitLoc =
        (existingStructured?.isStructured ? existingStructured.visitLocation : "") ||
        item.visitLocation ||
        autoReparsed.visitLocation ||
        "";
      const cleanedMergedNotes = existingStructured?.isStructured
        ? existingStructured.notes
        : cleanHtmlToPlainText(mergedNotes);
      const plainGeneralDesc = existingStructured?.isStructured
        ? (existingStructured.notes || "")
        : initialRawDescription;
      const structuredInitialDesc = resolvedModalIsLec
        ? formatStructuredLectureText({
            organization:
              (existingStructured?.isStructured ? existingStructured.organization : "") || validOrg,
            orgAddress:
              (existingStructured?.isStructured ? existingStructured.orgAddress : "") ||
              finalInitialOrgAddr,
            contactPerson:
              (existingStructured?.isStructured ? existingStructured.contactPerson : "") ||
              resolvedContactPerson,
            contactPhone1:
              (existingStructured?.isStructured ? existingStructured.contactPhone1 : "") ||
              resolvedPhone1,
            contactPhone2:
              (existingStructured?.isStructured ? existingStructured.contactPhone2 : "") ||
              resolvedPhone2,
            visitLocation: finalVisitLoc,
            lectureLocation:
              (existingStructured?.isStructured ? existingStructured.lectureLocation : "") ||
              resolvedLectureLocation,
            notes: cleanedMergedNotes,
            fee: finalInitialFee,
            isPaid: Boolean(item.isPaid),
            paidDate: item.isPaid ? (item.paidDate || "") : "",
          })
        : plainGeneralDesc;

      const autoCompletedOnOpen =
        Boolean(item.isCompleted) ||
        (resolvedModalIsLec && isLectureTimePassed(item, new Date(), "end"));

      // 달력에 이미 연결된 출발일정 배지(🚗)가 있으면 그 배지의 실제 소요시간·출발·도착 시각을 최우선 반영하여
      // 달력 배지 시간(예: 14:01 출발, 24분 소요)과 팝업 표시 시간이 100% 일치하도록 보장
      const validLectureIds = new Set(
        allLectures.filter((l) => l.isLecture && !l.isTravelItem).map((l) => l.id)
      );
      const matchedTravel = resolvedModalIsLec
        ? allLectures.find((it) => isRelatedTravelEventCommon(it, item, validLectureIds))
        : undefined;

      let initialTravelMinutes = item.travelMinutes || 45;
      if (matchedTravel) {
        if (matchedTravel.startDateTime && matchedTravel.endDateTime) {
          const diffMin = Math.round(
            (new Date(matchedTravel.endDateTime).getTime() -
              new Date(matchedTravel.startDateTime).getTime()) /
              60000
          );
          if (diffMin > 0 && diffMin <= 360) {
            initialTravelMinutes = diffMin;
          } else if (matchedTravel.travelMinutes) {
            initialTravelMinutes = matchedTravel.travelMinutes;
          }
        } else if (matchedTravel.travelMinutes) {
          initialTravelMinutes = matchedTravel.travelMinutes;
        }
      }

      const initialData: LectureItem = {
        ...item,
        isPaid: Boolean(item.isPaid),
        paidDate: item.isPaid ? (item.paidDate || "") : "",
        rawLocation: initialRawLocation,
        rawDescription: structuredInitialDesc,
        lectureTopic: resolvedModalIsLec ? (item.lectureTopic || autoReparsed.lectureTopic || "") : "",
        organization: resolvedModalIsLec ? validOrg : "",
        orgAddress: resolvedModalIsLec ? finalInitialOrgAddr : "",
        contactPerson: resolvedModalIsLec ? resolvedContactPerson : "",
        contactPhone1: resolvedModalIsLec ? resolvedPhone1 : "",
        contactPhone2: resolvedModalIsLec ? resolvedPhone2 : "",
        visitLocation: resolvedModalIsLec ? finalVisitLoc : "",
        lectureLocation: resolvedModalIsLec ? resolvedLectureLocation : "",
        targetAgeOrGrade: resolvedModalIsLec ? (item.targetAgeOrGrade || autoReparsed.targetAgeOrGrade || "") : "",
        targetHeadcount: resolvedModalIsLec ? (item.targetHeadcount || autoReparsed.targetHeadcount || "") : "",
        fee: resolvedModalIsLec ? finalInitialFee : 0,
        parking: "",
        supplies: "",
        notes: resolvedModalIsLec ? cleanedMergedNotes : plainGeneralDesc,
        isCompleted: autoCompletedOnOpen,
        isTravelItem: isActualTravel, // "도착완료 카톡발송" 등 일반 일정은 출발 일정으로 절대 오인하지 않음
        isLecture: resolvedModalIsLec,
        manualLectureOverride: effectiveModalManualOverride,
        hasTravelEvent: resolvedModalIsLec ? (item.hasTravelEvent !== undefined ? item.hasTravelEvent : true) : false,
        travelMinutes: initialTravelMinutes,
        departureTime: matchedTravel?.startDateTime || item.departureTime,
        arrivalTargetTime: matchedTravel?.endDateTime || item.arrivalTargetTime,
        googleColorId: item.googleColorId || "", // 색상이 지정되지 않은 경우 구글 캘린더 기본 색상 유지
      };

      setFormData(initialData);
      setApplyTravelSchedule(true);
      setTmapRouteSummary("");
      setTmapDestRegion("");
      setTmapError("");
      setTmapNeedsKey(false);
      const currentIsMobile = checkIsMobileDevice();
      setIsMobileDevice(currentIsMobile);
      const isNewItem = Boolean((item.id || "").startsWith("new_") || !item.summary);
      // 스마트폰 환경에서는 기존 일정 조회 시 전화번호 링크가 활성화되는 보기 모드(false)로 시작
      setIsEditingDescription(!currentIsMobile ? true : isNewItem);

      // 달력에 아직 확정된 출발일정 배지가 없는 경우에만 모달 오픈 시 T맵 자동 조회 실행
      // (단, 강의 시작 시간이 이미 지난 강의는 출발 안내 박스가 표시되지 않으므로 불필요한 T맵 조회 생략)
      const hasSavedTravelBadge = Boolean(
        matchedTravel && matchedTravel.id && !matchedTravel.id.startsWith("travel_")
      );
      const isInitialLectureStarted = isLectureTimePassed(initialData, new Date(), "start");
      if (resolvedModalIsLec && !isInitialLectureStarted && extractDestinationQuery(initialData)) {
        if (!hasSavedTravelBadge) {
          fetchTmapTravelTime(initialData, false, false);
        } else if (!resolveDestinationRegionLabel(initialData)) {
          fetchTmapTravelTime(initialData, false, true);
        }
      }
    } else {
      // 선택된 일정이 없으면 내부 폼 데이터 초기화 (이전 일정 잔상 방지)
      setFormData(null);
    }
  }, [isOpen, item, originAddress, tmapApiKey]);

  const lastBufferClosedAtRef = useRef<number>(0);

  // Esc 키 및 스마트폰 뒤로가기를 누르면 내부 팝업(도착 여유시간 설정 등)이 열려 있을 때는 최신 팝업만 닫고, 없을 때만 현재 모달 닫기
  useEffect(() => {
    if (!isOpen) {
      setIsBufferModalOpen(false);
      setIsTravelDeleteModalOpen(false);
    }
  }, [isOpen]);

  useModalEscape(
    isOpen,
    () => {
      if (isBufferModalOpen) {
        lastBufferClosedAtRef.current = Date.now();
        markModalClosedNow();
        setIsBufferModalOpen(false);
        return;
      }
      if (isTravelDeleteModalOpen) {
        lastBufferClosedAtRef.current = Date.now();
        markModalClosedNow();
        setIsTravelDeleteModalOpen(false);
        return;
      }
      if (Date.now() - lastBufferClosedAtRef.current < 400) {
        return;
      }
      onClose();
    },
    20
  );

  // 💡 선택된 일정(item)과 현재 폼 데이터(formData)의 ID가 일치하지 않으면 이전 일정 잔상 방지를 위해 렌더링 차단
  if (!isOpen || !formData || !item || formData.id !== item.id) return null;

  const handleChange = (field: keyof LectureItem, value: any) => {
    setFormData((prev) => {
      if (!prev) return null;
      const next = { ...prev, [field]: value };

      // 수납 완료에서 다시 클릭하여 미수납(isPaid === false) 상태가 될 때는 선택했던 입금일(paidDate)도 함께 초기화
      if (field === "isPaid" && !value) {
        next.paidDate = "";
      }

      // 강사료·수납여부·입금일 수정 시: 세부 내용(rawDescription)이 1~8번 구조화 양식이라면 7. 강사료 항목도 실시간 동기화
      if ((field === "fee" || field === "isPaid" || field === "paidDate") && next.isLecture && !next.isTravelItem) {
        const feeVal = Number(next.fee) || 0;
        const existingStructured = parseStructuredLectureSections(next.rawDescription || "");
        if (existingStructured && existingStructured.isStructured) {
          next.rawDescription = formatStructuredLectureText({
            ...next,
            ...existingStructured,
            fee: feeVal,
            isPaid: Boolean(next.isPaid),
            paidDate: next.isPaid ? (next.paidDate || "") : "",
          });
        }
      }

      // 오로지 '강의ON'(isLecture === true) 일정에 대해서만 자동 파싱 수행
      if (next.isLecture && !next.isTravelItem && (field === "summary" || field === "rawDescription")) {
        const structured = parseStructuredLectureSections(next.rawDescription || "");
        if (structured && structured.isStructured) {
          next.organization = structured.organization;
          next.orgAddress = structured.orgAddress;
          next.rawLocation = structured.orgAddress || next.rawLocation || "";
          next.contactPerson = structured.contactPerson;
          next.contactPhone1 = structured.contactPhone1;
          next.contactPhone2 = structured.contactPhone2;
          next.visitLocation = structured.visitLocation;
          next.lectureLocation = structured.lectureLocation;
          next.notes = structured.notes;
          if (field === "rawDescription") {
            next.fee = structured.fee || 0;
            if (structured.isPaid !== undefined) {
              next.isPaid = structured.isPaid;
              next.paidDate = structured.isPaid ? (structured.paidDate || next.paidDate || "") : "";
            }
          } else if (structured.fee && structured.fee > 0) {
            next.fee = structured.fee;
          }
        }

        const parsed = parseLectureText({
          title: next.summary || "",
          description: next.rawDescription || "",
          location: next.orgAddress || next.rawLocation || "",
        });
        if (!structured?.isStructured) {
          const candOrg = resolveShortLocationName(
            parsed.organization || (isValidOrganizationName(next.organization) ? next.organization : "") || ""
          );
          next.organization = isValidOrganizationName(candOrg) ? candOrg : "";
          next.orgAddress = parsed.orgAddress || next.rawLocation || next.orgAddress || "";
          if (parsed.contactPerson && isValidContactPerson(parsed.contactPerson)) {
            next.contactPerson = parsed.contactPerson;
          }
          if (parsed.contactPhone1 || parsed.contactPhone2) {
            const sorted = sortContactPhones(
              parsed.contactPhone1 || next.contactPhone1,
              parsed.contactPhone2 || next.contactPhone2
            );
            next.contactPhone1 = sorted.contactPhone1;
            next.contactPhone2 = sorted.contactPhone2;
          }
          if (parsed.visitLocation) next.visitLocation = parsed.visitLocation;
          if (parsed.lectureLocation) {
            next.lectureLocation = cleanLectureRoomField(parsed.lectureLocation) || next.lectureLocation;
          }
          next.notes = parsed.notes || "";
        }
        if (parsed.lectureTopic) {
          next.lectureTopic = parsed.lectureTopic;
        }
        if (parsed.targetAgeOrGrade) {
          next.targetAgeOrGrade = parsed.targetAgeOrGrade;
        }
        if (parsed.targetHeadcount) {
          next.targetHeadcount = parsed.targetHeadcount;
        }
        if (!next.fee && parsed.fee) {
          next.fee = parsed.fee;
        }
      } else if (!next.isLecture && !next.isTravelItem && field === "rawDescription") {
        next.notes = value || "";
      }

      // 모달 안에서 수납 완료/미수납, 입금일, 강의 완료 여부를 토글했을 때는 즉시 저장
      if (field === "isPaid" || field === "paidDate" || field === "isCompleted") {
        persistStatusChangeImmediately(next);
      }

      return next;
    });
  };

  // 날짜/시간 포맷 및 수정 헬퍼 함수
  const getDatePart = (isoStr?: string) => {
    if (!isoStr) return "";
    // YYYY-MM-DD (10자리 종일 일정 날짜)인 경우 타임존 오차 없이 그대로 반환
    if (/^\d{4}-\d{2}-\d{2}$/.test(isoStr.trim())) {
      return isoStr.trim();
    }
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return "";
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${year}-${month}-${day}`;
    } catch {
      return "";
    }
  };

  // 로컬(KST) 오늘 날짜 문자열(YYYY-MM-DD) 반환
  const getTodayDateString = () => {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  // '오늘' 클릭 시 오늘 날짜를 입금일로 자동 입력하고 수납 완료(isPaid)로 전환
  const handleSetPaidToday = (e: React.MouseEvent) => {
    e.stopPropagation();
    const todayStr = getTodayDateString();
    setFormData((prev) => {
      if (!prev) return null;
      const next: LectureItem = {
        ...prev,
        paidDate: todayStr,
        isPaid: true,
      };
      if (next.isLecture && !next.isTravelItem) {
        const existingStructured = parseStructuredLectureSections(next.rawDescription || "");
        if (existingStructured && existingStructured.isStructured) {
          next.rawDescription = formatStructuredLectureText({
            ...next,
            ...existingStructured,
            fee: Number(next.fee) || 0,
            isPaid: true,
            paidDate: todayStr,
          });
        }
      }
      persistStatusChangeImmediately(next);
      return next;
    });
  };

  // 브라우저 네이티브 달력 날짜 선택기 열기
  const handleOpenPaidDatePicker = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (paidDateInputRef.current) {
      try {
        if (typeof paidDateInputRef.current.showPicker === "function") {
          paidDateInputRef.current.showPicker();
        } else {
          paidDateInputRef.current.focus();
          paidDateInputRef.current.click();
        }
      } catch {
        paidDateInputRef.current.focus();
        paidDateInputRef.current.click();
      }
    }
  };

  // 달력에서 날짜를 선택했을 때 입금일 반영 및 수납 완료(isPaid: true) 자동 처리
  const handlePaidDateChange = (val: string) => {
    setFormData((prev) => {
      if (!prev) return null;
      const nextIsPaid = val ? true : prev.isPaid;
      const next: LectureItem = {
        ...prev,
        paidDate: val,
        isPaid: nextIsPaid,
      };
      if (next.isLecture && !next.isTravelItem) {
        const existingStructured = parseStructuredLectureSections(next.rawDescription || "");
        if (existingStructured && existingStructured.isStructured) {
          next.rawDescription = formatStructuredLectureText({
            ...next,
            ...existingStructured,
            fee: Number(next.fee) || 0,
            isPaid: Boolean(nextIsPaid),
            paidDate: nextIsPaid ? (val || "") : "",
          });
        }
      }
      persistStatusChangeImmediately(next);
      return next;
    });
  };

  // 입금일 초기화 (지우기) -> 다시 '오늘 📅' 상태로 복귀
  const handleClearPaidDate = (e: React.MouseEvent) => {
    e.stopPropagation();
    handleChange("paidDate", "");
  };

  // 종료 날짜 추출 헬퍼 (구글 캘린더 종일 일정의 exclusive end.date +1일 및 밤 12시(00:00) 정각 종료 보정 포함)
  const getEndDatePart = (startIso?: string, endIso?: string) => {
    const range = getEventDateRange(startIso, endIso);
    if (range) {
      return range.endDayStr;
    }
    const startPart = getDatePart(startIso);
    if (!endIso) return startPart;
    return getDatePart(endIso) || startPart;
  };

  // 표시용 종료 날짜(YYYY-MM-DD)와 종료 시간(HH:mm)으로부터 실제 ISO 일시 문자열 생성
  // - 종료 시간이 "00:00"(밤 12시)인 경우 하루를 넘긴 것이 아니라 해당 종료 날짜의 24:00(다음 날 00:00:00)을 의미하므로 +1일 보정
  const buildTimedEndIso = (
    startDateStr: string,
    startTime: string,
    endDateStr: string,
    endTime: string
  ): string => {
    if (endTime === "00:00" && (endDateStr > startDateStr || startTime !== "00:00")) {
      const nextDayStr = addDaysToDateStr(endDateStr, 1);
      return new Date(`${nextDayStr}T00:00:00`).toISOString();
    }
    return new Date(`${endDateStr}T${endTime}:00`).toISOString();
  };

  const getTimePart = (isoStr?: string) => {
    if (!isoStr) return "09:00";
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return "09:00";
      const hours = String(d.getHours()).padStart(2, "0");
      const mins = String(d.getMinutes()).padStart(2, "0");
      return `${hours}:${mins}`;
    } catch {
      return "09:00";
    }
  };

  // YYYY-MM-DD 문자열에 1일을 더한 YYYY-MM-DD 반환 (구글 캘린더 종일 일정의 exclusive end.date 저장용)
  const addOneDayToDateStr = (dateStr: string): string => {
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + 1);
    const ny = dt.getFullYear();
    const nm = String(dt.getMonth() + 1).padStart(2, "0");
    const nd = String(dt.getDate()).padStart(2, "0");
    return `${ny}-${nm}-${nd}`;
  };

  const handleStartDateChange = (newDateStr: string) => {
    if (!formData || !newDateStr) return;
    const prevStartDate = getDatePart(formData.startDateTime);
    const prevEndDate = getEndDatePart(formData.startDateTime, formData.endDateTime);
    const startTime = getTimePart(formData.startDateTime);
    const endTime = getTimePart(formData.endDateTime);
    const range = getEventDateRange(formData.startDateTime, formData.endDateTime);
    const isAllDayOriginal = Boolean(
      range?.isAllDay ||
      /^\d{4}-\d{2}-\d{2}$/.test((formData.startDateTime || "").trim())
    );

    // 기존에 시작일과 종료일이 같았거나 새 시작일이 기존 종료일보다 뒤라면 종료일도 새 시작일로 맞춤
    const nextEndDateStr =
      !prevEndDate || prevStartDate === prevEndDate || newDateStr > prevEndDate
        ? newDateStr
        : prevEndDate;

    const newStart = isAllDayOriginal
      ? newDateStr
      : new Date(`${newDateStr}T${startTime}:00`).toISOString();
    const newEnd = isAllDayOriginal
      ? addDaysToDateStr(nextEndDateStr, 1)
      : buildTimedEndIso(newDateStr, startTime, nextEndDateStr, endTime);

    const nextStarted = isLectureTimePassed(
      { startDateTime: newStart, endDateTime: newEnd },
      new Date(),
      "start"
    );
    const nextEnded = isLectureTimePassed(
      { startDateTime: newStart, endDateTime: newEnd },
      new Date(),
      "end"
    );
    const updated = {
      ...formData,
      startDateTime: newStart,
      endDateTime: newEnd,
      isCompleted: formData.isLecture ? nextEnded : formData.isCompleted,
    };
    setFormData(updated);
    if (updated.isLecture && !nextStarted && extractDestinationQuery(updated)) {
      fetchTmapTravelTime(updated, false);
    }
  };

  const handleEndDateChange = (newEndDateStr: string) => {
    if (!formData) return;
    const startDateStr = getDatePart(formData.startDateTime) || new Date().toISOString().substring(0, 10);
    const targetEndDateStr = !newEndDateStr || newEndDateStr < startDateStr ? startDateStr : newEndDateStr;
    const startTime = getTimePart(formData.startDateTime);
    const endTime = getTimePart(formData.endDateTime);
    const range = getEventDateRange(formData.startDateTime, formData.endDateTime);
    const isAllDayOriginal = Boolean(
      range?.isAllDay ||
      /^\d{4}-\d{2}-\d{2}$/.test((formData.startDateTime || "").trim())
    );

    const newStart = isAllDayOriginal
      ? startDateStr
      : new Date(`${startDateStr}T${startTime}:00`).toISOString();
    const newEnd = isAllDayOriginal
      ? addDaysToDateStr(targetEndDateStr, 1)
      : buildTimedEndIso(startDateStr, startTime, targetEndDateStr, endTime);

    const nextEnded = isLectureTimePassed(
      { startDateTime: newStart, endDateTime: newEnd },
      new Date(),
      "end"
    );
    setFormData((prev) =>
      prev
        ? {
            ...prev,
            startDateTime: newStart,
            endDateTime: newEnd,
            isCompleted: prev.isLecture ? nextEnded : prev.isCompleted,
          }
        : null
    );
  };

  const handleStartTimeChange = (newStartTime: string) => {
    if (!formData || !newStartTime) return;
    const dateStr = getDatePart(formData.startDateTime) || new Date().toISOString().substring(0, 10);
    const prevStart = new Date(formData.startDateTime).getTime();
    const prevEnd = new Date(formData.endDateTime).getTime();
    const prevDurationMs = isNaN(prevEnd - prevStart) || prevEnd <= prevStart ? 60 * 60 * 1000 : prevEnd - prevStart;

    const newStartDate = new Date(`${dateStr}T${newStartTime}:00`);
    const newEndDate = new Date(newStartDate.getTime() + prevDurationMs);
    const newStartIso = newStartDate.toISOString();
    const newEndIso = newEndDate.toISOString();
    const nextStarted = isLectureTimePassed(
      { startDateTime: newStartIso, endDateTime: newEndIso },
      new Date(),
      "start"
    );
    const nextEnded = isLectureTimePassed(
      { startDateTime: newStartIso, endDateTime: newEndIso },
      new Date(),
      "end"
    );

    const updated = {
      ...formData,
      startDateTime: newStartIso,
      endDateTime: newEndIso,
      isCompleted: formData.isLecture ? nextEnded : formData.isCompleted,
    };
    setFormData(updated);
    if (updated.isLecture && !nextStarted && extractDestinationQuery(updated)) {
      fetchTmapTravelTime(updated, false);
    }
  };

  const handleEndTimeChange = (newEndTime: string) => {
    if (!formData || !newEndTime) return;
    const startDateStr =
      getDatePart(formData.startDateTime) ||
      new Date().toISOString().substring(0, 10);
    const startTime = getTimePart(formData.startDateTime);
    const dateStr =
      getEndDatePart(formData.startDateTime, formData.endDateTime) ||
      startDateStr;
    const newEndIso = buildTimedEndIso(startDateStr, startTime, dateStr, newEndTime);
    const nextEnded = isLectureTimePassed(
      { startDateTime: formData.startDateTime, endDateTime: newEndIso },
      new Date(),
      "end"
    );

    setFormData((prev) =>
      prev
        ? {
            ...prev,
            endDateTime: newEndIso,
            isCompleted: prev.isLecture ? nextEnded : prev.isCompleted,
          }
        : null
    );
  };

  // 색상 팔레트 선택 시 (강의 ON/OFF와 완전히 독립적으로 색상만 변경)
  const handleSelectColor = (colorId: string) => {
    setFormData((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        googleColorId: colorId,
      };
    });
  };

  const {
    originAddress: effectiveOriginAddress,
    originOrganization,
    originOrgAddress,
    prevLecture,
  } = getEffectiveOriginForLecture(
    formData,
    allLectures,
    originAddress
  );

  const trafficCalc = calculateDepartureSchedule(
    formData.startDateTime,
    effectiveOriginAddress,
    formData.orgAddress,
    formData.travelMinutes || 45,
    bufferRules
  );

  const handleAutoReParse = () => {
    if (!formData || !formData.isLecture || formData.isTravelItem) return;
    const combinedDesc = [formData.rawDescription, formData.notes].filter(Boolean).join("\n");
    const parsed = parseLectureText({
      title: formData.summary,
      description: combinedDesc,
      location: formData.rawLocation || formData.orgAddress || "",
    });

    setFormData((prev) => {
      if (!prev) return null;
      const baseNotes = cleanHtmlToPlainText(parsed.notes || prev.notes || "");
      const mergedParsedNotes = [
        parsed.parking && !baseNotes.includes(parsed.parking) ? `주차: ${parsed.parking}` : "",
        parsed.supplies && !baseNotes.includes(parsed.supplies) ? `준비물: ${parsed.supplies}` : "",
        baseNotes,
      ]
        .filter(Boolean)
        .join(" / ");

      const nextOrg = parsed.organization || (isValidOrganizationName(prev.organization) ? prev.organization : "");
      const parsedOrgAddr = (parsed.orgAddress && isLikelyAddress(parsed.orgAddress)) ? parsed.orgAddress : "";
      const prevOrgAddr = (prev.orgAddress && isLikelyAddress(prev.orgAddress)) ? prev.orgAddress : "";
      const nextOrgAddr = parsedOrgAddr || (sanitizeAddressField(prevOrgAddr) ? prevOrgAddr : "");
      const nextContactPerson =
        (isValidContactPerson(parsed.contactPerson)
          ? (parsed.contactPerson || "")
          : (isValidContactPerson(prev.contactPerson) ? prev.contactPerson : "")) || "";
      const rawNextPhone1 = (parsed.contactPhone1 || prev.contactPhone1 || "").trim();
      const rawNextPhone2 = (parsed.contactPhone2 || prev.contactPhone2 || "").trim();
      // 연락처1에는 010 번호, 연락처2에는 지역번호가 우선 배정되도록 자동 정렬
      const { contactPhone1: nextContactPhone1, contactPhone2: nextContactPhone2 } = sortContactPhones(rawNextPhone1, rawNextPhone2);
      const nextVisitLoc = parsed.visitLocation || prev.visitLocation;
      const nextLectureLoc =
        cleanLectureRoomField(parsed.lectureLocation) ||
        cleanLectureRoomField(prev.lectureLocation) ||
        prev.lectureLocation ||
        "";
      const nextTargetAgeOrGrade = parsed.targetAgeOrGrade || prev.targetAgeOrGrade || "";
      const nextTargetHeadcount = parsed.targetHeadcount || prev.targetHeadcount || "";
      const nextFee = parsed.fee || prev.fee;

      // 💡 수동 조정 최상위 권한 보장:
      // 사용자가 수동으로 강의ON/OFF를 직접 지정한 경우(manualLectureOverride !== undefined)에만 보존하고,
      // 그 외에는 최신 판정 기준(제외 키워드, 색상 기준 등)으로 재평가합니다.
      const isExcluded = checkIfExcludedNonLectureEvent(prev.summary, prev.rawDescription || mergedParsedNotes);
      const eligibleColor = isEligibleLectureColor(prev.googleColorId);
      const userPreservedIsLecture = prev.manualLectureOverride !== undefined
        ? prev.isLecture
        : undefined;

      const evaluatedIsLecture =
        prev.isTravelItem || isExcluded || !eligibleColor
          ? false
          : checkIfLectureEvent(prev.summary, prev.rawDescription || mergedParsedNotes, nextFee, nextOrg, {
              orgAddress: nextOrgAddr,
              contactPerson: nextContactPerson,
              contactPhone1: nextContactPhone1,
              lectureLocation: nextLectureLoc,
              visitLocation: nextVisitLoc,
              parking: parsed.parking || "",
              googleColorId: prev.googleColorId,
            });

      const nextIsLecture = userPreservedIsLecture !== undefined ? userPreservedIsLecture : evaluatedIsLecture;

      return {
        ...prev,
        isLecture: nextIsLecture,
        manualLectureOverride: prev.manualLectureOverride,
        hasTravelEvent: nextIsLecture,
        organization: nextIsLecture ? nextOrg : "",
        orgAddress: nextOrgAddr,
        contactPerson: nextContactPerson,
        contactPhone1: nextContactPhone1,
        contactPhone2: nextContactPhone2 || parsed.contactPhone2 || prev.contactPhone2,
        visitLocation: nextVisitLoc,
        lectureLocation: nextLectureLoc,
        targetAgeOrGrade: nextTargetAgeOrGrade,
        targetHeadcount: nextTargetHeadcount,
        fee: nextIsLecture ? nextFee : 0,
        parking: "",
        supplies: "",
        notes: cleanHtmlToPlainText(mergedParsedNotes),
      };
    });
  };

  // 제목(Summary)과 메모(Description)에서 8가지 핵심 항목을 즉시 재추출 (정규식 + Gemini API 보강)
  const handleExtractCoreInfo = async () => {
    if (!formData || !formData.isLecture || formData.isTravelItem) return;
    handleAutoReParse();
    setIsExtractingCoreInfo(true);
    try {
      const savedGeminiKey =
        typeof window !== "undefined"
          ? localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY) || ""
          : "";
      const res = await fetch("/api/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: formData.summary || "",
          text: formData.rawDescription ?? formData.notes ?? "",
          location: formData.rawLocation ?? formData.orgAddress ?? "",
          apiKey: savedGeminiKey,
        }),
      });
      const json = await res.json();
      if (json.success && json.data) {
        const d = json.data;
        setFormData((prev) => {
          if (!prev) return null;
          const { contactPhone1: p1, contactPhone2: p2 } = sortContactPhones(
            d.contactPhone1 || prev.contactPhone1,
            d.contactPhone2 || prev.contactPhone2
          );
          return {
            ...prev,
            organization: d.organization || prev.organization || "",
            orgAddress: d.orgAddress || prev.orgAddress || "",
            lectureLocation: d.lectureLocation || prev.lectureLocation || "",
            contactPerson: d.contactPerson || prev.contactPerson || "",
            contactPhone1: p1,
            contactPhone2: p2,
            targetAgeOrGrade: d.targetAgeOrGrade || prev.targetAgeOrGrade || "",
            targetHeadcount: d.targetHeadcount || prev.targetHeadcount || "",
            fee: d.fee || prev.fee || 0,
          };
        });
      }
    } catch (err) {
      console.warn("핵심정보 추출 API 호출 오류:", err);
    } finally {
      setIsExtractingCoreInfo(false);
    }
  };

  // '강의ON' 설정 시에만 자동 파싱·1~7번 텍스트 형식·T맵 출발시간 계산을 적용하고, 해제(강의OFF) 시에는 강의 항목을 제거하고 일반 텍스트만 유지
  const handleToggleLecture = async () => {
    if (!formData) return;
    const nextIsLecture = !formData.isLecture;
    let updatedItem: LectureItem;

    if (nextIsLecture) {
      const parsed = parseLectureText({
        title: formData.summary || "",
        description: formData.rawDescription || formData.notes || "",
        location: formData.rawLocation || formData.orgAddress || "",
      });
      const candOrg = resolveShortLocationName(formData.organization || parsed.organization || "");
      const validOrg = isValidOrganizationName(candOrg) ? candOrg : "";
      const resolvedAddr = formData.orgAddress || parsed.orgAddress || formData.rawLocation || "";
      const resolvedPerson =
        (formData.contactPerson && isValidContactPerson(formData.contactPerson)
          ? formData.contactPerson
          : parsed.contactPerson && isValidContactPerson(parsed.contactPerson)
            ? parsed.contactPerson
            : "") || "";
      const { contactPhone1: p1, contactPhone2: p2 } = sortContactPhones(
        formData.contactPhone1 || parsed.contactPhone1,
        formData.contactPhone2 || parsed.contactPhone2
      );
      const resolvedVisit = formData.visitLocation || parsed.visitLocation || "";
      const resolvedLectureLoc =
        formData.lectureLocation || cleanLectureRoomField(parsed.lectureLocation) || "";
      const resolvedNotes = parsed.notes || formData.notes || formData.rawDescription || "";

      const resolvedFee = formData.fee || parsed.fee || 0;
      const nextRawDescription = formatStructuredLectureText({
        organization: validOrg,
        orgAddress: resolvedAddr,
        contactPerson: resolvedPerson,
        contactPhone1: p1,
        contactPhone2: p2,
        visitLocation: resolvedVisit,
        lectureLocation: resolvedLectureLoc,
        notes: resolvedNotes,
        fee: resolvedFee,
        isPaid: Boolean(formData.isPaid),
        paidDate: formData.isPaid ? (formData.paidDate || "") : "",
      });

      updatedItem = {
        ...formData,
        isLecture: true,
        manualLectureOverride: true,
        hasTravelEvent: true,
        organization: validOrg,
        orgAddress: resolvedAddr,
        contactPerson: resolvedPerson,
        contactPhone1: p1,
        contactPhone2: p2,
        visitLocation: resolvedVisit,
        lectureLocation: resolvedLectureLoc,
        lectureTopic: formData.lectureTopic || parsed.lectureTopic || "",
        targetAgeOrGrade: formData.targetAgeOrGrade || parsed.targetAgeOrGrade || "",
        targetHeadcount: formData.targetHeadcount || parsed.targetHeadcount || "",
        fee: resolvedFee,
        notes: resolvedNotes,
        rawDescription: nextRawDescription,
        departureTime: trafficCalc.departureTime,
        arrivalTargetTime: trafficCalc.arrivalTargetTime,
      };
    } else {
      const existingStructured = parseStructuredLectureSections(formData.rawDescription || "");
      const plainText = existingStructured?.isStructured
        ? (existingStructured.notes || "")
        : (formData.rawDescription || formData.notes || "");

      updatedItem = {
        ...formData,
        isLecture: false,
        manualLectureOverride: true,
        hasTravelEvent: false,
        organization: "",
        orgAddress: "",
        contactPerson: "",
        contactPhone1: "",
        contactPhone2: "",
        visitLocation: "",
        lectureLocation: "",
        lectureTopic: "",
        targetAgeOrGrade: "",
        targetHeadcount: "",
        fee: 0,
        notes: plainText,
        rawDescription: plainText,
      };
      setTmapRouteSummary("");
      setTmapError("");
      setTmapNeedsKey(false);
    }

    setFormData(updatedItem);

    if (
      nextIsLecture &&
      !isLectureTimePassed(updatedItem, new Date(), "start") &&
      extractDestinationQuery(updatedItem)
    ) {
      fetchTmapTravelTime(updatedItem, false);
    }

    // 이미 등록된 일정인 경우 토글 즉시 출발시간 일정표 생성/삭제를 반영
    if (!(updatedItem.id || "").startsWith("new_")) {
      try {
        await onSave(updatedItem, true);
      } catch (e) {
        console.warn("강의ON/OFF 토글 동기화 오류:", e);
      }
    }
  };

  const handleVisitDetailsChange = (field: "orgAddress" | "notes", value: string) => {
    setFormData((prev) => {
      if (!prev) return null;
      const structured = parseStructuredLectureSections(prev.rawDescription || "");
      const next = {
        ...prev,
        orgAddress: prev.orgAddress || structured?.orgAddress || prev.rawLocation || "",
        notes: prev.notes ?? structured?.notes ?? "",
        [field]: value,
      };
      if (field === "orgAddress") next.rawLocation = value;
      // Keep hidden lecturer fields intact when editing the two visit fields.
      next.rawDescription = next.isLecture && !next.isTravelItem
        ? formatStructuredLectureText(next)
        : next.notes;
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData) return;
    setIsSaving(true);
    try {
      let finalItem: LectureItem;

      if (isSocialWorker && (!formData.isLecture || formData.isTravelItem)) {
        finalItem = { ...formData, rawLocation: formData.orgAddress || formData.rawLocation || "", rawDescription: formData.notes || "" };
      } else if (formData.isLecture && !formData.isTravelItem) {
        const structured = parseStructuredLectureSections(formData.rawDescription || "");
        const parsed = parseLectureText({
          title: formData.summary || "",
          description: formData.rawDescription || "",
          location: formData.orgAddress || formData.rawLocation || "",
        });

        const resolvedOrg = structured?.isStructured
          ? structured.organization
          : resolveShortLocationName(formData.organization || parsed?.organization || "");
        const resolvedAddr = structured?.isStructured
          ? structured.orgAddress
          : (formData.orgAddress || parsed?.orgAddress || formData.rawLocation || "");
        const resolvedPerson = structured?.isStructured
          ? structured.contactPerson
          : ((formData.contactPerson && isValidContactPerson(formData.contactPerson)
              ? formData.contactPerson
              : parsed?.contactPerson && isValidContactPerson(parsed.contactPerson)
                ? parsed.contactPerson
                : "") || "");
        const { contactPhone1: cleanPhone1, contactPhone2: cleanPhone2 } = sortContactPhones(
          structured?.isStructured ? structured.contactPhone1 : (formData.contactPhone1 || parsed?.contactPhone1),
          structured?.isStructured ? structured.contactPhone2 : (formData.contactPhone2 || parsed?.contactPhone2)
        );
        const resolvedVisitLoc = structured?.isStructured
          ? structured.visitLocation
          : (formData.visitLocation || parsed?.visitLocation || "");
        const resolvedLectureLoc = structured?.isStructured
          ? structured.lectureLocation
          : (formData.lectureLocation || cleanLectureRoomField(parsed?.lectureLocation) || "");
        const resolvedNotes = structured?.isStructured
          ? structured.notes
          : (parsed?.notes || formData.notes || "");

        // 강의 종료 전에는 세부 내용의 '7. 강사료'(structured.fee)가 formData.fee와 실시간 동기화되며,
        // 저장 시에도 formData.fee(또는 7. 강사료)가 수납관리 통계에 정확히 반영되도록 보장
        const parsedFee = structured?.isStructured
          ? (structured.fee || 0)
          : (parsed?.fee || 0);
        const resolvedFee = formData.fee > 0
          ? Math.min(Math.max(formData.fee, 30_000), 2_000_000)
          : sanitizeLectureFee(parsedFee);

        const finalStructuredText = formatStructuredLectureText({
          organization: resolvedOrg,
          orgAddress: resolvedAddr,
          contactPerson: resolvedPerson,
          contactPhone1: cleanPhone1,
          contactPhone2: cleanPhone2,
          visitLocation: resolvedVisitLoc,
          lectureLocation: resolvedLectureLoc,
          notes: resolvedNotes,
          fee: resolvedFee,
          isPaid: Boolean(formData.isPaid),
          paidDate: formData.isPaid ? (formData.paidDate || "") : "",
        });

        finalItem = {
          ...formData,
          isPaid: Boolean(formData.isPaid),
          paidDate: formData.isPaid ? (formData.paidDate || "") : "",
          rawLocation: resolvedAddr || formData.rawLocation || "",
          rawDescription: finalStructuredText,
          notes: resolvedNotes,
          lectureTopic: formData.lectureTopic || parsed?.lectureTopic || "",
          organization: resolvedOrg,
          orgAddress: resolvedAddr,
          contactPerson: resolvedPerson,
          contactPhone1: cleanPhone1,
          contactPhone2: cleanPhone2,
          visitLocation: resolvedVisitLoc,
          lectureLocation: resolvedLectureLoc,
          targetAgeOrGrade: formData.targetAgeOrGrade || parsed?.targetAgeOrGrade || "",
          targetHeadcount: formData.targetHeadcount || parsed?.targetHeadcount || "",
          fee: resolvedFee,
          departureTime: trafficCalc.departureTime,
          arrivalTargetTime: trafficCalc.arrivalTargetTime,
        };
      } else {
        // 강의ON이 아닌 일반/이동 일정: 자동 파싱 및 1~7번 강의 템플릿을 적용하지 않음
        const existingStructured = parseStructuredLectureSections(formData.rawDescription || "");
        const plainDesc = existingStructured?.isStructured
          ? (existingStructured.notes || "")
          : (formData.rawDescription ?? formData.notes ?? "");

        finalItem = {
          ...formData,
          rawDescription: plainDesc,
          notes: plainDesc,
          lectureTopic: "",
          organization: "",
          orgAddress: formData.isTravelItem ? (formData.orgAddress || "") : "",
          contactPerson: "",
          contactPhone1: "",
          contactPhone2: "",
          visitLocation: "",
          lectureLocation: "",
          targetAgeOrGrade: "",
          targetHeadcount: "",
          fee: 0,
          hasTravelEvent: false,
        };
      }

      // 💡 [초고속 저장] 모달을 0ms 만에 즉시 닫아 체감 대기 시간을 0초로 단축 (Instant UI)
      onClose();
      // 강의ON이면 출발시간 일정표를 기록/갱신하고, 해제(강의OFF)이면 출발시간 일정표를 삭제합니다.
      await onSave(finalItem, true);
    } catch (err) {
      alert(roleText(String("저장 중 오류가 발생했습니다.")));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!formData || !onDelete) return;
    const confirmMsg = `'${formData.summary}' 일정을 정말로 삭제하시겠습니까?\n구글 캘린더에서도 완전히 삭제됩니다.`;
    if (!window.confirm(roleText(String(confirmMsg)))) {
      return;
    }
    setIsDeleting(true);
    try {
      onClose();
      await onDelete(formData);
    } catch (e: any) {
      alert(roleText(String("일정 삭제 중 오류가 발생했습니다: " + (e?.message || e))));
    } finally {
      setIsDeleting(false);
    }
  };

  const colors = resolveEventColors(formData);

  const departureTimeString = format24HourTime(trafficCalc.departureTime);
  const isEarlyDeparture = isEarlyDepartureTime(trafficCalc.departureTime);
  const wakeUpInfo = isEarlyDeparture
    ? getWakeUpTime(trafficCalc.departureTime, EARLY_DEPARTURE_REMINDER_MINUTES)
    : null;
  const arrivalTargetTimeString = format24HourTime(trafficCalc.arrivalTargetTime);
  // 강의 시작 시간이 경과했는지 판별 (강의 시작 전까지만 출발/길안내 박스를 표시하고, 강의 진행 중 및 종료 후에는 숨김)
  const isLectureStarted = Boolean(
    formData.isLecture && isLectureTimePassed(formData, new Date(), "start")
  );
  // 강의 종료 시간이 경과했는지 판별 (강의 종료 후에만 완료/수납 관리 전체 박스 표시)
  const isLectureEnded = Boolean(
    formData.isLecture && isLectureTimePassed(formData, new Date(), "end")
  );

  return (
    <div
      {...backdropProps}
      className="fixed inset-0 z-[60] flex items-center sm:items-start justify-center p-2 sm:p-3 sm:pt-8 bg-black/25 overflow-hidden overscroll-contain cursor-pointer"
    >
      <div
        ref={modalContainerRef}
        {...contentProps}
        style={
          !isMobileDevice && customModalHeight
            ? { height: `${customModalHeight}px`, maxHeight: "calc(100vh - 48px)" }
            : undefined
        }
        className={`relative w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden sm:mb-6 flex flex-col cursor-default ${
          !isMobileDevice && customModalHeight ? "" : "max-h-[90dvh] sm:max-h-[92vh]"
        } ${isResizing ? "select-none transition-none" : ""}`}
      >
        {/* 폼 본문 - 상단 중복 헤더를 제거하고 본문부터 바로 배치 */}
        <form
          ref={formRef}
          onSubmit={handleSubmit}
          className="flex flex-col flex-1 min-h-0 text-sm overflow-hidden"
        >
          {/* 스크롤 가능한 본문 영역: 하단 버튼 영역과 완전히 분리되어 스크롤 시 버튼 뒤로 내용이 가려지지 않음 */}
          <div
            ref={scrollBodyRef}
            className="flex-1 min-h-0 px-4 sm:px-5 py-3.5 pb-6 overflow-y-auto overscroll-contain touch-pan-y space-y-2.5"
            style={{ WebkitOverflowScrolling: "touch" }}
          >
          {/* 📝 일정 제목 및 날짜/시간 직접 수정 섹션 */}
          <div className="px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white space-y-2 shadow-xs">
            {/* 1. 제목 수정 (엔터키 줄바꿈 지원: 4줄까지 칸이 늘어나고 5줄부터 스크롤 생성) + 우측 일반/강의일정 스위치 및 닫기(X) 버튼 */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="flex items-center space-x-1 font-bold text-slate-800 text-xs">
                  <FileText className="w-3.5 h-3.5 text-blue-600" />
                  <span>일정 제목</span>
                </label>

                <div className="flex items-center gap-1.5">
                  {formData.isTravelItem ? (
                    <button
                      type="button"
                      onClick={() => {
                        setAutoDeleteTravel(getSavedAutoDeletePassedTravel());
                        setEarlyDepartureAlarm(getSavedEarlyDepartureAlarm());
                        pushModalHistoryStep();
                        setIsTravelDeleteModalOpen(true);
                      }}
                      title="도착 기준 및 출발일정표 자동 삭제 설정"
                      className="px-2.5 py-1 rounded-lg border border-slate-300 bg-slate-100 hover:bg-blue-50 hover:border-blue-300 text-slate-700 hover:text-blue-700 cursor-pointer select-none transition-all flex items-center space-x-1.5 text-xs font-bold shadow-2xs active:scale-95"
                    >
                      <Settings className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <span>출발·이동 일정 설정</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleToggleLecture}
                      title={
                        roleText(formData.isLecture
                          ? "강사료 관리 대상에 포함되며, 30분 전 도착 기준 출발시간 일정표가 자동 기록됩니다."
                          : roleText("강의ON이 해제되어 연결된 출발시간 일정표가 삭제됩니다."))
                      }
                      className={`px-2.5 py-1 rounded-lg border cursor-pointer select-none transition-all flex items-center space-x-2 text-xs font-bold ${
                        formData.isLecture
                          ? "bg-blue-600 text-white border-blue-600 shadow-xs hover:bg-blue-700"
                          : "bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200"
                      }`}
                    >
                      <GraduationCap className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {formData.isLecture ? roleText("📘 강의 일정") : "🗓️ 일반 개인 일정"}
                      </span>
                      <span
                        className={`text-[11px] font-extrabold px-2 py-0.5 rounded-full ${
                          formData.isLecture
                            ? "bg-white/20 text-white"
                            : "bg-white text-slate-600 border border-slate-200"
                        }`}
                      >
                        {formData.isLecture ? roleText("강의ON") : roleText("강의OFF")}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onClose}
                    title="닫기"
                    className="p-1 rounded-full hover:bg-slate-200 text-slate-500 transition-colors shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <textarea
                ref={titleInputRef}
                autoFocus={Boolean((formData.id || "").startsWith("new_") || !formData.summary)}
                rows={Math.min(4, Math.max(1, (formData.summary || "").split("\n").length))}
                value={formData.summary}
                onChange={(e) => handleChange("summary", e.target.value)}
                placeholder="일정 제목을 입력하세요 (엔터키로 줄바꿈 가능)"
                className="w-full text-sm font-extrabold text-slate-900 bg-slate-50 hover:bg-white focus:bg-white border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 rounded-lg px-3 py-1.5 transition-all resize-none leading-snug"
              />
            </div>

            {/* 2. 시작 일정 및 종료 일정 (항목 이름과 날짜box, 시간box를 같은 줄에 가로 배치) */}
            {(() => {
              const startDateVal = getDatePart(formData.startDateTime);
              const endDateVal = getEndDatePart(formData.startDateTime, formData.endDateTime);
              const isSameDate = Boolean(startDateVal && endDateVal && startDateVal === endDateVal);

              return (
                <div className="space-y-1.5 pt-0.5">
                  {/* 1줄: 시작 일정 라벨 + 시작 날짜 box + 시작 시간 box */}
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <label className="flex items-center space-x-1 font-bold text-slate-700 text-xs shrink-0 whitespace-nowrap w-[68px] sm:w-[74px]">
                      <CalendarCheck className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <span>시작 일정</span>
                    </label>
                    <input
                      type="date"
                      value={startDateVal}
                      onChange={(e) => handleStartDateChange(e.target.value)}
                      className="flex-1 min-w-0 px-2 py-1 sm:px-2.5 sm:py-1.5 border border-slate-300 rounded-lg text-xs font-bold bg-slate-50 focus:bg-white focus:border-blue-500 focus:ring-1 focus:ring-blue-500 text-slate-900"
                    />
                    <input
                      type="time"
                      value={getTimePart(formData.startDateTime)}
                      onChange={(e) => handleStartTimeChange(e.target.value)}
                      className="flex-1 min-w-0 px-2 py-1 sm:px-2.5 sm:py-1.5 border border-slate-300 rounded-lg text-xs font-bold bg-slate-50 focus:bg-white focus:border-blue-500 focus:ring-1 focus:ring-blue-500 text-blue-700"
                    />
                  </div>

                  {/* 2줄: 종료 일정 라벨 + 종료 날짜 box + 종료 시간 box */}
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <label className="flex items-center space-x-1 font-bold text-slate-700 text-xs shrink-0 whitespace-nowrap w-[68px] sm:w-[74px]">
                      <CalendarCheck className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span>종료 일정</span>
                    </label>
                    <input
                      type="date"
                      value={endDateVal}
                      min={startDateVal}
                      onChange={(e) => handleEndDateChange(e.target.value)}
                      className={`flex-1 min-w-0 px-2 py-1 sm:px-2.5 sm:py-1.5 border border-slate-300 rounded-lg text-xs bg-slate-50 focus:bg-white focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors ${
                        isSameDate
                          ? "font-light text-slate-400 [&::-webkit-datetime-edit]:font-light [&::-webkit-datetime-edit]:text-slate-400"
                          : "font-bold text-slate-900 [&::-webkit-datetime-edit]:font-bold [&::-webkit-datetime-edit]:text-slate-900"
                      }`}
                    />
                    <input
                      type="time"
                      value={getTimePart(formData.endDateTime)}
                      onChange={(e) => handleEndTimeChange(e.target.value)}
                      className="flex-1 min-w-0 px-2 py-1 sm:px-2.5 sm:py-1.5 border border-slate-300 rounded-lg text-xs font-bold bg-slate-50 focus:bg-white focus:border-blue-500 focus:ring-1 focus:ring-blue-500 text-slate-700"
                    />
                  </div>
                </div>
              );
            })()}
          </div>

          {/* 🎨 1. 일정 색상 선택 팔레트 (구글 캘린더 12가지 공식 색상 팔레트 - 컴팩트 사각형 & 텍스트 입력 지원) */}
          <div className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
            <div className="flex items-center">
              <label className="flex items-center space-x-1.5 font-bold text-slate-800 text-xs">
                <Palette className="w-3.5 h-3.5 text-blue-600" />
                <span>일정 색상 선택</span>
              </label>
            </div>

            {/* 구글 캘린더와 동일한 2행 6열(상단 6개, 하단 6개) 컴팩트 사각형 배열 및 내부 텍스트 입력 */}
            <div className="grid grid-cols-6 gap-1.5 sm:gap-2">
              {COLOR_PALETTE.map((color) => {
                const isSelected = (formData.googleColorId || "") === color.id;
                const labelKey = color.id || "default";
                const labelValue = colorLabels[labelKey] ?? "";
                const isDarkText = color.text === "#1f2937";

                return (
                  <div
                    key={labelKey}
                    onClick={() => handleSelectColor(color.id)}
                    style={{ backgroundColor: color.bg, color: color.text }}
                    className={`relative h-6 sm:h-7 rounded-md px-1 flex items-center justify-center cursor-pointer transition-all select-none ${
                      isSelected
                        ? "ring-2 ring-offset-1 ring-blue-600 scale-[1.02] shadow-sm z-10"
                        : "hover:scale-[1.01] opacity-95 hover:opacity-100 shadow-2xs"
                    }`}
                    title={`${color.name} (클릭하여 색상 선택 / 텍스트 입력 가능)`}
                  >
                    {/* 선택 표시 배지 (우측 상단) */}
                    {isSelected && (
                      <div className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-white text-blue-600 ring-2 ring-blue-600 flex items-center justify-center shadow-xs pointer-events-none">
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      </div>
                    )}

                    <input
                      type="text"
                      value={labelValue}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelectColor(color.id);
                      }}
                      onChange={(e) =>
                        handleColorLabelChange(color.id, e.target.value)
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          e.currentTarget.blur();
                        }
                      }}
                      style={{ color: color.text }}
                      className={`w-full bg-transparent text-center font-extrabold text-[11px] sm:text-xs leading-none tracking-tight focus:outline-none truncate px-0.5 rounded ${
                        isDarkText
                          ? "focus:bg-black/10"
                          : "focus:bg-black/15"
                      }`}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* 🚗 2. 강의 도착 기준 출발시간 (강의 시작 시간 전까지만 표시, 강의 진행 중 및 종료 후에는 자동으로 숨김) */}
          {formData.isLecture && !isLectureStarted && (() => {
            const originShort = prevLecture
              ? (originOrganization || originOrgAddress || effectiveOriginAddress || "이전강의")
                  .replace(/\s*\([^)]*\)/g, "")
                  .trim()
              : "우리집";
            const destBase = (
              formData.organization ||
              extractDestinationQuery(formData) ||
              "목적지"
            )
              .replace(/\s*\([^)]*\)/g, "")
              .trim();
            const destRegionLabel = resolveDestinationRegionLabel(formData, tmapDestRegion);
            const destShort =
              destRegionLabel && destBase && destBase !== "목적지"
                ? `${destBase}(${destRegionLabel})`
                : destBase;

            return (
              <div className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl bg-blue-50/80 border border-blue-200/90 shadow-2xs">
                {/* 🚗 이동 정보 2줄 가운데 정렬 레이아웃 (모바일 & PC 공통 통합) */}
                <div className="flex flex-col space-y-1 sm:space-y-1.5 min-w-0">
                  {/* 1행: 🚗 출발지 → 목적지 (가운데 정렬) */}
                  <div className="flex items-center justify-center gap-1.5 min-w-0 text-center">
                    <div className="p-1 bg-slate-800 text-white rounded-md flex items-center justify-center shrink-0">
                      <Car className="w-3 h-3 text-blue-300" />
                    </div>
                    <span
                      className="text-xs sm:text-[13px] font-bold text-slate-800 truncate min-w-0"
                      title={
                        tmapError
                          ? `⚠️ ${tmapError}`
                          : `${originShort} → ${destShort}`
                      }
                    >
                      {originShort} → {destShort}
                    </span>
                  </div>

                  {/* 2행: 출발 시각 및 작업 버튼 모음 (가운데 정렬) */}
                  <div className="flex items-center justify-center gap-1.5 flex-nowrap min-w-0 pt-0.5">
                    <span className="text-xs sm:text-[13px] font-black text-rose-600 whitespace-nowrap shrink-0">
                      {departureTimeString} 출발
                    </span>
                    <span className="text-[11px] sm:text-xs text-slate-600 font-bold whitespace-nowrap shrink-0">
                      ({formData.travelMinutes || 45}분 소요)
                    </span>

                    {earlyDepartureAlarm && wakeUpInfo && (
                      <span
                        className="inline-flex items-center gap-0.5 sm:gap-1 px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300 text-[10px] sm:text-[11px] font-black whitespace-nowrap shrink-0 shadow-2xs"
                        title="오전 11시 이전 출발: 출발 60분 전에 스마트폰 구글 캘린더에서 기상 알람이 울립니다."
                      >
                        <Bell className="w-2.5 sm:w-3 h-2.5 sm:h-3 text-amber-600 shrink-0" />
                        <span>{wakeUpInfo.wakeUpTimeStr} 기상알람</span>
                      </span>
                    )}

                    {/* T맵 재계산 아이콘 버튼 */}
                    <button
                      type="button"
                      onClick={() => fetchTmapTravelTime(formData, true)}
                      disabled={isCalculatingTmap}
                      className={`p-1 rounded-md border text-[11px] font-bold transition-colors disabled:opacity-50 shrink-0 flex items-center justify-center ${
                        tmapSuccessNotice
                          ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                          : tmapError
                            ? "bg-amber-50 text-amber-700 border-amber-300"
                            : "bg-white hover:bg-blue-100 text-blue-700 border-blue-300"
                      }`}
                      title={
                        tmapError
                          ? `⚠️ ${tmapError} (클릭하여 다시 계산)`
                          : tmapSuccessNotice
                            ? tmapSuccessNotice
                            : "T맵 예측 소요시간 다시 계산"
                      }
                    >
                      <RefreshCw className={`w-3 h-3 ${isCalculatingTmap ? "animate-spin" : ""}`} />
                    </button>

                    {tmapNeedsKey && onOpenSettings ? (
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="px-2 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-md font-bold text-[11px] flex items-center gap-1 shrink-0 whitespace-nowrap transition-colors"
                      >
                        <Key className="w-3 h-3 shrink-0" />
                        <span>키등록</span>
                      </button>
                    ) : (
                      /* 티맵 길안내: 모바일 기기에서만 노출 (PC에서는 삭제) */
                      isMobileDevice && extractDestinationQuery(formData) && (
                        <a
                          href={`tmap://search?name=${encodeURIComponent(extractDestinationQuery(formData))}`}
                          className="px-1.5 sm:px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold rounded-md flex items-center gap-1 shadow-2xs active:scale-95 transition-all shrink-0 whitespace-nowrap"
                        >
                          <Navigation className="w-3 h-3 shrink-0" />
                          <span className="hidden sm:inline">티맵 길안내</span>
                          <span className="sm:hidden">티맵</span>
                        </a>
                      )
                    )}

                    {/* 시간 설정(도착 여유시간) 모달 열기 버튼 */}
                    <button
                      type="button"
                      onClick={() => {
                        pushModalHistoryStep();
                        setIsBufferModalOpen(true);
                      }}
                      className="p-1 bg-white hover:bg-blue-100 text-slate-600 hover:text-blue-700 border border-slate-300 hover:border-blue-300 rounded-md shadow-2xs transition-all active:scale-95 shrink-0"
                      title={roleText("이동시간별 강의 도착 여유시간 설정 변경")}
                    >
                      <Settings className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* 상태 스위치 배너 (강의 종료 시간이 지난 후에만 전체 파란 박스 영역 표시: 강의 완료 & 수납 완료 + 입금일 + 강사료 통합) */}
          {formData.isLecture && isLectureEnded && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-1.5 sm:p-2 flex flex-col sm:flex-row items-stretch gap-1.5 sm:gap-2">
              {/* 강의 완료 토글 박스: 수납 영역 공간 확보를 위해 컴팩트한 너비(shrink-0 w-auto px-2.5 sm:px-3)로 최적화 */}
              <div
                onClick={() => handleChange("isCompleted", !formData.isCompleted)}
                className={`shrink-0 flex items-center justify-center px-2.5 sm:px-3 py-2 rounded-lg border cursor-pointer select-none transition-all shadow-sm ${
                  formData.isCompleted
                    ? "bg-blue-600 text-white border-blue-600 hover:bg-blue-700"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                }`}
                title={roleText(formData.isCompleted ? roleText("클릭 시 강의 미완료로 변경") : roleText("클릭 시 강의 완료로 변경"))}
              >
                <div className="flex items-center space-x-1.5">
                  {formData.isCompleted ? (
                    <CheckCircle2 className="w-4 h-4 text-white shrink-0" />
                  ) : (
                    <Circle className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                  <div className="font-bold text-xs whitespace-nowrap">
                    {formData.isCompleted ? roleText("강의 완료됨") : roleText("강의 미완료")}
                  </div>
                </div>
              </div>

              {/* 수납 관리 통합 박스: 어떤 경우에도 2줄로 꺾이지 않도록 flex-nowrap 강제 적용 */}
              {!isSocialWorker && <div
                onClick={() => handleChange("isPaid", !formData.isPaid)}
                className={`flex-1 flex flex-nowrap items-center justify-between gap-1 sm:gap-2 px-2 sm:px-2.5 py-1.5 sm:py-2 rounded-lg border cursor-pointer select-none transition-all min-w-0 ${
                  formData.isPaid
                    ? "bg-emerald-600 text-white border-emerald-600 shadow-sm"
                    : "bg-white text-rose-700 border-rose-200"
                }`}
              >
                <div className="flex items-center space-x-1 sm:space-x-1.5 shrink-0">
                  <CreditCard className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                  <div className="font-bold text-xs whitespace-nowrap">
                    {formData.isPaid ? "수납 완료" : "미수납"}
                  </div>
                </div>

                {/* 입금 날짜 및 강사료 통합 영역 (줄바꿈 없이 한 줄 유지) */}
                <div className="flex flex-nowrap items-center gap-1 sm:gap-1.5 shrink-0">
                  {/* 입금일 기록 입력창: 122px로 최적화하여 짤림 없이 한 줄 표시 */}
                  <div className="flex items-center space-x-1 shrink-0">
                    <label
                      className={`flex items-center space-x-1 font-bold text-xs shrink-0 ${
                        formData.isPaid ? "text-emerald-50" : "text-slate-600"
                      }`}
                    >
                      <CalendarCheck
                        className={`w-3.5 h-3.5 shrink-0 ${
                          formData.isPaid ? "text-emerald-200" : "text-slate-500"
                        }`}
                      />
                      <span>입금일</span>
                    </label>

                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={`h-8 border rounded-md bg-white flex items-center justify-between px-1.5 shrink-0 relative transition-all shadow-sm ${
                        formData.paidDate
                          ? "w-[122px] border-emerald-400 focus-within:ring-2 focus-within:ring-emerald-500"
                          : "w-20 border-slate-300 hover:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500"
                      }`}
                    >
                      {/* 실제 날짜 선택을 위한 숨겨진 네이티브 date input */}
                      <input
                        ref={paidDateInputRef}
                        type="date"
                        value={formData.paidDate || ""}
                        onChange={(e) => handlePaidDateChange(e.target.value)}
                        className="absolute inset-0 w-full h-full opacity-0 pointer-events-none -z-10"
                        tabIndex={-1}
                        aria-hidden="true"
                      />

                      {!formData.paidDate ? (
                        <>
                          {/* '오늘' 클릭 시 오늘 날짜 자동 입력 */}
                          <button
                            type="button"
                            onClick={handleSetPaidToday}
                            title={`클릭하면 오늘 날짜(${getTodayDateString()})가 자동 입력됩니다`}
                            className="text-xs font-bold text-slate-700 hover:text-emerald-600 active:scale-95 transition-all py-1 cursor-pointer select-none"
                          >
                            오늘
                          </button>

                          {/* 달력마크 클릭 시 날짜 선택 달력 열림 */}
                          <button
                            type="button"
                            onClick={handleOpenPaidDatePicker}
                            title="클릭하여 입금 날짜를 직접 선택합니다"
                            className="p-1 text-slate-500 hover:text-emerald-600 hover:bg-slate-100 rounded transition-all cursor-pointer flex items-center justify-center"
                          >
                            <Calendar className="w-3.5 h-3.5 shrink-0" />
                          </button>
                        </>
                      ) : (
                        <>
                          {/* 입력된 날짜 표시 (클릭 시 달력 열기) */}
                          <span
                            onClick={handleOpenPaidDatePicker}
                            title="클릭하여 날짜 변경"
                            className="text-xs font-bold text-slate-800 hover:text-emerald-600 cursor-pointer tracking-tight whitespace-nowrap select-none font-mono"
                          >
                            {formData.paidDate}
                          </span>

                          {/* 달력 열기 및 초기화(X) 버튼 */}
                          <div className="flex items-center space-x-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={handleOpenPaidDatePicker}
                              title="클릭하여 날짜 변경"
                              className="p-0.5 text-slate-400 hover:text-emerald-600 hover:bg-slate-100 rounded transition-all cursor-pointer"
                            >
                              <Calendar className="w-3.5 h-3.5 shrink-0" />
                            </button>
                            <button
                              type="button"
                              onClick={handleClearPaidDate}
                              title="입금일 지우기 (오늘로 다시 변경하려면 지운 뒤 오늘 클릭)"
                              className="p-0.5 text-slate-400 hover:text-rose-500 hover:bg-slate-100 rounded transition-all cursor-pointer"
                            >
                              <X className="w-3 h-3 shrink-0" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* 강사료 입력창: 100만원 이하 금액에 맞춰 w-[78px]로 슬림하게 최적화 */}
                  <div className="flex items-center space-x-1 shrink-0">
                    <label
                      className={`flex items-center space-x-1 font-bold text-xs shrink-0 ${
                        formData.isPaid ? "text-emerald-50" : "text-slate-700"
                      }`}
                    >
                      <DollarSign
                        className={`w-3.5 h-3.5 shrink-0 ${
                          formData.isPaid ? "text-emerald-200" : "text-emerald-600"
                        }`}
                      />
                      <span>강사료</span>
                    </label>
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="w-[78px] h-8 px-1.5 border border-slate-300 rounded-md bg-white flex items-center focus-within:ring-2 focus-within:ring-blue-500 shrink-0 cursor-default"
                    >
                      <input
                        type="text"
                        inputMode="numeric"
                        value={formData.fee ? Number(formData.fee).toLocaleString("ko-KR") : ""}
                        onChange={(e) => {
                          const rawDigits = e.target.value.replace(/[^0-9]/g, "");
                          handleChange("fee", rawDigits ? parseInt(rawDigits, 10) : 0);
                        }}
                        onBlur={() => handleChange(
                          "fee",
                          formData.fee > 0
                            ? Math.min(Math.max(sanitizeLectureFee(formData.fee), 30_000), 2_000_000)
                            : 0
                        )}
                        placeholder="0"
                        className="w-full h-full bg-transparent border-0 p-0 text-xs font-bold text-slate-800 text-right focus:outline-none min-w-0"
                      />
                      <span className="ml-1 text-xs font-semibold text-slate-400 shrink-0 select-none">
                        원
                      </span>
                    </div>
                  </div>
                </div>
              </div>}
            </div>
          )}

          {/* 항목 칸막이를 없애고 1~8번 번호와 줄바꿈 텍스트로 구글 캘린더와 동일하게 기록하는 통합 영역 */}
          <div className="relative space-y-2.5" data-detail-image-dropzone
            onPaste={(e) => {
              const image = Array.from(e.clipboardData.items).find(x => x.type.startsWith("image/"))?.getAsFile();
              if (image) { e.preventDefault(); e.stopPropagation(); detailImageParserRef.current?.processFile(image); }
            }}
            onDragEnter={(e) => {
              if (!Array.from(e.dataTransfer.items).some(x => x.type.startsWith("image/"))) return;
              e.preventDefault(); e.stopPropagation();
              detailDragDepthRef.current += 1;
              setIsDetailImageDragging(true);
            }}
            onDragOver={(e) => {
              if (!Array.from(e.dataTransfer.items).some(x => x.type.startsWith("image/"))) return;
              e.preventDefault(); e.stopPropagation();
              e.dataTransfer.dropEffect = "copy";
              setIsDetailImageDragging(true);
            }}
            onDragLeave={(e) => {
              e.stopPropagation();
              detailDragDepthRef.current = Math.max(0, detailDragDepthRef.current - 1);
              if (detailDragDepthRef.current === 0) setIsDetailImageDragging(false);
            }}
            onDrop={(e) => {
              detailDragDepthRef.current = 0;
              setIsDetailImageDragging(false);
              const image = Array.from(e.dataTransfer.files).find(x => x.type.startsWith("image/"));
              if (image) { e.preventDefault(); e.stopPropagation(); detailImageParserRef.current?.processFile(image); }
            }}>
            {isDetailImageDragging && (
              <div role="status" data-detail-image-drop-overlay className="pointer-events-none absolute inset-0 z-20 !mt-0 flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-indigo-500 bg-white/90 px-4 py-8 text-center backdrop-blur-sm shadow-lg">
                <div className="rounded-2xl bg-indigo-50 p-3 text-indigo-600">
                  <UploadCloud className="h-8 w-8" />
                </div>
                <p className="text-sm font-bold text-indigo-800">여기에 이미지를 놓아주세요</p>
                <p className="text-xs text-slate-500">기관명·주소·담당자 정보를 분석해 현재 일정에 채웁니다</p>
              </div>
            )}
            <ImageParserDropzone ref={detailImageParserRef} hidden disabled detailsOnly onParsed={(items) => {
              if (items.length !== 1) { alert(roleText(String("현재 일정 하나의 정보만 담긴 이미지를 사용해 주세요."))); return; }
              setFormData(prev => {
                if (!prev || prev.id !== formData.id) return prev;
                const merged = { ...prev };
                const structured = parseStructuredLectureSections(prev.rawDescription || "");
                if (structured?.isStructured) Object.assign(merged, structured);
                const fields = ["organization", "orgAddress", "contactPerson", "contactPhone1", "contactPhone2", "visitLocation", "lectureLocation", "lectureTopic", "targetAgeOrGrade", "targetHeadcount", "parking", "supplies"] as const;
                for (const field of fields) {
                  const value = items[0][field];
                  if (typeof value === "string" && value.trim()) merged[field] = value.trim();
                }
                if (items[0].fee && items[0].fee > 0) merged.fee = items[0].fee;
                merged.notes = Array.from(new Set([merged.notes, items[0].notes].filter(Boolean))).join("\n");
                if (!structured?.isStructured && prev.rawDescription?.trim()) merged.notes = [prev.rawDescription, merged.notes].filter(Boolean).join("\n");
                merged.rawDescription = formatStructuredLectureText(merged);
                return merged;
              });
            }} />
            <p className="text-[11px] text-slate-500">이미지 붙여넣기(Ctrl+V) 또는 끌어 놓기로 기관명·주소·담당자 분석 후 저장</p>
            {/* 단일 통합 텍스트창 (스마트폰 앱에서는 전화번호 링크가 활성화되는 보기 모드 제공, PC 앱에서는 항상 편집 textarea 유지) */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="flex items-center space-x-1 font-bold text-slate-700 text-xs">
                  <FileText className="w-3.5 h-3.5 text-blue-600" />
                  <span>세부 내용</span>
                </label>

                {/* 스마트폰 앱 전용: 보기 모드 / 내용 수정 모드 토글 버튼 (PC 앱에서는 표시하지 않음) */}
                {isMobileDevice && !isSocialWorker && (
                  isEditingDescription ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (formData.isLecture) {
                          const structured = parseStructuredLectureSections(formData.rawDescription || "");
                          if (structured && structured.isStructured) {
                            const syncedFee =
                              typeof structured.fee === "number"
                                ? structured.fee
                                : (formData.fee || 0);
                            const normalized = formatStructuredLectureText({
                              ...formData,
                              ...structured,
                              fee: syncedFee,
                              isPaid: Boolean(formData.isPaid),
                              paidDate: formData.isPaid ? (formData.paidDate || "") : "",
                            });
                            setFormData((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    ...structured,
                                    fee: syncedFee,
                                    isPaid: Boolean(prev.isPaid),
                                    paidDate: prev.isPaid ? (prev.paidDate || "") : "",
                                    rawDescription: normalized,
                                  }
                                : null
                            );
                          }
                        }
                        setIsEditingDescription(false);
                      }}
                      className="flex items-center space-x-1 px-2 py-0.5 text-[11px] font-bold text-blue-600 hover:text-blue-700 hover:bg-blue-50 border border-blue-200 rounded-md transition-all active:scale-95 cursor-pointer"
                      title="전화번호가 활성화되는 보기 모드로 전환"
                    >
                      <Eye className="w-3 h-3 text-blue-600" />
                      <span>보기 모드 (전화번호 링크)</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={enterDescriptionEditMode}
                      className="flex items-center space-x-1 px-2 py-0.5 text-[11px] font-bold text-slate-600 hover:text-slate-800 hover:bg-slate-100 border border-slate-200 rounded-md transition-all active:scale-95 cursor-pointer"
                      title="세부 내용 직접 타이핑 및 편집"
                    >
                      <Pencil className="w-3 h-3 text-slate-500" />
                      <span>내용 수정</span>
                    </button>
                  )
                )}
              </div>

              {/* 스마트폰 환경이면서 보기 모드일 때만 전화번호 활성화 뷰 제공, PC에서는 항상 기본 textarea 제공 */}
              {isSocialWorker ? (
                <div className="space-y-4">
                  <label className="block space-y-1.5">
                    <span className="font-semibold text-slate-700">1. 주소</span>
                    <textarea
                      aria-label="주소"
                      rows={2}
                      value={formData.orgAddress || formData.rawLocation || ""}
                      onChange={(e) => handleVisitDetailsChange("orgAddress", e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="font-semibold text-slate-700">2. 특이사항</span>
                    <textarea
                      aria-label="특이사항"
                      rows={5}
                      value={formData.notes ?? ""}
                      onChange={(e) => handleVisitDetailsChange("notes", e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </label>
                </div>
              ) : isMobileDevice && !isEditingDescription ? (
                <div
                  onClick={enterDescriptionEditMode}
                  style={dynamicNotesMaxHeight ? { maxHeight: `${dynamicNotesMaxHeight}px` } : undefined}
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-xs sm:text-[13px] leading-relaxed font-normal text-slate-800 bg-white min-h-[88px] whitespace-pre-wrap select-text shadow-2xs cursor-text"
                >
                  {((formData.rawDescription && formData.rawDescription.trim()) || (formData.notes && formData.notes.trim())) ? (
                    renderTextWithPhoneLinks((formData.rawDescription && formData.rawDescription.trim()) || formData.notes || "", true)
                  ) : (
                    <div
                      className="text-slate-400 italic cursor-pointer select-none py-2 hover:text-blue-600 transition-colors"
                    >
                      {formData.isLecture
                        ? "세부 내용이 없습니다. 클릭하거나 [내용 수정]을 눌러 입력하세요."
                        : "세부 내용을 입력하세요."}
                    </div>
                  )}
                </div>
              ) : (
                <textarea
                  ref={textareaRef}
                  rows={3}
                  value={formData.rawDescription ?? ""}
                  style={dynamicNotesMaxHeight ? { maxHeight: `${dynamicNotesMaxHeight}px` } : undefined}
                  onChange={(e) => {
                    handleChange("rawDescription", e.target.value);
                    adjustTextareaHeight();
                  }}
                  onTouchStart={handleTextareaTouchStart}
                  onTouchMove={handleTextareaTouchMove}
                  onTouchEnd={handleTextareaTouchEnd}
                  onTouchCancel={handleTextareaTouchEnd}
                  onBlur={() => {
                    if (formData.isLecture) {
                      const structured = parseStructuredLectureSections(formData.rawDescription || "");
                      if (structured && structured.isStructured) {
                        const syncedFee =
                          typeof structured.fee === "number"
                            ? structured.fee
                            : (formData.fee || 0);
                        const normalized = formatStructuredLectureText({
                          ...formData,
                          ...structured,
                          fee: syncedFee,
                          isPaid: Boolean(formData.isPaid),
                          paidDate: formData.isPaid ? (formData.paidDate || "") : "",
                        });
                        setFormData((prev) =>
                          prev
                            ? {
                                ...prev,
                                ...structured,
                                fee: syncedFee,
                                isPaid: Boolean(prev.isPaid),
                                paidDate: prev.isPaid ? (prev.paidDate || "") : "",
                                rawDescription: normalized,
                              }
                            : null
                        );
                      }
                      if (!isLectureStarted && extractDestinationQuery(formData)) {
                        fetchTmapTravelTime(formData, false);
                      }
                    }
                  }}
                  placeholder={
                    roleText(formData.isLecture
                      ? roleText("1. 기관명\n\n\n2. 기관주소\n\n\n3. 담당자\n\n\n4. 담당자 연락처\n\n\n5. 방문장소(대기장소)\n\n\n6. 강의장소\n\n\n7. 강사료\n\n\n8. 참고사항\n")
                      : "세부 내용을 입력하세요 (엔터키로 줄바꿈 가능)")
                  }
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-xs sm:text-[13px] resize-none leading-relaxed focus:ring-2 focus:ring-blue-500 focus:outline-none font-normal text-slate-800 bg-white touch-pan-y min-h-[88px] sm:max-h-[360px] transition-[height] duration-75"
                />
              )}
            </div>
          </div>
        </div>

        {/* 하단 고정 액션 버튼 바: 본문 스크롤 영역과 완전히 분리되어 스크롤 시에도 항상 바닥에 깔끔하게 고정 */}
        <div className="shrink-0 z-10 flex items-center justify-between px-4 sm:px-5 py-2.5 sm:py-3 sm:pr-8 bg-white border-t border-slate-200 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.03)]">
          {/* 왼쪽: 일정 삭제 버튼 */}
          {onDelete ? (
            <button
              type="button"
              onClick={handleDelete}
              disabled={isDeleting || isSaving}
              className="flex items-center space-x-1.5 px-3.5 py-2 text-xs font-bold text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100/80 border border-rose-200/80 rounded-lg transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-600" />
              <span>{isDeleting ? "삭제 중..." : "일정 삭제"}</span>
            </button>
          ) : (
            <div />
          )}

          {/* 오른쪽: 취소 및 저장 버튼 */}
          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={isSaving || isDeleting}
              className="flex items-center space-x-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-md shadow-blue-500/25 transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isSaving ? "저장 중..." : "구글 캘린더에 저장"}</span>
            </button>
          </div>
        </div>
      </form>

        {/* PC버전 전용 우측 하단 팝업창 세로 길이(높이) 조절 손잡이 */}
        {!isMobileDevice && (
          <div
            onMouseDown={handleResizeMouseDown}
            onDoubleClick={handleResetModalHeight}
            title="마우스로 드래그하여 팝업창 세로 길이 조절 (더블클릭 시 기본 크기로 복원)"
            className="absolute bottom-1 right-1 w-6 h-6 z-20 cursor-ns-resize flex items-end justify-end p-0.5 select-none text-slate-400 hover:text-blue-600 active:text-blue-700 transition-colors group cursor-se-resize"
          >
            {/* 우측 하단 코너 대각선 3줄 그립 아이콘 */}
            <svg
              className="w-3.5 h-3.5 drop-shadow-xs"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            >
              <line x1="14" y1="6" x2="6" y2="14" />
              <line x1="14" y1="9.5" x2="9.5" y2="14" />
              <line x1="14" y1="13" x2="13" y2="14" />
            </svg>
          </div>
        )}

        {/* 리사이즈 드래그 중 실시간 높이 안내 툴팁 */}
        {isResizing && customModalHeight && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 px-3 py-1 bg-slate-900/85 backdrop-blur-xs text-white text-xs font-semibold rounded-full shadow-lg pointer-events-none animate-in fade-in duration-100">
            팝업창 높이: {customModalHeight}px
          </div>
        )}
      </div>

      {/* 이동시간별 도착 여유시간 설정 모달 */}
      <ArrivalBufferModal
        isOpen={isBufferModalOpen}
        onClose={() => {
          lastBufferClosedAtRef.current = Date.now();
          markModalClosedNow();
          setIsBufferModalOpen(false);
        }}
        onSave={(newRules) => {
          setBufferRules(newRules);
          if (formData) {
            const updatedTraffic = calculateDepartureSchedule(
              formData.startDateTime,
              effectiveOriginAddress,
              formData.orgAddress,
              formData.travelMinutes || 45,
              newRules
            );
            setFormData((prev) =>
              prev
                ? {
                    ...prev,
                    departureTime: updatedTraffic.departureTime,
                    arrivalTargetTime: updatedTraffic.arrivalTargetTime,
                  }
                : null
            );
          }
        }}
      />

      {/* 출발·이동 일정 설정 모달 (도착 기준 설정 + 출발일정표 자동 삭제 통합) */}
      {isTravelDeleteModalOpen && (
        <div
          {...travelDeleteBackdropProps}
          className="fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-4 bg-black/25 overflow-hidden overscroll-contain cursor-pointer animate-in fade-in duration-200"
        >
          <div
            {...travelDeleteContentProps}
            className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden cursor-default"
          >
            {/* 헤더 */}
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Settings className="w-5 h-5 text-blue-600" />
                <h2 className="text-base font-bold text-slate-900">
                  출발·이동 일정 설정
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  lastBufferClosedAtRef.current = Date.now();
                  markModalClosedNow();
                  setIsTravelDeleteModalOpen(false);
                }}
                className="p-1.5 rounded-full hover:bg-slate-200 text-slate-500 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* 본문: 1) 도착 기준 설정 + 2) 지난 강의 출발일정 자동 삭제 설정 */}
            <div className="p-5 space-y-4">
              {/* 1. 도착 기준 설정 */}
              <div className="p-3.5 bg-blue-50/70 rounded-xl border border-blue-100 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2 text-xs font-bold text-blue-800">
                    <Clock className="w-4 h-4 text-blue-600" />
                    <span>도착 기준 설정</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      pushModalHistoryStep();
                      setIsBufferModalOpen(true);
                    }}
                    className="flex items-center space-x-1 px-2.5 py-1 text-xs font-bold text-blue-700 bg-white hover:bg-blue-100/80 border border-blue-200 rounded-lg shadow-2xs transition-colors"
                  >
                    <SlidersHorizontal className="w-3 h-3 text-blue-600" />
                    <span>구간별 설정 변경</span>
                  </button>
                </div>
                <p className="text-xs text-blue-700 leading-relaxed">
                  이동 소요시간(10분 미만~150분 이상)에 따라 <b>20분~70분 전 도착</b>으로 맞춤 계산되며, 이동 일정이 회색 칼럼으로 캘린더에 자동 생성됩니다.
                </p>
              </div>

              {/* 2. 이동시간 종료 시 출발일정 자동 삭제 설정 */}
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="flex items-center space-x-2 text-xs font-bold text-slate-800 cursor-pointer">
                    <Trash2 className="w-4 h-4 text-red-500" />
                    <span>이동시간 종료 시 출발일정표(🚗) 자동 삭제</span>
                  </label>
                  <input
                    type="checkbox"
                    checked={autoDeleteTravel}
                    onChange={(e) => setAutoDeleteTravel(e.target.checked)}
                    className="w-4 h-4 text-blue-600 rounded focus:ring-blue-500 cursor-pointer"
                  />
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  이동시간이 끝나면(도착 목표시간 경과 시) 해당 출발/이동 일정표는 캘린더와 구글 캘린더에서 자동으로 안전하게 삭제됩니다.
                </p>
              </div>

              {/* 3. 오전 출발 기상 알림 설정 */}
              <div className="p-3.5 bg-amber-50/70 rounded-xl border border-amber-200/80 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="flex items-center space-x-2 text-xs font-bold text-amber-900 cursor-pointer">
                    <Bell className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>오전 출발 60분 전 기상 알림 (구글 캘린더)</span>
                  </label>
                  <input
                    type="checkbox"
                    checked={earlyDepartureAlarm}
                    onChange={(e) => setEarlyDepartureAlarm(e.target.checked)}
                    className="w-4 h-4 text-amber-600 rounded focus:ring-amber-500 cursor-pointer"
                  />
                </div>
                <p className="text-xs text-amber-800/90 leading-relaxed">
                  출발시간이 <b>오전 11시 이전</b>인 경우, 출발시간보다 <b>60분 전</b>에 스마트폰 구글 캘린더에서 기상 알람(팝업)이 울리도록 자동 설정됩니다.
                </p>
                <div className="p-2 bg-white/80 rounded-lg border border-amber-200/70 text-[11px] text-amber-900 font-medium">
                  💡 <b>동작 예시:</b> 08:30 출발 일정 ➔ <b>07:30</b>에 기상 알람 울림
                </div>
              </div>
            </div>

            {/* 하단 닫기 / 저장 버튼 */}
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end space-x-2">
              <button
                type="button"
                onClick={() => {
                  lastBufferClosedAtRef.current = Date.now();
                  markModalClosedNow();
                  setIsTravelDeleteModalOpen(false);
                }}
                className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-200/70 rounded-xl transition-colors"
              >
                닫기
              </button>
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== "undefined") {
                    localStorage.setItem(AUTO_DELETE_PASSED_TRAVEL_STORAGE_KEY, String(autoDeleteTravel));
                    localStorage.setItem(EARLY_DEPARTURE_ALARM_STORAGE_KEY, String(earlyDepartureAlarm));
                  }
                  // 서버 user_settings.json에도 기상 알림 설정 동기화
                  fetch("/api/settings/user-config", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ earlyDepartureAlarm }),
                  }).catch(() => {});

                  lastBufferClosedAtRef.current = Date.now();
                  markModalClosedNow();
                  setIsTravelDeleteModalOpen(false);
                }}
                className="flex items-center space-x-1 px-5 py-2 text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-md shadow-blue-500/20 active:scale-95 transition-all"
              >
                <Save className="w-4 h-4" />
                <span>저장</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
