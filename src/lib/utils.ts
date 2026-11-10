// 유틸리티 함수: 원화 포맷 및 일자/시간 포맷

/**
 * 숫자를 한국 원화 형식(예: 300,000원)으로 변환
 */
export function formatCurrency(amount: number): string {
  if (isNaN(amount) || amount === null || amount === undefined) return "0원";
  return new Intl.NumberFormat("ko-KR").format(amount) + "원";
}

/**
 * YYYY-MM-DD 날짜 문자열에 일수를 더한 YYYY-MM-DD 반환 (구글 캘린더 exclusive end.date 계산 등)
 */
export function addDaysToDateStr(dateStr: string, days: number = 1): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(dateStr.trim())) return dateStr;
  const cleanDate = dateStr.trim().substring(0, 10);
  const [y, m, d] = cleanDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  const ny = dt.getFullYear();
  const nm = String(dt.getMonth() + 1).padStart(2, "0");
  const nd = String(dt.getDate()).padStart(2, "0");
  return `${ny}-${nm}-${nd}`;
}

/**
 * 일정의 시작일(YYYY-MM-DD)과 종료일(YYYY-MM-DD, 실제 포함 종료일) 및 다일/종일 여부를 KST 기준으로 계산
 * - 구글 캘린더 종일 일정(10자리 YYYY-MM-DD)의 경우 종료일이 exclusive(+1일)이므로 1일을 빼서 실제 종료일로 보정
 */
export function getEventDateRange(
  startIso?: string,
  endIso?: string
): {
  startDayStr: string;
  endDayStr: string;
  isMultiDay: boolean;
  isAllDay: boolean;
} | null {
  if (!startIso) return null;
  const trimmedStart = startIso.trim();
  const trimmedEnd = (endIso || "").trim();

  const isStartDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmedStart);
  const isEndDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmedEnd);

  // KST 기준 날짜 문자열 및 시간(시, 분) 추출 헬퍼
  const parseKstDetails = (raw: string) => {
    const t = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
      return { dateStr: t, hours: 0, minutes: 0, isDateOnly: true };
    }
    const d = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(t)
      ? new Date(`${t}+09:00`)
      : new Date(t);
    if (isNaN(d.getTime())) return null;
    const kstDateStr = getKstDateString(d);
    // KST 시간(UTC+9)
    const kstTime = new Date(d.getTime() + 9 * 60 * 60 * 1000);
    return {
      dateStr: kstDateStr,
      hours: kstTime.getUTCHours(),
      minutes: kstTime.getUTCMinutes(),
      isDateOnly: false,
    };
  };

  const startDetails = parseKstDetails(trimmedStart);
  if (!startDetails) return null;

  const startDayStr = startDetails.dateStr;
  let endDayStr = startDayStr;
  let isAllDay = startDetails.isDateOnly;

  if (trimmedEnd) {
    if (isStartDateOnly && isEndDateOnly) {
      isAllDay = true;
      const [y, m, d] = trimmedEnd.split("-").map(Number);
      const endObj = new Date(y, m - 1, d);
      // 구글 캘린더 종일 일정의 exclusive end.date(+1일)을 1일 빼서 실제 포함 종료일로 보정
      endObj.setDate(endObj.getDate() - 1);
      const adjY = endObj.getFullYear();
      const adjM = String(endObj.getMonth() + 1).padStart(2, "0");
      const adjD = String(endObj.getDate()).padStart(2, "0");
      const adjStr = `${adjY}-${adjM}-${adjD}`;
      endDayStr = adjStr >= startDayStr ? adjStr : startDayStr;
    } else {
      const endDetails = parseKstDetails(trimmedEnd);
      if (endDetails) {
        // 시작과 종료가 모두 자정(00:00)이거나 종료가 23:59인 경우 종일 일정으로 판정
        const startsAtMidnight = startDetails.hours === 0 && startDetails.minutes === 0;
        const endsAtMidnight = endDetails.hours === 0 && endDetails.minutes === 0;
        const endsAtDayEnd = endDetails.hours === 23 && endDetails.minutes >= 50;

        if (startsAtMidnight && (endsAtMidnight || endsAtDayEnd)) {
          isAllDay = true;
        }

        // 자정(00:00:00) 정각 종료인 경우(예: 오후 11시~밤 12시 일정 또는 종일 일정)는
        // 그날 밤 12시(24:00)에 종료된 것이지 다음 날로 하루를 넘긴 것이 아니므로 전날을 실제 포함 종료일로 보정
        if (endsAtMidnight && endDetails.dateStr > startDayStr) {
          endDayStr = addDaysToDateStr(endDetails.dateStr, -1);
        } else {
          endDayStr = endDetails.dateStr >= startDayStr ? endDetails.dateStr : startDayStr;
        }
      }
    }
  }

  return {
    startDayStr,
    endDayStr,
    isMultiDay: endDayStr > startDayStr,
    isAllDay,
  };
}

