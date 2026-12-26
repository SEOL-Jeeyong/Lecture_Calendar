import type {
  DepositCandidateMatch,
  DepositMatchKind,
  DepositMatchResult,
  ParsedDeposit,
} from "@/types/deposit";
import type { LectureItem } from "@/types/lecture";

// 엄격 매칭 원칙: 금액+입금자명이 모두 일치한 단일 후보만 자동 확정(합산 입금 등 단일 fee 불일치 시 오매칭 방지를 위해 not_found 보류)

// 원천징수 공제율 허용 오차(원)
const WITHHOLDING_TOLERANCE = 100;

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
const ORG_SUFFIX_REGEX = /(?:재무팀|산학협력단|문화의집|행정실|경리팀|회계팀|강사료|여비)+$/;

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

// 기관별 입금자명 별칭 규칙 평가 (일치: true, 배타 불일치: false, 미해당: null)
function matchInstitutionAlias(normalizedSender: string, item: LectureItem): boolean | null {
  const rawSummary = typeof item.summary === "string" ? item.summary : "";
  const rawOrg = typeof item.organization === "string" ? item.organization : "";
  const compactMeta = `${rawSummary.replace(/\s+/g, "")}${rawOrg.replace(/\s+/g, "")}`;

  const metaNorm = `${normalizeForMatch(rawSummary)}${normalizeForMatch(rawOrg)}`;
  const allNorm = `${metaNorm}${normalizeForMatch(item.rawDescription)}`;

  // 1) 구체 규칙 우선: 쉼센터 + 슈퍼비전 -> 한국지능정보원 (여성비전센터 오매칭 방지 배타 처리)
  if (allNorm.includes("쉼센터") && allNorm.includes("슈퍼비전")) {
    return normalizedSender.includes("한국지능정보원");
  }

  // 도박 / 도박예방 / 도박강의 -> 수원대학교산학협력단 / 수원대산학협력단 / 수원대
  if (metaNorm.includes("도박예방") || metaNorm.includes("도박강의") || metaNorm.includes("도박")) {
    if (
      normalizedSender.includes("수원대학교산학협력단") ||
      normalizedSender.includes("수원대산학협력단") ||
      normalizedSender.includes("수원대")
    ) {
      return true;
    }
  }

  // 쉼센터 / 레몬교실 / 레몬 / 멘토링 (슈퍼비전 미포함) -> 여성비전센터
  if (
    metaNorm.includes("쉼센터") ||
    metaNorm.includes("레몬교실") ||
    metaNorm.includes("레몬") ||
    metaNorm.includes("멘토링")
  ) {
    if (normalizedSender.includes("여성비전센터")) {
      return true;
    }
  }

  // 안산(교) -> 안산교육지원청 / 안산교육중등
  if (compactMeta.includes("안산(교)") && normalizedSender.includes("안산교육")) {
    return true;
  }

  // 화성(교) / 화성오산(교) -> 화성오산생교 / 화성오산교육 / 화성교육
  if (compactMeta.includes("화성(교)") || compactMeta.includes("화성오산(교)")) {
    if (
      normalizedSender.includes("화성오산생교") ||
      normalizedSender.includes("화성오산교육") ||
      normalizedSender.includes("화성교육")
    ) {
      return true;
    }
  }

  // 마약 / 마퇴 / 마약강의 -> 경기마약강사료 / 경기마약여비
  if (metaNorm.includes("마약강의") || metaNorm.includes("마약") || metaNorm.includes("마퇴")) {
    if (normalizedSender.includes("경기마약")) {
      return true;
    }
  }

  // 2) 일반 (교) 규칙: 지역명 2자 이상이 있으면 해당 지역명도 입금자명에 포함되어야 함
  if (/\(\s*교\s*\)/.test(rawSummary)) {
    const hasEduKeyword = EDU_SENDER_KEYWORDS.some((kw) => normalizedSender.includes(kw));
    if (hasEduKeyword) {
      const regionMatch = /(?:^|[^가-힣])([가-힣]{2,})\s*\(\s*교\s*\)/.exec(rawSummary);
      if (regionMatch && regionMatch[1]) {
        return normalizedSender.includes(regionMatch[1]);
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
function isNameMatched(sender: string, item: LectureItem): boolean {
  const normalizedSender = normalizeForMatch(sender);
  if (normalizedSender.length < 2) return false;

  // 기관별 별칭 규칙을 최우선 평가 (배타 불일치 시 즉시 false 반환)
  const aliasMatch = matchInstitutionAlias(normalizedSender, item);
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

  // 일반 본문(rawDescription)은 상투어 2글자 오매칭을 막기 위해 최소 3글자 이상 단방향 일치만 허용
  if (normalizedSender.length >= 3) {
    const normalizedDesc = normalizeForMatch(item.rawDescription);
    if (normalizedDesc.length >= 3 && normalizedDesc.includes(normalizedSender)) {
      return true;
    }
  }

  return false;
}

// 파싱된 입금 알림과 미수납 강의 목록 매칭
export function matchDepositToLectures(
  parsed: ParsedDeposit,
  lectures: LectureItem[]
): DepositMatchResult {
  if (!parsed || !parsed.isDeposit) {
    return {
      status: "ignored_non_deposit",
      parsed,
      candidates: [],
    };
  }

  const safeLectures = Array.isArray(lectures) ? lectures : [];
  const candidates: DepositCandidateMatch[] = [];

  for (let i = 0; i < safeLectures.length; i += 1) {
    const item = safeLectures[i];
    if (!item || !Boolean(item.isLecture)) continue;
    if (item.isPaid) continue;
    if (item.paidDate && item.paidDate.trim()) continue;

    const fee = Number(item.fee);
    if (!Number.isFinite(fee) || fee <= 0) continue;

    const matchKind = resolveMatchKind(parsed.amount, fee);
    if (!matchKind) continue;

    const nameMatched = isNameMatched(parsed.sender, item);
    const meta = MATCH_KIND_META[matchKind];
    const score = meta.score + (nameMatched ? NAME_MATCH_BONUS : 0);
    const reason = `${meta.label}, ${nameMatched ? "입금자명 일치" : "입금자명 미일치"}`;

    candidates.push({
      eventId: item.id,
      summary: item.summary,
      institution: item.organization,
      contactName: item.contactPerson,
      expectedFee: fee,
      startDateTime: item.startDateTime,
      matchKind,
      nameMatched,
      score,
      reason,
    });
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(a.startDateTime || "").localeCompare(String(b.startDateTime || ""));
  });

  if (candidates.length === 0) {
    return {
      status: "not_found",
      parsed,
      candidates: [],
    };
  }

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
