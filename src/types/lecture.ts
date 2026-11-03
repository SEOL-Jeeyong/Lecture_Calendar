// 강사 일정 및 수납 관리 데이터 타입 정의

export interface LectureItem {
  id: string; // 구글 캘린더 Event ID (또는 임시 생성 ID)
  summary: string; // 일정 제목 (예: [강의] OO초등학교 직업특강)
  startDateTime: string; // 강의 시작 일시 (ISO 형식: YYYY-MM-DDTHH:mm:ss)
  endDateTime: string; // 강의 종료 일시 (ISO 형식)
  rawLocation?: string; // 구글 캘린더 원본 장소 필드
  rawDescription?: string; // 구글 캘린더 원본 본문 필드

  // 구분: 강의 일정 여부 (true: 강의, false: 나머지 일반 일정)
  isLecture?: boolean;
  manualLectureOverride?: boolean; // 사용자가 수동으로 강의ON/OFF를 직접 지정했는지 여부 (최상위 우선순위)
  googleColorId?: string; // 구글 캘린더 원본 colorId (1~11)
  calendarDefaultBg?: string; // 구글 주 캘린더 기본 배경색 (#3f51b5 등)

  // 11개 핵심 관리 항목
  organization: string; // 1. 기관명
  orgAddress: string; // 2. 기관주소
  contactPerson: string; // 3. 담당자
  contactPhone1: string; // 4. 담당자연락처1
  contactPhone2: string; // 5. 담당자연락처2
  visitLocation: string; // 6. 방문장소 (예: 본관 3층 교무실 등)
  lectureLocation: string; // 7. 강의장소 (예: 5학년 2반 교실, 대강당 등)
  fee: number; // 8. 강사료 (숫자, 원 단위)
  parking: string; // 9. 주차 정보 (주차 가능 여부, 사전 등록 등)
  supplies: string; // 10. 준비물
  notes: string; // 11. 참고사항

  // 상태값
  isCompleted: boolean; // 강의 완료 여부
  isPaid: boolean; // 수납 완료 여부

  // 교통 & 출발시간 관련 설정 (30분 전 도착 기준)
  hasTravelEvent?: boolean; // 이동/출발 일정 동시 기록 여부
  travelMinutes?: number; // 예상 이동 소요시간 (분 단위)
  departureTime?: string; // 계산된 권장 출발 일시 (ISO 형식)
  arrivalTargetTime?: string; // 강의 30분 전 도착 목표 일시 (ISO 형식)
  isTravelItem?: boolean; // 해당 아이템이 '출발/이동(회색)' 일정인지 여부
  relatedLectureId?: string; // 연결된 원본 강의 ID

  // 10가지 가독성 색상 & 폰트 프리셋 ID
  colorPresetId?: string;

  updatedAt?: string; // 최종 수정 일시
}

// 캘린더 통계 요약 데이터
export interface MonthlyStats {
  totalFee: number; // 이번 달 총 예정 강사료
  paidFee: number; // 수납 완료 금액
  unpaidFee: number; // 미수납 금액
  totalCount: number; // 총 강의 건수
  completedCount: number; // 강의 완료 건수
  paidCount: number; // 수납 완료 건수
}
