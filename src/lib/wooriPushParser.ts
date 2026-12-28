import type { DepositWebhookPayload, ParsedDeposit } from "@/types/deposit";

// 입금이 아닌 거래로 판정할 키워드 목록
const NON_DEPOSIT_KEYWORDS = ["출금", "취소", "지급"];

// 입금자명에서 제거할 후행 잔액 정보 패턴
const BALANCE_SUFFIX_REGEX = /\s*(?:현재\s*)?잔액[\s\S]*$/;

// 입금자명 앞에 붙는 라벨 패턴
const SENDER_LABEL_REGEX = /^(?:입금자(?:명)?|보낸\s*분|보내는\s*분|적요)\s*[:：]\s*/;

// 날짜/시간 및 계좌번호 토큰 제거용 패턴
const FULL_DATE_REGEX = /\b\d{4}[-./]\d{1,2}[-./]\d{1,2}\b/g;
const SHORT_DATE_REGEX = /\b\d{1,2}[/.]\d{1,2}\b/g;
const TIME_REGEX = /\b\d{1,2}:\d{2}(?::\d{2})?\b/g;
const ACCOUNT_NUMBER_REGEX = /[\d*]{2,8}(?:-\s*[\d*]{1,8})+\s*(?:계좌)?/g;
const ACCOUNT_TAIL_REGEX = /\*+\s*계좌|\*{2,}|(?:^|\s)계좌(?=$|\s)/g;

// KST(Asia/Seoul) 기준 현재 날짜(YYYY-MM-DD) 반환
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

function pad2(value: number | string): string {
  return String(value).padStart(2, "0");
}

function isValidDateParts(year: number, month: number, day: number): boolean {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  // 02/31, 비윤년 02/29 등 존재하지 않는 달력 날짜 차단
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

// 연말·연초 경계에서 MM/DD 알림 날짜의 연도를 보정
function resolveYearForMonthDay(baseDate: string, month: number): number {
  const baseYear = Number(baseDate.slice(0, 4));
  const baseMonth = Number(baseDate.slice(5, 7));
  if (baseMonth === 1 && month === 12) return baseYear - 1;
  if (baseMonth === 12 && month === 1) return baseYear + 1;
  return baseYear;
}

// timestamp, rawText(timestamp 없을 때), fallbackDate, 현재 KST 날짜 순서로 YYYY-MM-DD 결정
function resolveDepositDate(timestamp?: string, fallbackDate?: string, rawText?: string): string {
  const rawFallback = typeof fallbackDate === "string" ? fallbackDate.trim() : "";
  const safeFallback =
    /^\d{4}-\d{2}-\d{2}$/.test(rawFallback) &&
    isValidDateParts(
      Number(rawFallback.slice(0, 4)),
      Number(rawFallback.slice(5, 7)),
      Number(rawFallback.slice(8, 10))
    )
      ? rawFallback
      : "";

  const baseDate = safeFallback || getCurrentKstDate();
  const trimmedTimestamp = typeof timestamp === "string" ? timestamp.trim() : "";
  const dateSource = trimmedTimestamp || (typeof rawText === "string" ? rawText.trim() : "");

  if (dateSource) {
    // 타임존(Z 또는 ±HH:mm)이 포함된 ISO 시각은 KST 기준으로 변환해 날짜 밀림을 방지
    if (trimmedTimestamp && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmedTimestamp)) {
      const parsed = new Date(trimmedTimestamp);
      if (!Number.isNaN(parsed.getTime())) {
        try {
          const kstDate = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Seoul",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(parsed);
          if (/^\d{4}-\d{2}-\d{2}$/.test(kstDate)) {
            return kstDate;
          }
        } catch {
          // 아래 정규식 추출로 폴백
        }
      }
    }

    // YYYY-MM-DD / YYYY.MM.DD / YYYY/MM/DD
    const fullMatch = dateSource.match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
    if (fullMatch) {
      const y = Number(fullMatch[1]);
      const m = Number(fullMatch[2]);
      const d = Number(fullMatch[3]);
      if (isValidDateParts(y, m, d)) {
        return `${y}-${pad2(m)}-${pad2(d)}`;
      }
    }

    // MM/DD 또는 MM.DD 형태는 연말·연초 경계 보정 후 실존 달력 날짜 검증
    const shortMatch = dateSource.match(/(?:^|\D)(\d{1,2})[/.](\d{1,2})(?:\D|$)/);
    if (shortMatch) {
      const m = Number(shortMatch[1]);
      const d = Number(shortMatch[2]);
      const resolvedYear = resolveYearForMonthDay(baseDate, m);
      if (isValidDateParts(resolvedYear, m, d)) {
        return `${resolvedYear}-${pad2(m)}-${pad2(d)}`;
      }
    }
  }

  return baseDate;
}