/**
 * ISO 일시 문자열을 읽기 쉬운 한국어 일시(KST, Asia/Seoul 기준 24시간제)로 포맷
 * 예: 2026.11.03(화) 09:00 ~ 09:40 / 다일 종일: 2026.11.13(금) ~ 2026.11.15(일)
 */
export function formatDateTimeRange(startIso: string, endIso: string): string {
  if (!startIso) return "";
  const parseKst = (raw: string): Date => {
    const trimmed = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(trimmed)) {
      return new Date(`${trimmed}+09:00`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return new Date(`${trimmed}T00:00:00+09:00`);
    }
    return new Date(trimmed);
  };

  const range = getEventDateRange(startIso, endIso);
  const days = ["일", "월", "화", "수", "목", "금", "토"];

  if (range && range.isAllDay) {
    const sDate = parseKst(range.startDayStr);
    const eDate = parseKst(range.endDayStr);
    const sKst = new Date(sDate.getTime() + 9 * 60 * 60 * 1000);
    const eKst = new Date(eDate.getTime() + 9 * 60 * 60 * 1000);
    const sLabel = `${sKst.getUTCFullYear()}.${sKst.getUTCMonth() + 1}.${sKst.getUTCDate()}(${days[sKst.getUTCDay()]})`;
    if (range.isMultiDay) {
      const eLabel = `${eKst.getUTCFullYear()}.${eKst.getUTCMonth() + 1}.${eKst.getUTCDate()}(${days[eKst.getUTCDay()]})`;
      return `${sLabel} ~ ${eLabel}`;
    }
    return `${sLabel} 종일`;
  }

  const start = parseKst(startIso);
  if (isNaN(start.getTime())) return "";
  const end = endIso ? parseKst(endIso) : null;

  const startKst = new Date(start.getTime() + 9 * 60 * 60 * 1000);
  const year = startKst.getUTCFullYear();
  const month = startKst.getUTCMonth() + 1;
  const date = startKst.getUTCDate();
  const dayName = days[startKst.getUTCDay()];

  const startHour = String(startKst.getUTCHours()).padStart(2, "0");
  const startMin = String(startKst.getUTCMinutes()).padStart(2, "0");

  let result = `${year}.${month}.${date}(${dayName}) ${startHour}:${startMin}`;

  if (end && !isNaN(end.getTime())) {
    const endKst = new Date(end.getTime() + 9 * 60 * 60 * 1000);
    const endYear = endKst.getUTCFullYear();
    const endMonth = endKst.getUTCMonth() + 1;
    const endDate = endKst.getUTCDate();
    const endDayName = days[endKst.getUTCDay()];
    const endHour = String(endKst.getUTCHours()).padStart(2, "0");
    const endMin = String(endKst.getUTCMinutes()).padStart(2, "0");
    if (range?.isMultiDay) {
      result += ` ~ ${endYear}.${endMonth}.${endDate}(${endDayName}) ${endHour}:${endMin}`;
    } else {
      result += ` ~ ${endHour}:${endMin}`;
    }
  }

  return result;
}

