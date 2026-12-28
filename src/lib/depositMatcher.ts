import type {
  DepositCandidateMatch,
  DepositMatchKind,
  DepositMatchResult,
  ParsedDeposit,
} from "@/types/deposit";
import type { LectureItem } from "@/types/lecture";

// 입금자명 별칭 규칙 (DEPOSIT_SENDER_ALIASES_JSON 환경변수에서 로드)
export interface SenderAliasRule {
  matchAll: string[];
  exclude?: string[];
  senders: string[];
  exclusive?: boolean;
}

// 엄격 매칭 원칙: 금액+입금자명이 모두 일치한 단일 후보만 자동 확정
// 원천징수 공제율 허용 오차(원)
const WITHHOLDING_TOLERANCE = 100;
// 이름 엄격 일치 시에만 폴백으로 허용하는 반올림 등록 금액 오차(원)
const ROUNDING_TOLERANCE = 3000;
const ROUNDING_MATCH_SCORE = 80;

// 금액 매칭 유형별 기본 점수 및 라벨
const MATCH_KIND_META: Record<DepositMatchKind, { score: number; label: string }> = {
  exact: { score: 100, label: "전액 일치" },
  net_3_3: { score: 90, label: "3.3% 원천징수 일치" },
  net_8_8: { score: 85, label: "8.8% 원천징수 일치" },
};

const NAME_MATCH_BONUS = 50;

const EDU_SENDER_KEYWORDS = ["교육청", "교육지원청", "교육중등", "생교"];

// 입금자명·기관명에서 제거할 흔한 접두어/접미어
const SENDER_PREFIX_REGEX = /^(?:급여|강사료|여비)+/;
const ADMIN_REGION_PREFIX_REGEX = /^[가-힣]{2,4}(?:특별시|광역시|특별자치시|특별자치도|시|군|구)/;
const ORG_SUFFIX_REGEX = /(?:재무팀|산학협력단|문화의집|행정실|경리팀|회계팀|경무과|경무팀|경무|총무과|총무팀|총무|강사료|여비)+$/;

// 문자열 배열에서 trim 후 비어 있지 않은 항목만 추출
function toNonEmptyStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const item = value[i];
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed.length > 0) result.push(trimmed);
    }
  }
  return result;
}

// 환경변수 JSON 문자열을 안전하게 파싱해 유효한 별칭 규칙 목록만 반환
export function parseSenderAliasRules(rawJson?: string): SenderAliasRule[] {
  if (typeof rawJson !== "string" || rawJson.trim().length === 0) {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) {
    return [];
  }

  const rules: SenderAliasRule[] = [];
  for (let i = 0; i < parsed.length; i += 1) {
    const entry = parsed[i];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;

    const record = entry as Record<string, unknown>;
    const matchAll = toNonEmptyStringArray(record.matchAll);
    const senders = toNonEmptyStringArray(record.senders);
    if (matchAll.length === 0 || senders.length === 0) continue;

    const exclude = toNonEmptyStringArray(record.exclude);
    rules.push({
      matchAll,
      senders,
      ...(exclude.length > 0 ? { exclude } : {}),
      ...(record.exclusive === true ? { exclusive: true } : {}),
    });
  }

  return rules;
}

// 입금자명·기관명·제목·담당자명 비교용 정규화
function normalizeForMatch(value?: string): string {
  if (typeof value !== "string") return "";
  return value
    .toLowerCase()
    .replace(/주식회사|유한회사|사단법인|재단법인|\(주\)|㈜|\(유\)|\(사\)|\(재\)/g, "")
    .replace(/[^가-힣a-z0-9]/g, "");
}

// 접두/접미어를 완화해 핵심 기관명(3글자 이상) 반환
function stripCommonAffixes(normalized: string): string {
  let current = normalized;
  const withoutPrefix = current.replace(SENDER_PREFIX_REGEX, "");
  if (withoutPrefix.length >= 3) current = withoutPrefix;

  const withoutAdmin = current.replace(ADMIN_REGION_PREFIX_REGEX, "");
  if (withoutAdmin.length >= 3) current = withoutAdmin;

  const withoutSuffix = current.replace(ORG_SUFFIX_REGEX, "");
  if (withoutSuffix.length >= 3) current = withoutSuffix;

  return current;
}

