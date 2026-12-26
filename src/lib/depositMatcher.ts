import type {
  DepositCandidateMatch,
  DepositMatchKind,
  DepositMatchResult,
  ParsedDeposit,
} from "@/types/deposit";
import type { LectureItem } from "@/types/lecture";

// 원천징수 공제율 허용 오차(원)
const WITHHOLDING_TOLERANCE = 100;

// 금액 매칭 유형별 기본 점수 및 라벨
const MATCH_KIND_META: Record<DepositMatchKind, { score: number; label: string }> = {
  exact: { score: 100, label: "전액 일치" },
  net_3_3: { score: 90, label: "3.3% 원천징수 일치" },
  net_8_8: { score: 85, label: "8.8% 원천징수 일치" },
};

const NAME_MATCH_BONUS = 50;

// 입금자명·기관명·제목·담당자명 비교용 정규화
function normalizeForMatch(value?: string): string {
  if (typeof value !== "string") return "";
  return value
    .toLowerCase()
    .replace(/주식회사|유한회사|사단법인|재단법인|\(주\)|㈜|\(유\)|\(사\)|\(재\)/g, "")
    .replace(/[^가-힣a-z0-9]/g, "");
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

  // 기관명·제목·담당자명 및 본문의 명시 라벨 값은 2글자 이상 양방향 부분 일치 허용
  const labeledValues = extractLabeledValues(item.rawDescription);
  const primaryFields = [item.organization, item.summary, item.contactPerson, ...labeledValues];
  for (let i = 0; i < primaryFields.length; i += 1) {
    const normalizedField = normalizeForMatch(primaryFields[i]);
    if (
      normalizedField.length >= 2 &&
      (normalizedField.includes(normalizedSender) || normalizedSender.includes(normalizedField))
    ) {
      return true;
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

  if (candidates.length === 1) {
    return {
      status: "matched",
      parsed,
      matched: candidates[0],
      candidates,
    };
  }

  // 복수 후보 안전 규칙: 입금자명이 일치하는 후보가 정확히 1건일 때만 자동 확정
  const nameMatchedCandidates = candidates.filter((candidate) => candidate.nameMatched);
  if (nameMatchedCandidates.length === 1) {
    return {
      status: "matched",
      parsed,
      matched: nameMatchedCandidates[0],
      candidates,
    };
  }

  return {
    status: "ambiguous",
    parsed,
    candidates,
  };
}