// 결합된 알림 텍스트에서 '입금' 뒤의 양의 정수 금액과 위치 범위 추출
function extractAmountAndEndIndex(
  rawText: string
): { amount: number; startIndex: number; endIndex: number; depositIndex: number } | null {
  const depositIndex = rawText.indexOf("입금");
  if (depositIndex === -1) return null;

  const afterDeposit = rawText.slice(depositIndex + 2);

  // 1순위: '원' 단위가 명시된 금액
  const wonRegex = /([0-9][0-9,]*)\s*원/g;
  const wonMatch = wonRegex.exec(afterDeposit);
  if (wonMatch) {
    const amount = parseInt(wonMatch[1].replace(/,/g, ""), 10);
    if (Number.isFinite(amount) && amount > 0) {
      return {
        amount,
        startIndex: depositIndex + 2 + wonMatch.index,
        endIndex: depositIndex + 2 + wonMatch.index + wonMatch[0].length,
        depositIndex,
      };
    }
  }

  // 2순위: '원'이 생략된 금액 (날짜/시간 조각은 제외)
  const plainRegex = /(?:^|[\s:])([0-9][0-9,]*)(?=$|[\s\n])/g;
  let plainMatch: RegExpExecArray | null;
  while ((plainMatch = plainRegex.exec(afterDeposit)) !== null) {
    const token = plainMatch[1];
    const startInAfter = plainMatch.index + plainMatch[0].length - token.length;
    const prevChar = startInAfter > 0 ? afterDeposit[startInAfter - 1] : "";
    const nextChar = afterDeposit[startInAfter + token.length] || "";
    if (prevChar === "/" || prevChar === ":" || prevChar === "-" || nextChar === "/" || nextChar === ":") {
      continue;
    }
    const amount = parseInt(token.replace(/,/g, ""), 10);
    if (Number.isFinite(amount) && amount > 0) {
      return {
        amount,
        startIndex: depositIndex + 2 + startInAfter,
        endIndex: depositIndex + 2 + startInAfter + token.length,
        depositIndex,
      };
    }
  }

  return null;
}

// 정규화 기준(한글·영문·숫자) 2글자 이상 유효한 입금자명인지 확인
function hasValidSenderText(value: string): boolean {
  return value.replace(/[^가-힣a-zA-Z0-9]/g, "").length >= 2;
}

// 금액 뒤 토큰에서 잔액·계좌번호·날짜/시간·장식 기호를 제거해 입금자명 추출
function extractSender(afterAmount: string): string {
  let cleaned = afterAmount
    .replace(BALANCE_SUFFIX_REGEX, "")
    .replace(ACCOUNT_NUMBER_REGEX, " ")
    .replace(ACCOUNT_TAIL_REGEX, " ")
    .replace(FULL_DATE_REGEX, " ")
    .replace(SHORT_DATE_REGEX, " ")
    .replace(TIME_REGEX, " ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  cleaned = cleaned.replace(SENDER_LABEL_REGEX, "").trim();

  // 앞뒤의 불필요한 장식 기호만 제거 (법인 표기 '(주)' 등의 괄호는 보존)
  cleaned = cleaned
    .replace(/^[:：\-|,./·•\s]+/, "")
    .replace(/[:：\-|,./·•\s]+$/, "")
    .trim();

  return cleaned;
}

// 우리은행 / 우리WON뱅킹 Android 앱 알림 페이로드 파싱
export function parseWooriPushDeposit(
  payload: DepositWebhookPayload,
  fallbackDate?: string
): ParsedDeposit {
  try {
    const title = typeof payload?.title === "string" ? payload.title.trim() : "";
    const text = typeof payload?.text === "string" ? payload.text.trim() : "";
    const rawText = [title, text].filter(Boolean).join("\n");
    const depositDate = resolveDepositDate(payload?.timestamp, fallbackDate, rawText);

    if (!rawText) {
      return {
        isDeposit: false,
        amount: 0,
        sender: "",
        depositDate,
        rawText: "",
        ignoreReason: "알림 본문이 비어 있습니다.",
      };
    }

    if (!rawText.includes("입금")) {
      return {
        isDeposit: false,
        amount: 0,
        sender: "",
        depositDate,
        rawText,
        ignoreReason: "입금 키워드가 없는 알림입니다.",
      };
    }

    const amountResult = extractAmountAndEndIndex(rawText);

    // '입출금알림'/'입출금' 안내 헤더의 '출금' 부분 일치로 정상 입금이 오제외되지 않도록 제거 후 검사
    // 입금자명(금액 뒤 구간)에 포함된 단어도 제외하기 위해 제목과 금액 끝 위치까지의 거래 문맥에서만 검사
    const transactionContext = amountResult
      ? `${title}\n${rawText.slice(0, amountResult.endIndex)}`
      : rawText;
    const sanitizedContext = transactionContext.replace(/입출금\s*알림|입출금/g, " ");
    const matchedNonDeposit = NON_DEPOSIT_KEYWORDS.find((keyword) =>
      sanitizedContext.includes(keyword)
    );
    if (matchedNonDeposit) {
      return {
        isDeposit: false,
        amount: 0,
        sender: "",
        depositDate,
        rawText,
        ignoreReason: `입금이 아닌 거래(${matchedNonDeposit}) 알림입니다.`,
      };
    }

    if (!amountResult || amountResult.amount <= 0) {
      return {
        isDeposit: false,
        amount: 0,
        sender: "",
        depositDate,
        rawText,
        ignoreReason: "유효한 입금 금액을 찾을 수 없습니다.",
      };
    }

    // 실제 우리WON뱅킹 형식('[입금] (주)업체명 1,000,000원 123-...')을 위해 금액 앞 입금자명을 최우선 추출
    const beforeAmountRaw = rawText
      .slice(amountResult.depositIndex + 2, amountResult.startIndex)
      .replace(/^[\]\s]+/, "");
    const prefixSender = extractSender(beforeAmountRaw);
    const suffixSender = extractSender(rawText.slice(amountResult.endIndex));

    const sender = hasValidSenderText(prefixSender) ? prefixSender : suffixSender;

    return {
      isDeposit: true,
      amount: amountResult.amount,
      sender,
      depositDate,
      rawText,
    };
  } catch {
    return {
      isDeposit: false,
      amount: 0,
      sender: "",
      depositDate: resolveDepositDate(undefined, fallbackDate),
      rawText: "",
      ignoreReason: "알림 파싱 중 오류가 발생했습니다.",
    };
  }
}