/**
 * 실행 환경(PC/스마트폰 브라우저, 클라우드 서버 등)의 타임존과 무관하게
 * 항상 한국 표준시(KST, GMT+9) 기준의 현재 연·월·일·시·분·초를 가진 Date 객체 반환
 */
export function getKstNow(baseDate: Date = new Date()): Date {
  const kstMs = baseDate.getTime() + 9 * 60 * 60 * 1000;
  const kst = new Date(kstMs);
  return new Date(
    kst.getUTCFullYear(),
    kst.getUTCMonth(),
    kst.getUTCDate(),
    kst.getUTCHours(),
    kst.getUTCMinutes(),
    kst.getUTCSeconds(),
    kst.getUTCMilliseconds()
  );
}

/**
 * 한국 표준시(KST, GMT+9) 기준 오늘 날짜 문자열(YYYY-MM-DD) 반환
 */
export function getKstDateString(baseDate: Date = new Date()): string {
  const d = getKstNow(baseDate);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * 날짜 문자열 YYYY-MM 포맷 반환
 */
export function getYearMonthString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

/**
 * HTML 문자열(구글 캘린더 본문 등에 포함된 <br>, <p>, <div>, 엔티티 등)을
 * 자연스러운 플레인 텍스트 및 개행(\n)으로 변환
 */
export function cleanHtmlToPlainText(raw?: string): string {
  if (!raw) return "";

  let text = raw;

  // 1. 줄바꿈 관련 HTML 태그를 개행 문자로 치환
  text = text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|tr|h[1-6]|li)>/gi, "\n")
    .replace(/<(?:p|div|tr|h[1-6]|li)(?:\s+[^>]*)?>/gi, "\n");

  // 2. 자주 사용되는 HTML 특수문자 엔티티 디코딩
  text = text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&middot;/gi, "·")
    .replace(/&#183;/g, "·")
    .replace(/&#(\d+);/g, (_, dec) => {
      try {
        return String.fromCharCode(parseInt(dec, 10));
      } catch {
        return "";
      }
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      try {
        return String.fromCharCode(parseInt(hex, 16));
      } catch {
        return "";
      }
    });

  // 3. 남은 모든 HTML 태그 제거
  text = text.replace(/<[^>]+>/g, "");

  // 4. 개행 및 공백 정규화
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * 현재 브라우저/PWA 앱 실행 환경이 스마트폰(모바일 기기)인지 정밀하게 판별
 * - 모바일 UserAgent, 터치 스크린 지원, PWA 독립 실행 모드(standalone), 모바일 화면 폭을 종합 검증
 */
export function checkIsMobileDevice(): boolean {
  if (typeof window === "undefined") return false;

  // 1. 모바일 및 태블릿 UserAgent 판별 (안드로이드, iOS, 삼성 브라우저, 웹뷰, 카카오톡/라인 인앱 브라우저 등)
  const ua = navigator.userAgent || navigator.vendor || (window as any).opera || "";
  const isMobileUA =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Silk|SamsungBrowser|wv|KAKAOTALK|Line|NAVER/i.test(
      ua
    );

  // 2. 터치 포인터 지원 여부
  const hasTouch = Boolean(
    (navigator.maxTouchPoints && navigator.maxTouchPoints > 0) ||
      (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches)
  );

  // 3. PWA 독립 실행 모드 (홈 화면에 설치된 스마트폰 웹앱)
  const isStandalone = Boolean(
    (window.navigator as any).standalone ||
      (typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches)
  );

  // 4. 화면 크기 기준 (스마트폰 가로/세로 기준 768px 이하, 터치 지원 태블릿/모바일 1024px 이하)
  const isMobileWidth = window.innerWidth <= 768;
  const isTouchMobile = hasTouch && window.innerWidth <= 1024;

  return isMobileUA || isMobileWidth || isTouchMobile || (isStandalone && hasTouch);
}


