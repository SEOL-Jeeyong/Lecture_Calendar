// 유틸리티 함수: 원화 포맷 및 일자/시간 포맷

/**
 * 숫자를 한국 원화 형식(예: 300,000원)으로 변환
 */
export function formatCurrency(amount: number): string {
  if (isNaN(amount) || amount === null || amount === undefined) return "0원";
  return new Intl.NumberFormat("ko-KR").format(amount) + "원";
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
  const isAllDay =
    isStartDateOnly ||
    (trimmedStart.includes("T00:00:00") && trimmedEnd.includes("T23:59"));

  const toKstDateStr = (raw: string): string => {
    const t = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
    const d = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(t)
      ? new Date(`${t}+09:00`)
      : new Date(t);
    if (isNaN(d.getTime())) return "";
    return getKstDateString(d);
  };

  const startDayStr = toKstDateStr(trimmedStart);
  if (!startDayStr) return null;

  let endDayStr = startDayStr;
  if (trimmedEnd) {
    if (isStartDateOnly && isEndDateOnly) {
      const [y, m, d] = trimmedEnd.split("-").map(Number);
      const endObj = new Date(y, m - 1, d);
      endObj.setDate(endObj.getDate() - 1);
      const adjY = endObj.getFullYear();
      const adjM = String(endObj.getMonth() + 1).padStart(2, "0");
      const adjD = String(endObj.getDate()).padStart(2, "0");
      const adjStr = `${adjY}-${adjM}-${adjD}`;
      endDayStr = adjStr >= startDayStr ? adjStr : startDayStr;
    } else {
      const parsedEndStr = toKstDateStr(trimmedEnd);
      endDayStr = parsedEndStr && parsedEndStr >= startDayStr ? parsedEndStr : startDayStr;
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

