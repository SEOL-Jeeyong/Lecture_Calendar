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

  // 핵심 추출 항목 (docs/2. 강의일정의_핵심정보_추출방법.txt 기준 8대 항목 + 부가 관리 항목)
  lectureTopic?: string; // 강의 주제 (예: 개인정보보호, 도박예방, ICT진로 등)
  organization: string; // 1. 기관이름 (institution_name: 현민초등학교, 초월중학교 등)
  orgAddress: string; // 2. 기관주소 (institution_address: 도로명 주소 또는 지번 주소)
  lectureLocation: string; // 3. 강의장소 (venue: 후관 1층 시청각실, 2층 방송실, 강당 등)
  contactPerson: string; // 4. 담당자 이름 (contact_name: 교육 담당자 또는 담당 교사 성함)
  contactPhone1: string; // 5. 담당자 전화번호1 (contact_phone: 010 휴대전화 우선)
  contactPhone2: string; // 5-2. 담당자 전화번호2 (지역번호 유선전화 등)
  targetAgeOrGrade?: string; // 6. 강의대상연령/학년 (target_age_or_grade: 초등 5학년, 전교생 등)
  targetHeadcount?: string; // 7. 강의대상인원 (target_headcount: 64명, 1,137명 등)
  fee: number; // 8. 강사료 (fee: 숫자, 원 단위)
  visitLocation: string; // 방문장소 (예: 본관 3층 교무실 등)
  parking: string; // 주차 정보 (주차 가능 여부, 사전 등록 등)
  supplies: string; // 준비물
  notes: string; // 참고사항

  // 상태값
  isCompleted: boolean; // 강의 완료 여부
  isPaid: boolean; // 수납 완료 여부
  paidDate?: string; // 입금 확인(수납 완료) 날짜 (YYYY-MM-DD)

  // 교통 & 출발시간 관련 설정 (30분 전 도착 기준)
  hasTravelEvent?: boolean; // 이동/출발 일정 동시 기록 여부
  travelMinutes?: number; // 예상 이동 소요시간 (분 단위)
  departureTime?: string; // 계산된 권장 출발 일시 (ISO 형식)
  arrivalTargetTime?: string; // 강의 30분 전 도착 목표 일시 (ISO 형식)
  isTravelItem?: boolean; // 해당 아이템이 '출발/이동(회색)' 일정인지 여부
  relatedLectureId?: string; // 연결된 원본 강의 ID
  hasWakeupAlarm?: boolean; // 오전 10시 이전 출발 60분 전 기상 알람 적용 여부
  wakeupAlarmTime?: string; // 계산된 기상 알람 시각 (HH:mm)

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

// docs/2. 강의일정의_핵심정보_추출방법.txt 표준 8대 추출 항목 JSON 구조
export interface ExtractedLectureCoreInfo {
  institution_name: string | null; // 1. 기관이름 (예: 현민초등학교, 초월중학교)
  institution_address: string | null; // 2. 기관주소 (예: 경기도 화성시 동탄구 동탄신리천로3길 11)
  venue: string | null; // 3. 강의장소 (예: 후관 1층 시청각실, 2층 방송실, 강당)
  contact_name: string | null; // 4. 담당자 이름 (예: 김정서)
  contact_phone: string | null; // 5. 담당자 전화번호 (예: 010-4549-8885)
  target_age_or_grade: string | null; // 6. 강의대상연령/학년 (예: 초등 5학년, 전교생 등)
  target_headcount: string | null; // 7. 강의대상인원 (예: 64명, 1,137명)
  fee: string | null; // 8. 강사료 (예: 200,000원)
}
