// 미매칭·모호 입금 알림을 Google Calendar [입금확인필요] 대기 큐 이벤트로 변환·중복 판별하는 순수 헬퍼

import crypto from "node:crypto";
import type { DepositCandidateMatch, ParsedDeposit } from "@/types/deposit";

export const PENDING_DEPOSIT_PREFIX = "[입금확인필요]" as const;
const MAX_RAW_TEXT_PREVIEW = 500; // 본문에 기록할 마스킹 알림 원문 최대 길이
const MAX_CANDIDATE_SUMMARY = 5; // 본문에 요약할 최대 후보 건수

export type PendingDepositStatus = "not_found" | "ambiguous";

export interface CalendarEventLike {
  id?: string | null;
  status?: string | null;
  description?: string | null;
  extendedProperties?: {
    private?: Record<string, string | undefined> | null;
  } | null;
}

export interface PendingDepositCalendarEventBody {
  summary: string;
  description: string;
  start: { date: string };
  end: { date: string };
  extendedProperties: {
    private: {
      depositPendingDedupeKey: string;
      depositPendingStatus: PendingDepositStatus;
    };
  };
}

/** 계좌번호·연속 숫자 등 민감 숫자 패턴을 '***'로 마스킹 (날짜·금액은 보존) */
export function maskSensitiveDigits(value?: string): string {
  if (typeof value !== "string" || value.length === 0) return "";
  return value
    // 하이픈 포함 10자리 이상 숫자 패턴(계좌번호·전화번호 등) 마스킹, YYYY-MM-DD(8자리)는 유지
    .replace(/\b\d{2,6}(?:-\d{2,6}){2,4}\b/g, (matched) => {
      const digitCount = matched.replace(/\D/g, "").length;
      return digitCount >= 10 ? "***" : matched;
    })
    // 이미 일부 마스킹된 계좌번호 패턴(예: 1002-***-456789) 전체 마스킹
    .replace(/\b[\d*]{2,6}(?:-[\d*]{2,6}){1,4}\b/g, (matched) => {
      if (!matched.includes("*")) return matched;
      const cleanLen = matched.replace(/-/g, "").length;
      return cleanLen >= 8 ? "***" : matched;
    })
    // 하이픈 없는 10자리 이상 연속 숫자(계좌번호 등) 마스킹
    .replace(/\d{10,}/g, "***");
}

/** 입금자명 표시용 정리 (공백·민감 숫자 마스킹 후 비어 있으면 '입금자미상') */
export function formatPendingSender(sender?: string): string {
  const masked = maskSensitiveDigits(typeof sender === "string" ? sender : "")
    .replace(/\s+/g, " ")
    .trim();
  return masked.length > 0 ? masked : "입금자미상";
}

/** 날짜+금액+입금자명 기반 결정론적 dedupeKey 생성 */
export function buildPendingDepositDedupeKey(parsed: ParsedDeposit): string {
  const normalizedDate = String(parsed.depositDate || "").trim();
  const normalizedAmount = String(Math.round(Number(parsed.amount) || 0));
  const normalizedSender = String(parsed.sender || "")
    .toLowerCase()
    .replace(/\s+/g, "")
    .trim();

  const digest = crypto
    .createHash("sha256")
    .update(`${normalizedDate}|${normalizedAmount}|${normalizedSender}`, "utf8")
    .digest("hex")
    .slice(0, 16);

  return `deposit-pending:${digest}`;
}

/** KST(Asia/Seoul, UTC+9) 기준 오늘 날짜(YYYY-MM-DD) 반환 */
function getCurrentKstDate(): string {
  try {
    const formatted = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) {
      return formatted;
    }
  } catch {
    // Intl 타임존 미지원 환경 대비 UTC+9 보정
  }
  const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, "0");
  const d = String(kst.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** YYYY-MM-DD 기준 다음 날짜(종일 이벤트 exclusive end.date) 계산 */
function getNextDateString(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr || "").trim());
  const baseDate = match
    ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
    : new Date();
  baseDate.setUTCDate(baseDate.getUTCDate() + 1);
  const y = baseDate.getUTCFullYear();
  const m = String(baseDate.getUTCMonth() + 1).padStart(2, "0");
  const d = String(baseDate.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** 후보 일정 날짜를 YYYY-MM-DD로 축약 */
function formatCandidateDate(startDateTime?: string): string {
  if (typeof startDateTime !== "string") return "날짜미상";
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(startDateTime.trim());
  return match ? match[1] : startDateTime.trim() || "날짜미상";
}

/** 기존 조회된 이벤트 목록에서 동일 dedupeKey를 가진 대기 큐 이벤트 ID 탐색 */
export function findExistingPendingDepositEventId(
  events: CalendarEventLike[],
  dedupeKey: string
): string | null {
  if (!Array.isArray(events) || !dedupeKey) return null;
  const marker = `dedupeKey: ${dedupeKey}`;

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    if (!ev || ev.status === "cancelled" || !ev.id) continue;

    const privateKey = ev.extendedProperties?.private?.depositPendingDedupeKey;
    if (privateKey === dedupeKey) {
      return ev.id;
    }

    if (typeof ev.description === "string" && ev.description.includes(marker)) {
      return ev.id;
    }
  }

  return null;
}