// 대학교→대 축약 및 접두/접미어 제거 변형 토큰 생성
function buildCoreTokens(value?: string): string[] {
  const normalized = normalizeForMatch(value);
  if (normalized.length < 3) return [];

  const tokens: string[] = [normalized];
  const pushUnique = (token: string) => {
    if (token.length >= 3 && !tokens.includes(token)) {
      tokens.push(token);
    }
  };

  pushUnique(normalized.replace(/대학교/g, "대"));

  const baseCount = tokens.length;
  for (let i = 0; i < baseCount; i += 1) {
    pushUnique(stripCommonAffixes(tokens[i]));
  }
  return tokens;
}

// 입금자명 별칭 규칙 및 범용 (교) 규칙 평가 (일치: true, 배타 불일치: false, 미해당: null)
function matchInstitutionAlias(
  normalizedSender: string,
  item: LectureItem,
  aliasRules: SenderAliasRule[]
): boolean | null {
  const rawSummary = typeof item.summary === "string" ? item.summary : "";
  const allNorm = `${normalizeForMatch(rawSummary)}${normalizeForMatch(item.organization)}${normalizeForMatch(item.contactPerson)}${normalizeForMatch(item.rawDescription)}`;

  // 1) 환경변수 별칭 규칙을 순서대로 평가
  for (let i = 0; i < aliasRules.length; i += 1) {
    const rule = aliasRules[i];
    const normalizedMatchAll = rule.matchAll.map((kw) => normalizeForMatch(kw)).filter(Boolean);
    if (normalizedMatchAll.length === 0) continue;

    const matchesAll = normalizedMatchAll.every((kw) => allNorm.includes(kw));
    if (!matchesAll) continue;

    const hasExcluded = (rule.exclude || []).some((kw) => {
      const normKw = normalizeForMatch(kw);
      return normKw.length > 0 && allNorm.includes(normKw);
    });
    if (hasExcluded) continue;

    const senderMatched = rule.senders.some((senderKw) => {
      const normSenderKw = normalizeForMatch(senderKw);
      return normSenderKw.length > 0 && normalizedSender.includes(normSenderKw);
    });
    if (senderMatched) {
      return true;
    }

    // 배타 규칙 대상 강의인데 입금자명이 맞지 않으면 이후 규칙·폴백 평가를 즉시 중단
    if (rule.exclusive === true) {
      return false;
    }
  }

  // 2) 일반 (교) 규칙: 지역명 2자 이상이 있으면 해당 지역명도 입금자명에 포함되어야 함
  if (/\(\s*교\s*\)/.test(rawSummary)) {
    const hasEduKeyword = EDU_SENDER_KEYWORDS.some((kw) => normalizedSender.includes(kw));
    if (hasEduKeyword) {
      const regionMatch = /(?:^|[^가-힣])([가-힣]{2,})\s*\(\s*교\s*\)/.exec(rawSummary);
      if (regionMatch && regionMatch[1]) {
        const rawRegion = regionMatch[1];
        const baseRegion = rawRegion.replace(/(?:특별시|광역시|특별자치시|특별자치도|시|군|구)$/, "");
        if (normalizedSender.includes(rawRegion)) {
          return true;
        }
        return baseRegion.length >= 2 && normalizedSender.includes(baseRegion);
      }
      return true;
    }
  }

  return null;
}

// 예정 강사료 대비 입금액 매칭 유형 판정
function resolveMatchKind(depositAmount: number, expectedFee: number): DepositMatchKind | null {
  if (Math.abs(depositAmount - expectedFee) === 0) {
    return "exact";
  }
  if (Math.abs(depositAmount - Math.round(expectedFee * 0.967)) <= WITHHOLDING_TOLERANCE) {
    return "net_3_3";
  }
  if (Math.abs(depositAmount - Math.round(expectedFee * 0.912)) <= WITHHOLDING_TOLERANCE) {
    return "net_8_8";
  }
  return null;
}

