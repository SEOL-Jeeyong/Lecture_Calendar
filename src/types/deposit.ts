// 우리은행 Android 앱 알림(MacroDroid → HTTP POST) 강사비 입금 웹훅 타입 및 상수 정의
//
// [LectureItem / Google Calendar 저장 계약 매핑]
// - LectureItem 실제 필드명(src/types/lecture.ts):
//   - id, summary, startDateTime, endDateTime, rawDescription
//   - isLecture, organization, contactPerson, fee, isPaid, paidDate(YYYY-MM-DD)
// - DepositCandidateMatch 매핑:
//   - eventId ← LectureItem.id
//   - institution ← LectureItem.organization
//   - contactName ← LectureItem.contactPerson
//   - expectedFee ← LectureItem.fee
// - Google Calendar 저장 규칙(src/lib/googleCalendar.ts):
//   - extendedProperties.private.lectureData 단일 값 1024자 제한(안전 마진 850자)
//   - formatLectureToPrivateProps()는 isPaid, paidDate, fee 등 핵심 필드를 JSON 최상단에 배치하고,
//     850자 초과 시 notes를 120자로 축소한 뒤에도 초과하면 notes/parking/supplies를 제거한다.

/** 웹훅 인증 시크릿 전달용 HTTP 요청 헤더 이름 */
export const DEPOSIT_WEBHOOK_HEADER = "x-deposit-secret" as const;

/** MacroDroid 등 Android 알림 전달 클라이언트에서 수신하는 HTTP POST 요청 본문 */
export interface DepositWebhookPayload {
  source?: string; // 알림 출처(예: 패키지명, 앱 이름)
  title?: string; // 알림 제목
  text: string; // 알림 본문 원문
  timestamp?: string; // 알림 수신 시각(ISO 문자열 또는 타임스탬프 문자열)
}

/** 우리은행 입금 알림 텍스트 파싱 결과 */
export interface ParsedDeposit {
  isDeposit: boolean; // 강사비 등 입금 알림 여부(출금·광고 등은 false)
  amount: number; // 입금 금액(원 단위)
  sender: string; // 입금자명(적요)
  depositDate: string; // 입금 일자(YYYY-MM-DD)
  rawText: string; // 파싱에 사용된 원본 텍스트
  ignoreReason?: string; // isDeposit=false일 때 무시 사유
}

/** 강사료(expectedFee) 대비 입금액 매칭 유형 */
export type DepositMatchKind = "exact" | "net_3_3" | "net_8_8";

/** 입금 내역과 매칭된 미수납 강의 일정 후보 */
export interface DepositCandidateMatch {
  eventId: string; // 구글 캘린더 Event ID (LectureItem.id)
  summary: string; // 일정 제목 (LectureItem.summary)
  institution?: string; // 기관명 (LectureItem.organization)
  contactName?: string; // 담당자명 (LectureItem.contactPerson)
  expectedFee: number; // 예정 강사료 (LectureItem.fee)
  startDateTime: string; // 강의 시작 일시 (LectureItem.startDateTime)
  matchKind: DepositMatchKind; // 금액 일치 유형(전액/3.3%/8.8% 공제)
  nameMatched: boolean; // 입금자명과 기관명·담당자명 일치 여부
  score: number; // 매칭 신뢰도 점수
  reason: string; // 매칭 판정 근거 요약
}

/** 입금 알림 매칭 처리 상태 */
export type DepositMatchStatus =
  | "matched"
  | "ambiguous"
  | "not_found"
  | "ignored_non_deposit";

/** 입금 알림 파싱 및 후보 일정 매칭 결과 */
export interface DepositMatchResult {
  status: DepositMatchStatus; // 최종 매칭 상태
  parsed: ParsedDeposit; // 파싱된 입금 알림 정보
  matched?: DepositCandidateMatch; // status="matched"일 때 확정된 단일(또는 일괄 대표) 후보
  matchedLectures?: DepositCandidateMatch[]; // 월별 합산 일괄 매칭(2건 이상) 시 확정된 전체 강의 목록
  candidates: DepositCandidateMatch[]; // 매칭 후보 목록(동점·복수 후보 확인용)
}

/** 입금 웹훅 HTTP 응답 본문 */
export interface DepositWebhookResponse {
  ok: boolean; // 요청 처리 성공 여부
  status: DepositMatchStatus; // 매칭 처리 상태
  updatedEventId?: string; // 수납 반영된 구글 캘린더 Event ID
  updatedEventIds?: string[]; // 월별 합산 일괄 수납 반영된 구글 캘린더 Event ID 목록
  updatedSummary?: string; // 수납 반영된 강의 일정 제목
  paidDate?: string; // 반영된 수납 완료일(YYYY-MM-DD)
  matchKind?: DepositMatchKind; // 적용된 금액 매칭 유형
  message: string; // 처리 결과 안내 메시지
  candidates?: DepositCandidateMatch[]; // 모호하거나 미확정일 때 참고용 후보 목록
  pendingQueued?: boolean; // [입금확인필요] 대기 큐 이벤트 신규 저장 여부
  pendingEventId?: string; // 저장(또는 기존 중복) 대기 큐 Google Calendar Event ID
  pendingSkippedDuplicate?: boolean; // 동일 dedupeKey 이벤트가 이미 있어 중복 생성을 건너뛰었는지 여부
  pendingSkippedFilter?: boolean; // 대기 큐 필터 규칙에 의해 저장을 건너뛰었는지 여부
}