/** 미매칭·모호 입금 알림용 Google Calendar 종일 이벤트 요청 본문 생성 */
export function buildPendingDepositEvent(
  status: PendingDepositStatus,
  parsed: ParsedDeposit,
  candidates: DepositCandidateMatch[] = []
): PendingDepositCalendarEventBody {
  const safeAmount = Math.round(Number(parsed.amount) || 0);
  const formattedAmount = safeAmount.toLocaleString("en-US");
  const displaySender = formatPendingSender(parsed.sender);
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.depositDate || "").trim())
    ? parsed.depositDate.trim()
    : getCurrentKstDate();
  const endDate = getNextDateString(safeDate);
  const dedupeKey = buildPendingDepositDedupeKey(parsed);

  const statusLabel = status === "ambiguous" ? "모호함 (ambiguous)" : "미매칭 (not_found)";
  const summary = `${PENDING_DEPOSIT_PREFIX} ${formattedAmount}원 - ${displaySender}`;

  const safeCandidates = Array.isArray(candidates) ? candidates.slice(0, MAX_CANDIDATE_SUMMARY) : [];
  const candidateLines =
    safeCandidates.length > 0
      ? safeCandidates.map((c) => {
          const feeText = Number.isFinite(Number(c.expectedFee))
            ? `${Math.round(Number(c.expectedFee)).toLocaleString("en-US")}원`
            : "금액미상";
          const nameFlag = c.nameMatched ? "이름일치" : "이름미일치";
          return `- ${c.summary || "제목 없음"} | ${formatCandidateDate(c.startDateTime)} | 강사료 ${feeText} | ${nameFlag}`;
        })
      : ["- 없음"];

  const maskedRaw = maskSensitiveDigits(parsed.rawText || "")
    .replace(/\r\n/g, "\n")
    .trim()
    .slice(0, MAX_RAW_TEXT_PREVIEW);

  const descriptionLines = [
    `상태: ${statusLabel}`,
    `입금일: ${safeDate}`,
    `입금금액: ${formattedAmount}원`,
    `입금자명: ${displaySender}`,
    `후보 요약:`,
    ...candidateLines,
    `알림 원문(마스킹): ${maskedRaw || "없음"}`,
    `dedupeKey: ${dedupeKey}`,
  ];

  return {
    summary,
    description: descriptionLines.join("\n"),
    start: { date: safeDate },
    end: { date: endDate },
    extendedProperties: {
      private: {
        depositPendingDedupeKey: dedupeKey,
        depositPendingStatus: status,
      },
    },
  };
}

// 대기 큐 저장 제외 대상: 1원 인증 등 극소액 및 명백한 비강사비 키워드
const MIN_AUTHENTICATION_FILTER_AMOUNT = 100;
const MIN_PENDING_QUEUE_AMOUNT = 50000;
const NON_LECTURE_PENDING_KEYWORDS = [
  "결산이자",
  "이자",
  "환급",
  "취소",
  "캐시백",
  "포인트",
  "보험",
  "실지급",
] as const;

/** DEPOSIT_ALWAYS_QUEUE_KEYWORDS 환경변수(쉼표 구분)를 소문자 키워드 배열로 파싱 */
export function parseAlwaysQueueKeywords(raw?: string): string[] {
  if (typeof raw !== "string" || raw.trim().length === 0) return [];
  return raw
    .split(",")
    .map((kw) => kw.trim().toLowerCase())
    .filter((kw) => kw.length > 0);
}

/** 미매칭·모호 입금 알림을 [입금확인필요] 대기 큐에 저장할지 여부 판정 */
export function shouldQueuePendingDeposit(
  parsed: ParsedDeposit,
  candidates: DepositCandidateMatch[] = [],
  alwaysQueueKeywords: string[] = parseAlwaysQueueKeywords(
    process.env.DEPOSIT_ALWAYS_QUEUE_KEYWORDS
  )
): boolean {
  const amount = Math.round(Number(parsed?.amount) || 0);
  const haystack = `${parsed?.sender || ""}\n${parsed?.rawText || ""}`.toLowerCase();

  // 1) 명백한 비강사비 제외 (amount <= 100 또는 제외 키워드 포함)
  if (amount <= MIN_AUTHENTICATION_FILTER_AMOUNT) {
    return false;
  }
  if (NON_LECTURE_PENDING_KEYWORDS.some((kw) => haystack.includes(kw))) {
    return false;
  }

  // 2) 예외 키워드(DEPOSIT_ALWAYS_QUEUE_KEYWORDS) 포함 시 금액과 무관하게 무조건 저장
  if (
    Array.isArray(alwaysQueueKeywords) &&
    alwaysQueueKeywords.some((kw) => {
      const normalized = typeof kw === "string" ? kw.trim().toLowerCase() : "";
      return normalized.length > 0 && haystack.includes(normalized);
    })
  ) {
    return true;
  }

  // 3) 금액 일치 후보 존재(A) 또는 50,000원 이상(B)일 때만 저장
  return (Array.isArray(candidates) && candidates.length > 0) || amount >= MIN_PENDING_QUEUE_AMOUNT;
}