// rawDescription 내 명시 라벨(기관명·담당자·입금자 등)의 값 추출
function extractLabeledValues(description?: string): string[] {
  if (typeof description !== "string" || !description.trim()) return [];
  const labelRegex =
    /(?:^|\n)\s*(?:\d+\.\s*)?(?:기관\s*이름|기관명|기관|담당자\s*이름|담당자|담당|입금자(?:명)?)\s*[:：]\s*([^\r\n]+)/g;
  const values: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = labelRegex.exec(description)) !== null) {
    const value = match[1].trim();
    if (value) values.push(value);
  }
  return values;
}

// 입금자명과 강의 메타 필드 간 일치 여부 판정
function isNameMatched(sender: string, item: LectureItem, aliasRules: SenderAliasRule[]): boolean {
  const normalizedSender = normalizeForMatch(sender);
  if (normalizedSender.length < 2) return false;

  // 별칭 규칙 및 범용 (교) 규칙을 최우선 평가 (배타 불일치 시 즉시 false 반환)
  const aliasMatch = matchInstitutionAlias(normalizedSender, item, aliasRules);
  if (aliasMatch !== null) {
    return aliasMatch;
  }

  // 기관명·제목·담당자명 및 본문의 명시 라벨 값은 2글자 이상 양방향 부분 일치 허용
  const labeledValues = extractLabeledValues(item.rawDescription);
  const primaryFields = [item.organization, item.summary, item.contactPerson, ...labeledValues];
  const senderTokens = buildCoreTokens(sender);

  for (let i = 0; i < primaryFields.length; i += 1) {
    const fieldValue = primaryFields[i];
    const normalizedField = normalizeForMatch(fieldValue);
    if (
      normalizedField.length >= 2 &&
      (normalizedField.includes(normalizedSender) || normalizedSender.includes(normalizedField))
    ) {
      return true;
    }

    // 축약(대학교→대)·접두/접미어 완화 핵심 토큰(3글자 이상) 상호 포함 허용
    if (senderTokens.length > 0) {
      const fieldTokens = buildCoreTokens(fieldValue);
      for (const sToken of senderTokens) {
        for (const fToken of fieldTokens) {
          if (fToken.includes(sToken) || sToken.includes(fToken)) {
            return true;
          }
        }
      }
    }
  }

  // 일반 본문(rawDescription)은 상투어 2글자 오매칭을 막기 위해 최소 3글자 이상 핵심 토큰의 단방향 일치만 허용
  if (senderTokens.length > 0) {
    const normalizedDesc = normalizeForMatch(item.rawDescription);
    if (normalizedDesc.length >= 3 && senderTokens.some((token) => normalizedDesc.includes(token))) {
      return true;
    }
  }

  return false;
}

// 파싱된 입금 알림과 미수납 강의 목록 매칭
export function matchDepositToLectures(
  parsed: ParsedDeposit,
  lectures: LectureItem[],
  aliasRules: SenderAliasRule[] = []
): DepositMatchResult {
  if (!parsed || !parsed.isDeposit) {
    return {
      status: "ignored_non_deposit",
      parsed,
      candidates: [],
    };
  }

  const safeLectures = Array.isArray(lectures) ? lectures : [];
  const eligibleLectures: LectureItem[] = [];
  const candidates: DepositCandidateMatch[] = [];

  for (let i = 0; i < safeLectures.length; i += 1) {
    const item = safeLectures[i];
    if (!item || !Boolean(item.isLecture)) continue;
    // [입금확인필요] 대기 큐 이벤트는 강의 매칭 후보에서 방어적으로 제외
    if (typeof item.summary === "string" && item.summary.trim().startsWith("[입금확인필요]")) {
      continue;
    }
    if (item.isPaid) continue;
    if (item.paidDate && item.paidDate.trim()) continue;

    const fee = Number(item.fee);
    if (!Number.isFinite(fee) || fee <= 0) continue;

    eligibleLectures.push(item);

    const matchKind = resolveMatchKind(parsed.amount, fee);
    const isWithinRounding = !matchKind && Math.abs(parsed.amount - fee) <= ROUNDING_TOLERANCE;
    if (!matchKind && !isWithinRounding) continue;

    const nameMatched = isNameMatched(parsed.sender, item, aliasRules);
    if (!matchKind && !nameMatched) continue;

    const meta = matchKind ? MATCH_KIND_META[matchKind] : null;
    const score = (meta ? meta.score : ROUNDING_MATCH_SCORE) + (nameMatched ? NAME_MATCH_BONUS : 0);
    const label = meta ? meta.label : `반올림 오차 일치(±${ROUNDING_TOLERANCE}원)`;
    const reason = `${label}, ${nameMatched ? "입금자명 일치" : "입금자명 미일치"}`;

    candidates.push({
      eventId: item.id,
      summary: item.summary,
      institution: item.organization,
      contactName: item.contactPerson,
      expectedFee: fee,
      startDateTime: item.startDateTime,
      matchKind: matchKind || "exact",
      nameMatched,
      score,
      reason,
    });
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(a.startDateTime || "").localeCompare(String(b.startDateTime || ""));
  });

  // 엄격 매칭 규칙: 금액 일치 후보 중 입금자명이 일치하는 후보가 정확히 1건일 때만 자동 확정
  const nameMatchedCandidates = candidates.filter((candidate) => candidate.nameMatched);
  if (nameMatchedCandidates.length === 1) {
    return {
      status: "matched",
      parsed,
      matched: nameMatchedCandidates[0],
      candidates,
    };
  }

  // 단일 매칭이 안 될 때: 동일 연월(YYYY-MM) + 전원 입금자명 일치 2건 이상 그룹 합계 일괄 매칭 시도
  const monthlyGroups = new Map<string, LectureItem[]>();
  for (let i = 0; i < eligibleLectures.length; i += 1) {
    const item = eligibleLectures[i];
    const ymMatch = /^(\d{4}-\d{2})/.exec(String(item.startDateTime || "").trim());
    if (!ymMatch) continue;
    if (!isNameMatched(parsed.sender, item, aliasRules)) continue;

    const ym = ymMatch[1];
    const group = monthlyGroups.get(ym);
    if (group) group.push(item);
    else monthlyGroups.set(ym, [item]);
  }

  const matchedMonthlyGroups: Array<{
    yearMonth: string;
    matchKind: DepositMatchKind;
    candidates: DepositCandidateMatch[];
  }> = [];

  monthlyGroups.forEach((group, yearMonth) => {
    if (group.length < 2) return;
    const sumFee = group.reduce((acc, item) => acc + Number(item.fee), 0);
    const batchMatchKind = resolveMatchKind(parsed.amount, sumFee);
    if (!batchMatchKind) return;

    const meta = MATCH_KIND_META[batchMatchKind];
    const batchCandidates: DepositCandidateMatch[] = group
      .map((item) => ({
        eventId: item.id,
        summary: item.summary,
        institution: item.organization,
        contactName: item.contactPerson,
        expectedFee: Number(item.fee),
        startDateTime: item.startDateTime,
        matchKind: batchMatchKind,
        nameMatched: true,
        score: meta.score + NAME_MATCH_BONUS,
        reason: `${meta.label}, 월별 합산 일괄(${yearMonth}, ${group.length}건), 입금자명 일치`,
      }))
      .sort((a, b) => String(a.startDateTime || "").localeCompare(String(b.startDateTime || "")));

    matchedMonthlyGroups.push({
      yearMonth,
      matchKind: batchMatchKind,
      candidates: batchCandidates,
    });
  });

  if (matchedMonthlyGroups.length === 1) {
    const batch = matchedMonthlyGroups[0];
    return {
      status: "matched",
      parsed,
      matched: batch.candidates[0],
      matchedLectures: batch.candidates,
      candidates: batch.candidates,
    };
  }

  if (matchedMonthlyGroups.length >= 2) {
    return {
      status: "ambiguous",
      parsed,
      candidates: matchedMonthlyGroups.flatMap((g) => g.candidates),
    };
  }

  if (candidates.length === 0) {
    return {
      status: "not_found",
      parsed,
      candidates: [],
    };
  }

  if (nameMatchedCandidates.length === 0) {
    return {
      status: "not_found",
      parsed,
      candidates,
    };
  }

  return {
    status: "ambiguous",
    parsed,
    candidates,
  };
}
