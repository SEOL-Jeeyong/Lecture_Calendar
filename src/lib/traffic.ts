// 강의 30분 전 도착 기준 교통 소요시간 및 출발시간 계산 엔진

import { LectureItem } from "@/types/lecture";

export const DEFAULT_ORIGIN_ADDRESS = "서울시청";
export const DEFAULT_TMAP_API_KEY = "";
export const TMAP_API_KEY_STORAGE_KEY = "user_tmap_api_key";
export const GEMINI_API_KEY_STORAGE_KEY = "user_gemini_api_key";

/**
 * 사용자가 입력/붙여넣기한 Gemini API 키에서 불필요한 공백, 따옴표, 환경변수 접두사나
 * 중복 붙여넣기된 문자열을 정제하여 순수 API 키만 반환하는 헬퍼
 * - 클래식 키: AIza... (39자)
 * - 최신 키: AQ.... (Google AI Studio 최신 토큰 포맷)
 */
export function normalizeGeminiApiKey(rawKey?: string | null): string {
  if (!rawKey) return "";
  let cleaned = rawKey
    .trim()
    .replace(/^GEMINI_API_KEY\s*=\s*/i, "")
    .replace(/^["']+|["']+$/g, "")
    .trim();

  // 1) 최신 Google AI Studio 키 패턴 (AQ. 로 시작)
  const aqMatch = cleaned.match(/AQ\.[0-9A-Za-z_.-]+/);
  if (aqMatch) {
    return aqMatch[0];
  }

  // 2) Google AI Studio 클래식 API 키 패턴(AIza로 시작하는 39자 토큰)
  const aizaMatch = cleaned.match(/AIza[0-9A-Za-z_-]{35}/);
  if (aizaMatch) {
    return aizaMatch[0];
  }

  return cleaned.replace(/\s+/g, "");
}

/**
 * T맵 (SK Open API) AppKey 유효성 검사
 * - 영숫자 및 특수기호 20~60자
 */
export function isValidTmapApiKey(key?: string | null): boolean {
  if (!key) return false;
  const trimmed = key.trim();
  return /^[A-Za-z0-9_-]{20,60}$/.test(trimmed);
}

/**
 * Google AI Studio Gemini API 키 유효성 검사
 */
export function isValidGeminiApiKey(key?: string | null): boolean {
  if (!key) return false;
  const cleaned = normalizeGeminiApiKey(key);
  // 1) 클래식 AIza... 형식 (39자)
  if (/^AIza[0-9A-Za-z_-]{35}$/.test(cleaned)) return true;
  // 2) 최신 AQ. ... 형식 (20자 이상)
  if (/^AQ\.[0-9A-Za-z_.-]{20,}$/.test(cleaned)) return true;
  // 3) 일반적인 유효 길이 (25자 이상 영숫자/특수문자 조합)
  return cleaned.length >= 30 && /^[A-Za-z0-9_.-]+$/.test(cleaned);
}

export interface ArrivalBufferRule {
  minMinutes: number; // 이동시간 시작(이상)
  maxMinutes: number | null; // 이동시간 끝(미만, null이면 무제한)
  bufferMinutes: number; // 강의 시작 몇 분 전 도착
}

// 이동시간 구간별 기본 도착 여유시간 규칙
export const DEFAULT_ARRIVAL_BUFFER_RULES: ArrivalBufferRule[] = [
  { minMinutes: 0, maxMinutes: 10, bufferMinutes: 20 },
  { minMinutes: 10, maxMinutes: 30, bufferMinutes: 30 },
  { minMinutes: 30, maxMinutes: 60, bufferMinutes: 40 },
  { minMinutes: 60, maxMinutes: 90, bufferMinutes: 50 },
  { minMinutes: 90, maxMinutes: 120, bufferMinutes: 60 },
  { minMinutes: 120, maxMinutes: 150, bufferMinutes: 70 },
  { minMinutes: 150, maxMinutes: null, bufferMinutes: 80 },
];

export const ARRIVAL_BUFFER_RULES_STORAGE_KEY = "user_arrival_buffer_rules";
export const AUTO_DELETE_PASSED_TRAVEL_STORAGE_KEY = "user_auto_delete_passed_travel";
export const TRAVEL_DELETE_CRITERION_STORAGE_KEY = "user_travel_delete_criterion"; // "start" (강의 시작시간 경과) | "end" (강의 종료시간 경과)
export const EARLY_DEPARTURE_ALARM_STORAGE_KEY = "user_early_departure_alarm"; // 오전 11시 이전 출발 60분 전 기상 알림 (기본값: true)
export const EARLY_DEPARTURE_THRESHOLD_HOUR = 11; // 오전 11시 이전 기준
export const EARLY_DEPARTURE_REMINDER_MINUTES = 60; // 기상 알림: 출발 60분 전

/**
 * 오전 출발(11시 이전) 60분 전 기상 알림 활성화 여부 조회 (기본값: true - 활성화)
 */
export function getSavedEarlyDepartureAlarm(): boolean {
  if (typeof window === "undefined") {
    return true;
  }
  try {
    const raw = localStorage.getItem(EARLY_DEPARTURE_ALARM_STORAGE_KEY);
    if (raw === null) return true; // 기본값: 활성화
    return raw === "true";
  } catch (e) {
    console.warn("기상 알림 설정 로드 실패:", e);
    return true;
  }
}

/**
 * 출발 시각이 오전 11시 이전(00:00 ~ 10:59)인지 판별하는 헬퍼
 */
export function isEarlyDepartureTime(
  startDateTime?: string | null,
  thresholdHour: number = EARLY_DEPARTURE_THRESHOLD_HOUR
): boolean {
  if (!startDateTime) return false;
  const timeStr = format24HourTime(startDateTime);
  if (!timeStr) return false;
  const [hourStr] = timeStr.split(":");
  const hour = parseInt(hourStr, 10);
  return !isNaN(hour) && hour < thresholdHour;
}

/**
 * 출발 시각 기준 N분(기본 60분) 전 기상 알람 시각 계산
 */
export function getWakeUpTime(
  departureTimeIso: string,
  reminderMinutes: number = EARLY_DEPARTURE_REMINDER_MINUTES
): { wakeUpIso: string; wakeUpTimeStr: string } | null {
  if (!departureTimeIso) return null;
  const depDate = parseKstDate(departureTimeIso);
  if (isNaN(depDate.getTime())) return null;
  const wakeUpDate = new Date(depDate.getTime() - reminderMinutes * 60 * 1000);
  const wakeUpIso = formatKstIsoString(wakeUpDate);
  const wakeUpTimeStr = format24HourTime(wakeUpIso);
  return { wakeUpIso, wakeUpTimeStr };
}

/**
 * 지난 강의 출발일정 자동 삭제 활성화 여부 조회 (기본값: true - 활성화)
 */
export function getSavedAutoDeletePassedTravel(): boolean {
  if (typeof window === "undefined") {
    return true;
  }
  try {
    const raw = localStorage.getItem(AUTO_DELETE_PASSED_TRAVEL_STORAGE_KEY);
    if (raw === null) return true; // 기본값: 자동 삭제 활성화
    return raw === "true";
  } catch (e) {
    console.warn("출발일정 자동 삭제 설정 로드 실패:", e);
    return true;
  }
}

/**
 * 지난 강의 출발일정 자동 삭제 기준 시점 조회 (기본값: "start" 강의 시작시간 경과 시)
 */
export function getSavedTravelDeleteCriterion(): "start" | "end" {
  if (typeof window === "undefined") {
    return "start";
  }
  try {
    const raw = localStorage.getItem(TRAVEL_DELETE_CRITERION_STORAGE_KEY);
    if (raw === "end") return "end";
    return "start";
  } catch (e) {
    console.warn("출발일정 삭제 기준 설정 로드 실패:", e);
    return "start";
  }
}

/**
 * 특정 강의 일정이 현재 시간 기준으로 지났는지 판별하는 헬퍼
 * - mode === "start": 강의 시작시간(startDateTime)이 현재 시각 이전인 경우 (기본값)
 * - mode === "end": 강의 종료시간(endDateTime)이 현재 시각 이전인 경우
 */
export function isLectureTimePassed(
  lecture: Partial<LectureItem> | null | undefined,
  now: Date = new Date(),
  mode: "start" | "end" = "start"
): boolean {
  if (!lecture) return false;
  const startDt = lecture.startDateTime ? parseKstDate(lecture.startDateTime) : null;
  const endDt = lecture.endDateTime ? parseKstDate(lecture.endDateTime) : null;

  if (mode === "end") {
    const target = endDt || startDt;
    if (!target || isNaN(target.getTime())) return false;
    return now.getTime() >= target.getTime();
  }

  // 기본값: 강의 시작 시간 경과 시
  const target = startDt || endDt;
  if (!target || isNaN(target.getTime())) return false;
  return now.getTime() >= target.getTime();
}

/**
 * 로컬스토리지에서 도착 여유시간 규칙 목록 로드
 */
export function getSavedArrivalBufferRules(): ArrivalBufferRule[] {
  if (typeof window === "undefined") {
    return DEFAULT_ARRIVAL_BUFFER_RULES;
  }
  try {
    const raw = localStorage.getItem(ARRIVAL_BUFFER_RULES_STORAGE_KEY);
    if (!raw) return DEFAULT_ARRIVAL_BUFFER_RULES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
  } catch (e) {
    console.warn("도착 여유시간 설정 로드 실패:", e);
  }
  return DEFAULT_ARRIVAL_BUFFER_RULES;
}

/**
 * 이동시간(분)에 해당하는 강의 전 도착 여유시간(분) 산출
 */
export function getArrivalBufferMinutes(
  travelMinutes: number,
  rules?: ArrivalBufferRule[]
): number {
  const m = Math.max(0, travelMinutes || 0);
  const activeRules = rules && rules.length > 0 ? rules : DEFAULT_ARRIVAL_BUFFER_RULES;

  for (const rule of activeRules) {
    const matchesMin = m >= rule.minMinutes;
    const matchesMax = rule.maxMinutes === null || m < rule.maxMinutes;
    if (matchesMin && matchesMax) {
      return rule.bufferMinutes;
    }
  }

  return activeRules[activeRules.length - 1]?.bufferMinutes || 30;
}

export interface TrafficCalculationResult {
  travelMinutes: number;
  arrivalTargetTime: string; // 강의 시작 N분 전
  departureTime: string; // 권장 출발 시간
  distanceKm: number;
  tollFee?: number;
  routeSummary?: string;
  arrivalBufferMinutes: number; // 적용된 도착 여유시간(분)
}

// 수도권 및 주요 시/군/구/읍/면/지구 지역명 목록 (제목에서 '도박예방화성 신동초' 처럼 붙어있는 지역명까지 추출)
export const REGION_KEYWORDS = [
  "화성", "동탄", "병점", "봉담", "향남", "남양", "송산", "마도", "팔탄", "정남", "우정", "장안",
  "수원", "영통", "권선", "팔달", "광교",
  "오산", "평택", "송탄", "안중", "청북", "팽성", "고덕",
  "용인", "기흥", "수지", "처인", "죽전", "보정",
  "성남", "분당", "판교", "수정", "중원", "위례",
  "안양", "동안", "만안", "평촌", "군포", "산본", "의왕", "과천",
  "안산", "단원", "상록", "시흥", "배곧", "정왕", "광명", "부천",
  "고양", "일산", "덕양", "파주", "문산", "운정", "교하", "금촌", "김포", "한강",
  "의정부", "양주", "옥정", "동두천", "포천", "연천",
  "남양주", "다산", "별내", "진접", "화도", "구리", "하남", "미사", "감일",
  "광주", "오포", "곤지암", "이천", "여주", "양평", "가평",
  "안성", "공도", "천안", "아산", "배방", "탕정", "청주", "대전", "세종", "춘천", "원주",
  "서울", "강남", "서초", "송파", "강동", "강서", "양천", "구로", "금천", "영등포", "동작", "관악",
  "마포", "서대문", "은평", "종로", "중구", "용산", "성동", "광진", "동대문", "중랑", "성북", "강북", "도봉", "노원",
  "인천", "송도", "청라", "부평", "계양", "남동", "연수", "미추홀", "서구", "중구", "강화", "영종",
];

/**
 * 경기남부 시/군 목록 (화성시 인접 및 한강 이남 경기남부 지자체)
 * - 사용자 지정 도착지 탐색 계층: 1순위 화성 -> 2순위 경기남부 -> 3순위 경기도 전체 -> 4순위 전국
 */
export const GYEONGGI_SOUTH_CITIES = [
  "오산", "수원", "용인", "평택", "안산", "군포", "의왕",
  "안양", "과천", "시흥", "광명", "성남", "이천", "안성",
  "하남", "광주", "여주", "양평", "부천"
];

/**
 * 경기도 및 주요 교육지원청 약칭((교)) 관할 지자체 매핑
 * - "(교)" = 교육청 또는 교육지원청 표기
 * - 예: "화성오산(교)" -> 화성시, 오산시를 통합 관할하는 교육지원청
 */
export const EDU_OFFICE_DISTRICT_MAP: Record<string, string[]> = {
  "화성오산": ["화성시", "오산시", "화성", "오산"],
  "안양과천": ["안양시", "과천시", "안양", "과천"],
  "군포의왕": ["군포시", "의왕시", "군포", "의왕"],
  "구리남양주": ["구리시", "남양주시", "구리", "남양주"],
  "광주하남": ["광주시", "하남시", "광주", "하남"],
  "동두천양주": ["동두천시", "양주시", "동두천", "양주"],
  "수원": ["수원시", "수원"],
  "용인": ["용인시", "용인"],
  "평택": ["평택시", "평택"],
  "안산": ["안산시", "안산"],
  "성남": ["성남시", "성남"],
  "부천": ["부천시", "부천"],
  "시흥": ["시흥시", "시흥"],
  "고양": ["고양시", "고양"],
  "파주": ["파주시", "파주"],
  "김포": ["김포시", "김포"],
  "의정부": ["의정부시", "의정부"],
  "광명": ["광명시", "광명"],
  "이천": ["이천시", "이천"],
  "안성": ["안성시", "안성"],
  "포천": ["포천시", "포천"],
  "양평": ["양평군", "양평"],
  "여주": ["여주시", "여주"],
  "연천": ["연천군", "연천"],
  "가평": ["가평군", "가평"],
};

/**
 * 텍스트에서 '(교)' 형태의 교육지원청 관할 지자체 목록 추출
 * - "(교)" = 교육청 또는 교육지원청
 * - 예: "화성오산(교) 오산고S" -> ["화성시", "오산시", "화성", "오산"]
 */
export function extractEduOfficeJurisdiction(text: string): string[] {
  if (!text) return [];
  const match = text.match(/([가-힣]+)\s*(?:\(교\)|교|교육지원청|교육청)/);
  if (match && match[1]) {
    const name = match[1].trim();
    if (EDU_OFFICE_DISTRICT_MAP[name]) {
      return EDU_OFFICE_DISTRICT_MAP[name];
    }
    return [`${name}시`, name];
  }
  return [];
}

/**
 * 텍스트(제목 등)에서 지역명 힌트를 추출
 * - "(교)" = 교육청 또는 교육지원청 표기 (예: "화성오산(교)" = 화성시+오산시 통합 관할 교육청)
 * - 관할 구역 내의 학교명 키워드를 분석하여 올바른 세부 지자체(화성 또는 오산) 도출
 * - 예: "화성오산(교) 오산고S" -> "오산"
 * - 예: "화성오산(교) 안화중" -> "화성"
 * - 예: "도박예방화성 신동초(3)" -> "화성"
 */
export function extractRegionHint(text: string): string {
  if (!text) return "";

  // 1. '(교)' = 교육청/교육지원청 표기 감지 (예: 화성오산(교), 안양과천(교) 등)
  const eduMatch = text.match(/([가-힣]+)\s*(?:\(교\)|교|교육지원청|교육청)/);
  if (eduMatch && eduMatch[1]) {
    const officeName = eduMatch[1].trim();
    const jurisdictions = EDU_OFFICE_DISTRICT_MAP[officeName] || [officeName];
    // '(교)' 교육청 표기를 제외한 나머지 본문/학교명에서 특정 지자체가 명시되어 있는지 확인
    const withoutOffice = text.replace(eduMatch[0], "");
    for (const dist of jurisdictions) {
      const pureDist = dist.replace(/시|군$/, "");
      const schoolPattern = new RegExp(`${pureDist}(?:고|중|초|대|유|어린이집|얼집|학교|교)?`);
      if (schoolPattern.test(withoutOffice)) {
        return pureDist;
      }
    }
    // 세부 학교명에 특정 지자체 언급이 없다면 통합 관할의 첫 번째 지자체 기본값
    return jurisdictions[0].replace(/시|군$/, "");
  }

  for (const region of REGION_KEYWORDS) {
    if (text.includes(region)) {
      return region;
    }
  }
  return "";
}

/**
 * 도로명 또는 지번 주소 형태의 '진짜 주소지'인지 판별
 * - 단순 기관명/학교명(예: "청림중학교", "동탄초등학교", "화성청림중학교", "경기남부스마트쉼센터")은 주소가 아니므로 false!
 * - 실내 장소(예: "본교 3층 강당", "시청각실", "4학년 2반 교실")도 false!
 * - 유효한 주소지 패턴:
 *   1) 시/도 및 시/군/구 + 도로명(로/길) 또는 행정/법정동(동/읍/면/리) + 건물/지번 번호
 *      (예: "화성시 동탄산척로 94", "경기도 화성시 산척동 730", "화성시 병점동 성호1차아파트", "수원시 영통구 봉영로 1744")
 *   2) 도로명 + 건물번호 (예: "동탄산척로 94", "동탄신동1길 11", "퇴계로27길 25")
 *   3) 동/읍/면/리 + 번지/지번 (예: "산척동 730", "병점동 382-1")
 */
export function isLikelyAddress(text: string): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  if (trimmed.length < 4) return false;

  // 1. 단독 학교/유치원/어린이집/센터/관공서 명칭만 있고 실제 도로명(로/길)이나 지번(동/리 + 숫자)이 없는 경우 절대 주소 아님!
  // 예: "청림중학교", "화성청림중학교", "수원고등학교", "경기남부 스마트쉼센터"
  const isPureOrgName =
    /^[가-힣A-Za-z0-9\s]+(?:초등학교|중학교|고등학교|대학교|학교|초교|중교|고교|유치원|어린이집|얼집|수련관|복지관|센터|도서관|문화원|연수원|진흥원)$/.test(
      trimmed
    ) &&
    !/(?:시|군|구)\s+[가-힣0-9\s]+(?:로|길|동|읍|면|리)/.test(trimmed) &&
    !/[가-힣0-9]+(?:로|길)\s+\d+/.test(trimmed) &&
    !/[가-힣0-9]+(?:동|읍|면|리)\s+\d+/.test(trimmed);

  if (isPureOrgName) {
    return false;
  }

  // 2. 실내 장소 단독인 경우 주소 아님
  if (
    /^(?:본교|당교)?\s*(?:\d+층|\d+[fF]|지하\s*\d+층)?\s*(?:시청각실|교실|강당|체육관|도서실|회의실|다목적실|상담실|세미나실|음악실|과학실)/.test(
      trimmed
    )
  ) {
    return false;
  }

  // 3. 시/도 또는 시/군/구 + 도로명/지번 패턴
  // 예: "경기도 화성시 동탄산척로 94", "화성시 병점구 병점동 382-1", "화성시 병점동 성호1차아파트"
  if (
    /(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주|[가-힣]+(?:시|군|구))\s+[가-힣0-9\s]+(?:로|길|동|읍|면|리|번지)/.test(
      trimmed
    )
  ) {
    return true;
  }

  // 4. 도로명 + 건물번호 형태 (예: "동탄산척로 94", "동탄신동1길 11", "세권로 208-1")
  if (/[가-힣0-9]+(?:로|길)\s+[0-9]+(?:-[0-9]+)?/.test(trimmed)) {
    return true;
  }

  // 5. 동/읍/면/리 + 번지/지번 형태 (예: "산척동 730", "병점동 382-1")
  if (/[가-힣0-9]+(?:동|읍|면|리)\s+[0-9]+(?:-[0-9]+)?(?:\s*번지)?/.test(trimmed)) {
    return true;
  }

  return false;
}

/**
 * 주소나 지역명 문자열에서 T맵 목적지 표시용 간단한 시/군/구 명칭(예: "화성시", "수원시", "서울 강남구") 추출
 * 예:
 * - "화성시 동탄신동1길 11" -> "화성시"
 * - "화성시 동탄구 신동" -> "화성시"
 * - "화성시 청계동" -> "화성시"
 * - "경기도 화성시 산척동 730" -> "화성시"
 * - "수원시 영통구 봉영로 1744" -> "수원시"
 * - "서울특별시 강남구 역삼동" -> "서울 강남구"
 * - "파주시 문산읍" -> "파주시"
 */
export function extractSimpleRegion(text?: string): string {
  if (!text) return "";
  const cleaned = text.replace(/^(대한민국|한국)\s*/, "").trim();

  // 1. 서울/부산/대구/인천/광주/대전/울산 광역자치단체 구 단위
  const seoulMatch = cleaned.match(/(?:서울|서울특별시)\s+([가-힣]+구)/);
  if (seoulMatch) {
    return `서울 ${seoulMatch[1]}`;
  }

  const metroMatch = cleaned.match(/(?:부산|대구|인천|광주|대전|울산|세종)(?:광역시|특별자치시)?\s+([가-힣]+(?:구|군))/);
  if (metroMatch) {
    return metroMatch[1];
  }

  // 2. 일반 시/군 단위 (예: "화성시", "수원시", "용인시", "파주시", "가평군")
  // 경기도, 충청북도 등 "도"로 끝나는 명칭 단독 매칭 방지
  const cityMatch = cleaned.match(/([가-힣]+(?:시|군))/);
  if (cityMatch) {
    const c = cityMatch[1];
    if (!c.endsWith("도")) {
      return c;
    }
  }

  // 3. 단독 구 (예: "분당구", "영통구", "기흥구", "강남구")
  const guMatch = cleaned.match(/([가-힣]+구)/);
  if (guMatch) {
    return guMatch[1];
  }

  return "";
}

// 지역 힌트 키워드(시/군/구/읍/면/지구)를 표준 지자체명(시/군/구)으로 변환하는 매핑 테이블
const REGION_HINT_TO_CITY_MAP: Record<string, string> = {
  화성: "화성시", 동탄: "화성시", 병점: "화성시", 봉담: "화성시", 향남: "화성시", 남양: "화성시", 송산: "화성시", 마도: "화성시", 팔탄: "화성시", 정남: "화성시", 우정: "화성시", 장안: "화성시",
  오산: "오산시",
  수원: "수원시", 영통: "수원시", 권선: "수원시", 팔달: "수원시", 광교: "수원시",
  평택: "평택시", 송탄: "평택시", 안중: "평택시", 청북: "평택시", 팽성: "평택시", 고덕: "평택시",
  용인: "용인시", 기흥: "용인시", 수지: "용인시", 처인: "용인시", 죽전: "용인시", 보정: "용인시",
  성남: "성남시", 분당: "성남시", 판교: "성남시", 수정: "성남시", 중원: "성남시", 위례: "성남시",
  안양: "안양시", 동안: "안양시", 만안: "안양시", 평촌: "안양시",
  군포: "군포시", 산본: "군포시",
  의왕: "의왕시",
  과천: "과천시",
  안산: "안산시", 단원: "안산시", 상록: "안산시",
  시흥: "시흥시", 배곧: "시흥시", 정왕: "시흥시",
  광명: "광명시",
  부천: "부천시",
  고양: "고양시", 일산: "고양시", 덕양: "고양시",
  파주: "파주시", 문산: "파주시", 운정: "파주시", 교하: "파주시", 금촌: "파주시",
  김포: "김포시", 한강: "김포시",
  의정부: "의정부시",
  양주: "양주시", 옥정: "양주시",
  동두천: "동두천시",
  포천: "포천시",
  연천: "연천군",
  남양주: "남양주시", 다산: "남양주시", 별내: "남양주시", 진접: "남양주시", 화도: "남양주시",
  구리: "구리시",
  하남: "하남시", 미사: "하남시", 감일: "하남시",
  광주: "광주시", 오포: "광주시", 곤지암: "광주시",
  이천: "이천시",
  여주: "여주시",
  양평: "양평군",
  가평: "가평군",
  안성: "안성시", 공도: "안성시",
  천안: "천안시",
  아산: "아산시", 배방: "아산시", 탕정: "아산시",
  청주: "청주시",
  대전: "대전",
  세종: "세종시",
  춘천: "춘천시",
  원주: "원주시",
  서울: "서울",
  인천: "인천", 송도: "인천", 청라: "인천", 부평: "인천", 계양: "인천", 남동: "인천", 연수: "인천", 미추홀: "인천", 강화: "인천", 영종: "인천",
};

/**
 * 강의 목적지 옆 괄호에 표시할 간단한 시/군/구 지역명(예: "오산시", "화성시") 도출
 * 1순위: T맵 경로/POI 조회로 확인된 실제 지역명 (tmapDestRegion)
 * 2순위: 일정의 기관주소(orgAddress) 또는 위치(rawLocation)에서 추출한 시/군/구
 * 3순위: 제목 또는 기관명에 포함된 지역 힌트(예: "화성오산(교) 오산고S", "오산고등학교" -> "오산시")
 */
export function resolveDestinationRegionLabel(
  item?: Partial<LectureItem> | null,
  tmapDestRegion?: string
): string {
  if (tmapDestRegion && tmapDestRegion.trim()) {
    return extractSimpleRegion(tmapDestRegion) || tmapDestRegion.trim();
  }
  if (!item) return "";

  const fromAddr = extractSimpleRegion(item.orgAddress || item.rawLocation || "");
  if (fromAddr) return fromAddr;

  const combinedText = `${item.summary || ""} ${item.organization || ""}`.trim();
  const hint = extractRegionHint(combinedText);
  if (hint) {
    if (REGION_HINT_TO_CITY_MAP[hint]) {
      return REGION_HINT_TO_CITY_MAP[hint];
    }
    if (hint.endsWith("구") || hint.endsWith("시") || hint.endsWith("군")) {
      return hint;
    }
  }

  return "";
}

/**
 * 주소/위치 필드에서 진짜 주소지(도로명/지번 주소)만 검증 및 정제하는 함수
 * - 진짜 주소지가 아닌 경우(단순 기관명, 학교명, 실내 강의장소, 깨진 문장 조각 등)는 빈 문자열("")을 반환합니다.
 */
export function sanitizeAddressField(
  rawAddr?: string,
  lectureLocation?: string,
  visitLocation?: string
): string {
  const text = (rawAddr || "").trim();
  if (!text) return "";

  // 1. 조사('를 ', '을 ', '은 ', '는 ', '이 ', '가 ' 등)로 시작하는 깨진 문장 조각인 경우 제외
  if (/^(를|을|은|는|이|가|에|에서|으로|로|과|와|도)\s+/.test(text)) {
    return "";
  }

  // 2. 서술어/연결어미(', 하고', '하고,', '있고', '없고', '입니다' 등)가 포함된 문장 형태인 경우 제외
  if (
    /(하고\s*,?$|있고|없고|넓음|좁음|책상|준비해|부탁|진행함|합니다|입니다)/.test(text) ||
    KOREAN_PREDICATE_ENDING_REGEX.test(text) ||
    text.includes("하려고") ||
    text.includes("개발하")
  ) {
    return "";
  }

  // 3. 진짜 도로명 또는 지번 주소인지 엄격 검증
  // 단독 기관명("청림중학교")이나 실내 장소("3층 강당") 등 진짜 주소지가 아니면 입력 금지!
  if (!isLikelyAddress(text)) {
    // 텍스트 내부에 포함된 도로명/지번 주소 패턴이 있는지 확인하여 주소 부분만 추출 시도
    // 예: "경기도 화성시 동탄산척로 94 (청림중학교)" -> "경기도 화성시 동탄산척로 94"
    const addrMatch = text.match(
      /((?:(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)(?:특별시|광역시|특별자치시|도|특별자치도)?\s+)?[가-힣]+(?:시|군|구)?\s+[가-힣\s\d,()~-]+(?:로|길|동|읍|면|리)\s*[\d-]+(?:\s*번지)?(?:\s*\([^)]*(?:동|리|로|길)\))?)/
    );
    if (addrMatch && isLikelyAddress(addrMatch[1].trim())) {
      return addrMatch[1].trim();
    }
    return "";
  }

  return text;
}

/**
 * 한국어 연결어미/서술어/용언 활용형 정규식 (학교명 및 기관명 오인 방지용)
 * - 연결어미: ~고, ~며, ~면서, ~서, ~고서
 * - 간접인용/서술어미: ~다고, ~ㄴ다고, ~는다고, ~은다고, ~냐고, ~라고, ~자고, ~려고, ~으려고, ~더라고, ~대고, ~다며, ~라며
 * - 용언 활용형: 겪고, 듣고, 먹고, 쉬고, 치고, 타고, 놀고, 살고, 품고, 닫고, 열고, 맡고, 찾고, 믿고, 풀고, 팔고 등
 */
export const KOREAN_PREDICATE_ENDING_REGEX =
  /(?:다고|ㄴ다고|는다고|은다고|냐고|라고|이라도|자고|려고|으려고|고자|더라고|대고|다며|라며|하고|되고|있고|없고|받고|주고|두고|보고|모시고|높이고|보이고|알리고|살리고|돌리고|열리고|배우고|만들고|끝나고|마치고|바꾸고|나누고|다루고|지키고|남기고|올리고|내리고|걸리고|늘리고|줄이고|챙기고|즐기고|서술하고|개발하고|개발하려고|제작하려고|구현하려고|적용하려고|설명하려고|안내하려고|겪고|듣고|먹고|쉬고|치고|타고|놀고|살고|품고|닫고|열고|맡고|찾고|믿고|풀고|팔고|쫓고|잡고|놓고|뽑고|돕고|씻고|벗고|웃고|울고|밝고|맑고|젊고|높고|낮고|넓고|좁고|깊고|얕고|길고|짧고|좋고|싫고|쉽고|어렵고|맞고|크고|작고|붉고|푸르고|노랗고|하얗고|까맣고|파랗고|그렇고|이렇고|저렇고|어떻고|가고|오고|쓰고|끄고|켜고|빼고|넣고|따고|차고|내고|대고|서고|자고|기고|막고|잊고|끌고|늙고|옳고|잃고|끊고|끓고|남기고|돌리고|날리고|올리고|내리고|부르고|마르고|빠르고|다르고|고르고|모르고|바르고|지르고|누르고|마시고|넘치고|그치고|비치고|숨기고|생기고|즐기고|섬기고|맡기고|느끼고|아끼고|흘리고|걸리고|떠나고|만나고|지나고|변하고|일어나고|태어나고|자라고|바라고|모이고|줄이고|늘리고|뵙고|씻고|일하고|공부하고)$/;

/**
 * 학교/유치원 약칭(초/중/고/대/유)으로 오인하면 안 되는 일반 명사·서술어 목록
 */
export const NON_SCHOOL_ABBR_WORDS = new Set([
  // '초'로 끝나는 일반 명사
  "최초", "기초", "원초", "당초", "애초", "약초", "잡초", "화초", "건초", "향초", "양초", "식초", "감초", "단초", "연초", "월초", "일초", "태초", "말초", "변초",
  // '중'으로 끝나는 일반 명사/상태어
  "도중", "진행중", "수업중", "강의중", "연수중", "교육중", "회의중", "운전중", "이동중", "근무중", "상담중", "준비중", "작성중", "검토중", "확인중", "대기중", "모집중", "접수중",
  "식사중", "수면중", "휴식중", "치료중", "검사중", "수술중", "입원중", "외출중",
  "집중", "존중", "비중", "다중", "가중", "체중", "열중", "정중", "소중", "일과중", "오전중", "오후중", "금일중", "평일중", "주말중", "연중", "대중", "공중", "산중", "수중", "주중",
  // '고'로 끝나는 일반 명사/연결어미/용언
  "참고", "비고", "보고", "공고", "경고", "광고", "원고", "재고", "창고", "금고", "차고", "문고", "사고", "연고", "선고", "최고", "예고", "신고", "권고", "통고", "해고", "출고", "입고", "잔고", "국고",
  "그리고", "하고", "라고", "있고", "없고", "받고", "주고", "모시고", "높이고", "마치고", "끝나고", "바꾸고", "나누고", "다루고",
  "겪고", "듣고", "먹고", "쉬고", "치고", "타고", "놀고", "살고", "품고", "닫고", "열고", "맡고", "찾고", "믿고", "풀고", "팔고", "잡고", "놓고",
  "끝난다고", "한다고", "간다고", "온다고", "본다고", "된다고", "있다고", "없다고", "알린다고", "만난다고", "준다고", "받는다고",
  "하려고", "으려고", "개발하려고", "만들려고", "배우려고", "보려고", "가려고", "오려고", "살려고", "알려고", "모으려고", "끝내려고", "마치려고", "전달하려고", "진행하려고", "참석하려고", "방문하려고", "제작하려고", "구현하려고", "적용하려고", "설명하려고", "안내하려고",
  "가고", "오고", "알고", "살고", "놀고", "팔고", "풀고", "듣고", "묻고", "믿고", "닫고", "열고", "먹고", "쉬고", "쓰고", "보고", "두고", "끄고", "켜고", "빼고", "넣고", "따고", "차고", "타고", "내고", "대고",
  "매니저라고", "담당자라고", "선생님이라고", "교사라고", "강사라고",
  // 허위 생성된 어미+등학교 형태
  "쓰고등학교", "보고등학교", "풀고등학교", "놀고등학교", "듣고등학교", "먹고등학교", "쉬고등학교", "겪고등학교", "끝난다고등학교", "개발하려고등학교",
  // '대'로 끝나는 일반 명사
  "최대", "상대", "절대", "현대", "세대", "시대", "기대", "초대", "확대", "우대", "반대", "무대", "지대", "부대", "대대", "중대", "소대",
  "시간대", "연령대", "가격대", "비대", "토대", "일대", "양대", "응대", "접대", "임대", "군대", "구조대", "수사대", "기동대", "소방대", "경비대", "수비대", "선발대", "원정대", "탐험대", "특공대", "해병대",
  // '유'로 끝나는 일반 명사
  "이유", "사유", "자유", "공유", "소유", "보유", "경유", "권유", "치유", "비유", "여유", "고유", "특유", "향유", "점유", "원유", "석유", "등유", "휘발유", "식용유", "우유", "두유", "분유", "연유", "섬유", "부유",
  // 의료/건강/비기관명 키워드
  "진료", "검사", "뇌파검사", "수술", "시술", "치료", "입원", "퇴원", "외래", "건강검진", "혈관종", "약국", "병원",
]);

/**
 * 단어가 한국어 서술어, 연결어미, 간접인용어미 또는 비학교 일반명사인지 판별
 */
export function isKoreanPredicateOrEnding(word: string): boolean {
  if (!word) return false;
  const w = word.trim();
  if (w.length < 2) return true;

  // 1. 간접인용/서술/연결 어미 패턴 (~다고, ~ㄴ다고, ~는다고, ~은다고, ~냐고, ~라고, ~자고, ~려고, ~으려고, ~더라고, ~대고, ~라며, ~다며)
  if (/(?:다고|ㄴ다고|는다고|은다고|냐고|더라고|대고|자고|려고|으려고|고자|라며|다며)$/.test(w)) {
    return true;
  }

  // 2. 대표적인 용언 활용형/서술어 및 연결어미 패턴
  if (KOREAN_PREDICATE_ENDING_REGEX.test(w)) {
    return true;
  }

  // 3. 비학교 단어 세트 포함 여부
  if (NON_SCHOOL_ABBR_WORDS.has(w)) {
    return true;
  }

  // 4. 허위 생성된 어미+등학교 형태 (예: '쓰고등학교', '보고등학교', '풀고등학교', '겪고등학교', '끝난다고등학교', '하려고등학교')
  if (
    /(?:다고|ㄴ다고|는다고|은다고|냐고|려고|으려고|고자|더라고|대고|자고|하고|되고|있고|없고|받고|주고|두고|보고|모시고|높이고|겪고|듣고|먹고|쉬고|쓰고|끄고|켜고|빼고|넣고|따고|차고|내고|대고|치고|타고|놀고|살고|품고|닫고|열고|맡고|찾고|믿고|풀고|팔고|잡고|놓고|웃고|울고|밝고|맑고|좋고|싫고|쉽고|맞고|크고|작고|남기고|돌리고|만들고|배우고|바꾸고)등학교$/.test(
      w
    )
  ) {
    return true;
  }

  // 5. 어미/용언 접두어 기반 일반화 차단: '고'로 끝나는 어미에 '등학교'가 결합된 가상 학교명 차단
  if (w.endsWith("등학교")) {
    const stem = w.slice(0, -3);
    if (stem.endsWith("고") && (NON_SCHOOL_ABBR_WORDS.has(stem) || KOREAN_PREDICATE_ENDING_REGEX.test(stem))) {
      return true;
    }
  }

  return false;
}

/**
 * 학교/유치원/어린이집 약칭을 정식 명칭으로 확장
 * - 의정부여고 / 의정부여중 / 서울여대 -> 의정부여자고등학교 / 의정부여자중학교 / 서울여자대학교
 * - 수달초 / 수달초교 -> 수달초등학교
 * - 미산중 / 미산중교 -> 미산중학교
 * - 오동고 / 오동고교 -> 오동고등학교
 * - 영산대 -> 영산대학교
 * - 오미유 -> 오미유치원
 * - OO얼집 -> OO어린이집
 */
export function expandSchoolAbbreviation(name: string): string {
  if (!name) return "";
  const trimmed = name.trim();
  if (!trimmed) return "";

  // 이미 허위 생성된 고등학교 명칭인 경우(예: '쓰고등학교', '보고등학교', '풀고등학교', '겪고등학교', '끝난다고등학교') 정제
  if (
    /(?:다고|ㄴ다고|는다고|은다고|냐고|려고|으려고|고자|더라고|대고|자고|하고|되고|있고|없고|받고|주고|두고|보고|모시고|높이고|겪고|듣고|먹고|쉬고|쓰고|끄고|켜고|빼고|넣고|따고|차고|내고|대고|치고|타고|놀고|살고|품고|닫고|열고|맡고|찾고|믿고|풀고|팔고|잡고|놓고|웃고|울고|밝고|맑고|좋고|싫고|쉽고|맞고|크고|작고|남기고|돌리고|만들고|배우고|바꾸고)등학교$/.test(
      trimmed
    )
  ) {
    return "";
  }

  // 어미/용언 접두어 기반 일반화 차단
  if (trimmed.endsWith("등학교")) {
    const stem = trimmed.slice(0, -3);
    if (stem.endsWith("고") && (isKoreanPredicateOrEnding(stem) || NON_SCHOOL_ABBR_WORDS.has(stem) || KOREAN_PREDICATE_ENDING_REGEX.test(stem))) {
      return "";
    }
  }

  const parts = trimmed.split(/\s+/);
  let lastWord = parts[parts.length - 1];
  const prefix = parts.length > 1 ? parts.slice(0, -1).join(" ") + " " : "";

  // 끝에 붙은 영문 접미사나 식별 기호(예: '오산고S'의 'S', '반송중A'의 'A') 분리 검토
  const suffixMatch = lastWord.match(/^([가-힣]{2,4})(?:[a-zA-Z]|\d+)$/);
  if (
    suffixMatch &&
    (suffixMatch[1].endsWith("초") ||
      suffixMatch[1].endsWith("중") ||
      suffixMatch[1].endsWith("고") ||
      suffixMatch[1].endsWith("대") ||
      suffixMatch[1].endsWith("유"))
  ) {
    lastWord = suffixMatch[1];
  }

  if (
    lastWord.length < 2 ||
    isKoreanPredicateOrEnding(lastWord) ||
    NON_SCHOOL_ABBR_WORDS.has(lastWord) ||
    KOREAN_PREDICATE_ENDING_REGEX.test(lastWord) ||
    /(?:다고|ㄴ다고|는다고|은다고|냐고|더라고|대고|자고|려고|으려고|고자|라고|하고|되고|있고|없고|받고|주고|모시고|높이고)$/.test(
      lastWord
    )
  ) {
    return trimmed;
  }

  // 1. 2글자 이상의 명확한 학교 접미사 우선 확장 (예: 의정부여고 -> 의정부여자고등학교, 오동고교 -> 오동고등학교)
  if (/^[가-힣A-Za-z0-9]+여중(?:교|학교)?$/.test(lastWord) && !lastWord.endsWith("여자중학교")) {
    return `${prefix}${lastWord.replace(/여중(?:교|학교)?$/, "여자중학교")}`;
  }
  if (/^[가-힣A-Za-z0-9]+여고(?:교|등학교)?$/.test(lastWord) && !lastWord.endsWith("여자고등학교")) {
    return `${prefix}${lastWord.replace(/여고(?:교|등학교)?$/, "여자고등학교")}`;
  }
  if (/^[가-힣A-Za-z0-9]+여대(?:학교)?$/.test(lastWord) && !lastWord.endsWith("여자대학교")) {
    return `${prefix}${lastWord.replace(/여대(?:학교)?$/, "여자대학교")}`;
  }
  if (/^[가-힣A-Za-z0-9]*얼집$/.test(lastWord)) {
    return `${prefix}${lastWord.replace(/얼집$/, "어린이집")}`;
  }
  if (/^[가-힣A-Za-z0-9]+초교$/.test(lastWord)) {
    return `${prefix}${lastWord.replace(/초교$/, "초등학교")}`;
  }
  if (/^[가-힣A-Za-z0-9]+중교$/.test(lastWord)) {
    return `${prefix}${lastWord.replace(/중교$/, "중학교")}`;
  }
  if (/^[가-힣A-Za-z0-9]+고교$/.test(lastWord)) {
    return `${prefix}${lastWord.replace(/고교$/, "고등학교")}`;
  }

  // 2. 단독 1글자 약칭(초/중/고/대/유)은 보통 2~4글자 고유명사이며(예: 휘문고, 경기고, 서울여대),
  // 5글자 이상인 단어(예: '개발하려고', '이해하고')는 학교 약칭이 아닌 서술어이므로 확장 제외
  const isTooLongForShortAbbr =
    lastWord.length >= 5 &&
    (lastWord.endsWith("고") ||
      lastWord.endsWith("초") ||
      lastWord.endsWith("중") ||
      lastWord.endsWith("대") ||
      lastWord.endsWith("유")) &&
    !/(?:초등학교|중학교|고등학교|대학교|유치원|어린이집)$/.test(lastWord);

  if (isTooLongForShortAbbr) {
    return trimmed;
  }

  // 단독 1글자 접미사(초/중/고/대/유) 확장:
  // 동사/형용사/연결어미('겪고', '끝난다고', '듣고', '놀고' 등)는 절대 확장 금지!
  if (/^[가-힣A-Za-z0-9]+초$/.test(lastWord) && !lastWord.endsWith("초등학교")) {
    if (!isKoreanPredicateOrEnding(lastWord)) {
      return `${prefix}${lastWord}등학교`;
    }
  }
  if (/^[가-힣A-Za-z0-9]+중$/.test(lastWord) && !lastWord.endsWith("중학교")) {
    if (!isKoreanPredicateOrEnding(lastWord)) {
      return `${prefix}${lastWord}학교`;
    }
  }
  if (/^[가-힣A-Za-z0-9]+고$/.test(lastWord) && !lastWord.endsWith("고등학교")) {
    if (!isKoreanPredicateOrEnding(lastWord)) {
      return `${prefix}${lastWord}등학교`;
    }
  }
  if (/^[가-힣A-Za-z0-9]+대$/.test(lastWord) && !lastWord.endsWith("대학교")) {
    if (!isKoreanPredicateOrEnding(lastWord)) {
      return `${prefix}${lastWord}학교`;
    }
  }
  if (/^[가-힣A-Za-z0-9]+유$/.test(lastWord) && !lastWord.endsWith("유치원")) {
    if (!isKoreanPredicateOrEnding(lastWord)) {
      return `${prefix}${lastWord}치원`;
    }
  }

  return trimmed;
}

/**
 * 사용자가 단축해서 사용하는 장소 명칭 매핑
 */
export const SHORT_LOCATION_MAP: Record<string, string> = {
  "아청센터": "화성시 마인드스탭센터",
  "아청": "화성시 마인드스탭센터",
  "쉼센터": "경기남부 스마트쉼센터",
  "스마트쉼센터": "경기남부 스마트쉼센터",
  "잉글루 관악구 인헌 캠퍼스": "YBM 잉글루 관악인헌캠퍼스",
  "잉글루 관악구 인헌캠퍼스": "YBM 잉글루 관악인헌캠퍼스",
  "잉글루 인헌캠퍼스": "YBM 잉글루 관악인헌캠퍼스",
  "잉글루 인헌 캠퍼스": "YBM 잉글루 관악인헌캠퍼스",
  "잉글루 관악인헌캠퍼스": "YBM 잉글루 관악인헌캠퍼스",
  "관악인헌캠퍼스": "YBM 잉글루 관악인헌캠퍼스",
};

/**
 * 단축 장소명 및 학교/유치원 약칭을 정식 명칭으로 변환 (매핑이 없으면 원본 반환)
 */
export function resolveShortLocationName(name: string): string {
  if (!name) return "";
  const trimmed = name.trim();
  if (SHORT_LOCATION_MAP[trimmed]) {
    return SHORT_LOCATION_MAP[trimmed];
  }
  for (const [shortKey, fullVal] of Object.entries(SHORT_LOCATION_MAP)) {
    if (trimmed.includes(shortKey) && !trimmed.includes(fullVal)) {
      return trimmed.replace(new RegExp(shortKey, "g"), fullVal);
    }
  }
  return expandSchoolAbbreviation(trimmed);
}

/**
 * 일정 또는 텍스트가 '아청센터'(아동·청소년 센터 등) 관련인지 확인
 */
export function isAcheongCenter(target?: Partial<LectureItem> | string): boolean {
  if (!target) return false;
  const text =
    typeof target === "string"
      ? target
      : `${target.summary || ""} ${target.organization || ""} ${target.lectureLocation || ""} ${target.visitLocation || ""} ${target.rawLocation || ""} ${target.notes || ""}`;
  return /아청|아동\s*청소년|마인드스탭/i.test(text);
}

/**
 * 일정 정보(기관주소, 기관명, 장소, 일정 제목)에서 목적지(도착지) 검색어를 추출
 * [도착지 결정 대원칙]
 * 1. 기관명/기관주소가 도착지이다.
 * 2. 기관주소가 있다면 기관명보다 무조건 우선(1순위)이다.
 * 3. 주소와 기관명이 모두 없을 때만 제목에서 학교/기관명 패턴을 추출한다 (단독 과목명은 제외).
 */
export function extractDestinationQuery(item: Partial<LectureItem>): string {
  const rawSummary = (item.summary || "").trim();
  const summary = rawSummary
    .replace(/^\[[^\]]+\]\s*/, "")
    .replace(/^\([^)]+\)\s*/, "")
    .replace(/\(\d+\)\s*$/, "") // 끝의 (3) 같은 학년/회차 표시 제거
    .trim();

  // 1. [최우선] 유효 기관주소(orgAddress, rawLocation) 확인
  const cleanOrgAddr = sanitizeAddressField(item.orgAddress, item.lectureLocation, item.visitLocation);
  const cleanRawLoc = sanitizeAddressField(item.rawLocation, item.lectureLocation, item.visitLocation);
  
  // 기관주소가 존재한다면 기관명보다 무조건 최우선 반환
  if (cleanOrgAddr) {
    return cleanOrgAddr;
  }
  if (cleanRawLoc && isLikelyAddress(cleanRawLoc)) {
    return cleanRawLoc;
  }

  // 제목에 포함된 지역명 힌트 추출 (예: "도박예방화성 신동초(3)" -> "화성")
  const regionHint = extractRegionHint(summary);

  // 2. [2순위] 기관명(organization) 확인 ('2개기관', '2개 기관', '교육기관' 등 수량·보통명사는 목적지에서 제외)
  if (item.organization && item.organization.trim()) {
    const org = item.organization.trim();
    const compactOrg = org.replace(/\s+/g, "");
    const isCountOrGenericOrg =
      /^\d+\s*(?:개|곳|군데|개교|개소)/.test(org) ||
      /기관$/.test(compactOrg) ||
      isKoreanPredicateOrEnding(org);
    if (!isCountOrGenericOrg) {
      const resolvedOrg = resolveShortLocationName(org);
      // 기관명에 이미 시/군/구 명칭(예: 오산고등학교의 '오산', 수원고의 '수원')이 포함되어 있다면 다른 지역힌트를 억지로 덧붙이지 않음
      const hasAnyRegion = REGION_KEYWORDS.some((r) => resolvedOrg.includes(r));
      if (regionHint && !resolvedOrg.includes(regionHint) && !hasAnyRegion) {
        return `${regionHint} ${resolvedOrg}`;
      }
      return resolvedOrg;
    }
  }

  // 3. [3순위] 단축 장소명(쉼센터, 아청센터 등) 매핑 확인
  if (SHORT_LOCATION_MAP[summary]) {
    return SHORT_LOCATION_MAP[summary];
  }
  for (const [shortKey, fullVal] of Object.entries(SHORT_LOCATION_MAP)) {
    if (summary.includes(shortKey) && !summary.includes(fullVal)) {
      return summary.replace(new RegExp(shortKey, "g"), fullVal);
    }
  }

  if (!summary) return "";

  // 4. [4순위] 제목 전체에서 학교/유치원/어린이집/기관 접미사 패턴 추출
  const instRegex =
    /([가-힣A-Za-z0-9]+(?:초등학교|중학교|고등학교|대학교|학교|교육지원청|교육청|수련관|복지관|센터|도서관|시청|구청|군청|면사무소|주민센터|문화원|연수원|진흥원|공단|공사|병원|유치원|어린이집|얼집|초교|중교|고교|초|중|고|대|유))(?:\s|$|\(|[^가-힣])/g;
  const instMatches = Array.from(summary.matchAll(instRegex));
  for (const instMatch of instMatches) {
    if (instMatch && instMatch[1]) {
      let schoolOrInst = instMatch[1]
        .replace(/^(도박예방|부모교육|학부모교육|학부모|교원연수|교사연수|특강|강의|교육|연수|캠프|MBTI|진로|성교육|폭력예방|중독예방|디지털|스마트폰)+/i, "")
        .trim();

      if (!schoolOrInst) {
        continue;
      }

      if (NON_SCHOOL_ABBR_WORDS.has(schoolOrInst)) {
        continue;
      }

      // 단순 과목명/주제명인 경우(예: '도박예방', '자살예방', '개인정보') 기관명으로 오인하지 않도록 방어
      if (/^(도박|예방|치유|교육|연수|특강|강의|개인정보|자살예방|성교육|진로|중독)$/.test(schoolOrInst)) {
        continue;
      }

      const expanded = expandSchoolAbbreviation(schoolOrInst);

      // 만약 expanded에 이미 시/군/구 명칭(오산고등학교의 '오산' 등)이 포함되어 있다면 다른 지역힌트를 억지로 덧붙이지 않음
      const hasAnyRegion = REGION_KEYWORDS.some((r) => expanded.includes(r));
      if (regionHint && !expanded.includes(regionHint) && !hasAnyRegion) {
        return `${regionHint} ${expanded}`;
      }
      return expanded;
    }
  }

  // 주소/기관명/학교·기관 패턴이 전혀 없으면 억지로 첫 단어나 과목명을 목적지로 추정하지 않고 빈 문자열 반환
  return "";
}

/**
 * 일시 문자열을 한국 표준시(KST, UTC+9) 기준으로 안전하게 Date 객체로 파싱하는 헬퍼
 * - 타임존 오프셋(Z 또는 ±HH:MM)이 없는 로컬 ISO 문자열("2026-11-04T07:41:00")은
 *   서버(UTC) 환경에서도 한국 시간(+09:00)으로 해석되도록 보정합니다.
 */
export function parseKstDate(isoStr?: string | Date | null): Date {
  if (!isoStr) return new Date(NaN);
  if (isoStr instanceof Date) return isoStr;
  const trimmed = String(isoStr).trim();
  if (!trimmed) return new Date(NaN);

  // YYYY-MM-DDTHH:mm(:ss.sss) 형태인데 끝에 Z나 +09:00 같은 타임존 오프셋이 없는 경우 +09:00 부착
  if (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(trimmed)
  ) {
    return new Date(`${trimmed}+09:00`);
  }
  // YYYY-MM-DD 단독 날짜인 경우 한국 시간 자정으로 파싱
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return new Date(`${trimmed}T00:00:00+09:00`);
  }

  return new Date(trimmed);
}

/**
 * Date 또는 ISO 문자열에서 한국 표준시(KST, Asia/Seoul, UTC+9) 기준 연/월/일/시/분/요일 및 날짜 문자열 추출
 * - 서버 타임존이 UTC이더라도 항상 한국 시간(KST) 기준으로 일관되게 반환합니다.
 */
export function getKstDateParts(isoStr?: string | Date | null): {
  year: number;
  month: number; // 0-indexed (0 = 1월)
  day: number;
  hours: number; // 0 ~ 23 (KST)
  minutes: number; // 0 ~ 59 (KST)
  dayOfWeek: number; // 0(일) ~ 6(토) (KST)
  dateStr: string; // "YYYY-MM-DD" (KST)
} | null {
  const d = parseKstDate(isoStr);
  if (isNaN(d.getTime())) return null;

  // UTC 타임스탬프에 +9시간을 더해 UTC 메서드로 KST 구성요소 추출
  const kst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  const year = kst.getUTCFullYear();
  const month = kst.getUTCMonth();
  const day = kst.getUTCDate();
  const hours = kst.getUTCHours();
  const minutes = kst.getUTCMinutes();
  const dayOfWeek = kst.getUTCDay();
  const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

  return { year, month, day, hours, minutes, dayOfWeek, dateStr };
}

/**
 * ISO 일시 문자열을 한국 표준시(KST) 기준 YYYY-MM-DD 날짜 문자열로 변환
 */
export function getKstDateString(isoStr?: string | Date | null): string {
  const parts = getKstDateParts(isoStr);
  return parts ? parts.dateStr : "";
}

/**
 * Date 객체 또는 일시 문자열을 한국 표준시(KST, +09:00) RFC3339 문자열("YYYY-MM-DDTHH:mm:ss+09:00")로 변환
 * - toISOString()의 UTC('Z') 변환으로 인해 문자열 내부 숫자가 9시간 전(예: 07:41 -> 22:41)으로 바뀌는 현상을 원천 방지합니다.
 */
export function formatKstIsoString(input?: string | Date | null): string {
  const d = parseKstDate(input);
  if (isNaN(d.getTime())) return "";
  const kst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  const yyyy = kst.getUTCFullYear();
  const mm = String(kst.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(kst.getUTCDate()).padStart(2, "0");
  const hh = String(kst.getUTCHours()).padStart(2, "0");
  const min = String(kst.getUTCMinutes()).padStart(2, "0");
  const ss = String(kst.getUTCSeconds()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}+09:00`;
}

/**
 * 이동 소요시간 및 구간별 도착 여유시간 기준 출발 시간 정확히 계산
 * 예: 16:00 강의 -> 소요시간 84분(60~90분 구간: 50분 전 도착) -> 도착 목표 15:10 -> 출발 13:46
 */
export function calculateDepartureSchedule(
  lectureStartIso: string,
  originAddress: string = DEFAULT_ORIGIN_ADDRESS,
  destAddress: string = "",
  customMinutes?: number,
  bufferRules?: ArrivalBufferRule[]
): TrafficCalculationResult {
  const lectureDate = parseKstDate(lectureStartIso);

  // 1. 소요 시간 결정 (T맵 API 또는 사용자 입력값 우선, 없으면 기본 45분)
  let estimatedMinutes = customMinutes && customMinutes > 0 ? customMinutes : 45;
  let estimatedDistanceKm = 25;

  // 2. 이동시간 구간별 도착 여유시간(분) 산출 (예: 10분 미만 20분 전, 84분 소요 시 50분 전 등)
  const bufferMinutes = getArrivalBufferMinutes(estimatedMinutes, bufferRules);

  // 3. 강의 시작 N분 전 도착 목표 시간 계산
  const arrivalTargetDate = new Date(lectureDate.getTime() - bufferMinutes * 60 * 1000);

  // 4. 출발 시간 역산 (도착 목표 시간 - 소요시간)
  const departureDate = new Date(arrivalTargetDate.getTime() - estimatedMinutes * 60 * 1000);

  const isHome =
    !originAddress ||
    originAddress === DEFAULT_ORIGIN_ADDRESS ||
    originAddress === "우리집" ||
    originAddress.includes("성호") ||
    originAddress.includes("병점구");
  const originLabel = isHome ? "우리집" : originAddress;

  return {
    travelMinutes: estimatedMinutes,
    arrivalTargetTime: formatKstIsoString(arrivalTargetDate),
    departureTime: formatKstIsoString(departureDate),
    distanceKm: estimatedDistanceKm,
    tollFee: 0,
    routeSummary: `${originLabel} → ${destAddress || "강의지"}`,
    arrivalBufferMinutes: bufferMinutes,
  };
}


/**
 * ISO 일시 문자열을 한국 표준시(KST, Asia/Seoul) 기준 24시간제 HH:mm 형식으로 변환 (오전/오후 제외, 예: 07:41, 13:00)
 * - 강의캘린더에 표시되는 시간 숫자와 100% 동일하게 KST(+09:00) 시각 숫자를 그대로 반환합니다.
 */
export function format24HourTime(isoStr: string): string {
  if (!isoStr) return "";
  const trimmed = String(isoStr).trim();

  // 1. +09:00 / +0900 오프셋이거나 타임존 표기가 없는 로컬 ISO 문자열("2026-11-04T07:41:00+09:00")이면
  //    T 뒤의 HH:mm 숫자를 문자열에서 그대로 추출
  const kstDirectMatch = trimmed.match(
    /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(?:\+09:?00)?$/
  );
  if (kstDirectMatch && kstDirectMatch[1]) {
    return kstDirectMatch[1];
  }

  // 2. UTC('Z') 등 타 타임존 문자열인 경우 한국 표준시(UTC+9)로 변환하여 HH:mm 추출
  const parts = getKstDateParts(trimmed);
  if (!parts) return "";
  const hours = String(parts.hours).padStart(2, "0");
  const mins = String(parts.minutes).padStart(2, "0");
  return `${hours}:${mins}`;
}

/**
 * 출발시간 일정표 표준 텍스트 포맷 생성
 * 형식:
 * 🚗
 * 출발시간 (24시간제 HH:mm)
 * 도착시간 (24시간제 HH:mm)
 */
export function formatTravelSummary(departureIso: string, arrivalIso: string): string {
  const depStr = format24HourTime(departureIso);
  const arrStr = format24HourTime(arrivalIso);

  return `🚗\n${depStr}\n${arrStr}`;
}

/**
 * 본 강의 아이템으로부터 연동된 '출발/이동(회색)' 일정 생성 또는 갱신
 * - 구글 캘린더에서도 (자동차아이콘) / 출발시간 / 도착시간 3줄 포맷으로 일관되게 기록
 */
export function createTravelScheduleItem(
  lecture: LectureItem,
  originAddress: string = "",
  bufferRules?: ArrivalBufferRule[]
): LectureItem {
  const traffic = calculateDepartureSchedule(
    lecture.startDateTime,
    originAddress,
    lecture.orgAddress,
    lecture.travelMinutes || 45,
    bufferRules
  );

  const isEarly = isEarlyDepartureTime(traffic.departureTime);
  const wakeUp = isEarly ? getWakeUpTime(traffic.departureTime, EARLY_DEPARTURE_REMINDER_MINUTES) : null;
  const wakeUpLine = wakeUp ? `\n⏰ 기상 알림: ${wakeUp.wakeUpTimeStr} (출발 60분 전 알람)` : "";

  return {
    id: `travel_${lecture.id}`,
    summary: formatTravelSummary(traffic.departureTime, traffic.arrivalTargetTime),
    startDateTime: traffic.departureTime,
    endDateTime: traffic.arrivalTargetTime,
    organization: "", // 목적지 제외
    orgAddress: lecture.orgAddress,
    contactPerson: lecture.contactPerson,
    contactPhone1: lecture.contactPhone1,
    contactPhone2: lecture.contactPhone2,
    visitLocation: "",
    lectureLocation: "",
    fee: 0,
    parking: "",
    supplies: "",
    notes: `[권장 출발시간]\n출발지: ${originAddress || DEFAULT_ORIGIN_ADDRESS}\n출발: ${format24HourTime(traffic.departureTime)}\n도착: ${format24HourTime(traffic.arrivalTargetTime)} (${traffic.arrivalBufferMinutes}분 전 도착)\n소요시간: ${traffic.travelMinutes}분${wakeUpLine}`,
    isCompleted: lecture.isCompleted,
    isPaid: lecture.isPaid,
    isTravelItem: true,
    isLecture: false,
    googleColorId: "8", // 구글 캘린더 회색 (흑연 8번)
    relatedLectureId: lecture.id,
    colorPresetId: "gray-travel",
    travelMinutes: traffic.travelMinutes,
    departureTime: traffic.departureTime,
    arrivalTargetTime: traffic.arrivalTargetTime,
    hasWakeupAlarm: isEarly,
    wakeupAlarmTime: wakeUp?.wakeUpTimeStr,
  };
}

/**
 * 특정 강의 일정이 당일의 첫 번째 강의인지, 아니면 이전에 다른 강의가 있는지 판별하여
 * 실제 출발지(첫 번째 강의면 기본 출발지, 두 번째 이후 강의면 직전 강의 장소)를 반환
 *
 * [출발지 판별 대원칙]
 * 1. 출발지는 기관명/기관주소 로 결정한다.
 * 2. 기관주소가 있다면, 주소가 더 우선(1순위)이다.
 */
export function getEffectiveOriginForLecture(
  targetLecture: Partial<LectureItem>,
  allItems: LectureItem[],
  defaultOriginAddress: string = DEFAULT_ORIGIN_ADDRESS
): {
  originAddress: string;
  prevLecture: LectureItem | null;
  originOrganization?: string;
  originOrgAddress?: string;
} {
  const fallbackOrigin = defaultOriginAddress || DEFAULT_ORIGIN_ADDRESS;
  if (!targetLecture || !targetLecture.startDateTime) {
    return { originAddress: fallbackOrigin, prevLecture: null };
  }

  const targetStart = parseKstDate(targetLecture.startDateTime);
  const targetParts = getKstDateParts(targetStart);
  if (isNaN(targetStart.getTime()) || !targetParts) {
    return { originAddress: fallbackOrigin, prevLecture: null };
  }

  // 같은 날짜(한국 표준시 KST 연-월-일 기준)의 강의 일정(isLecture === true, 출발일정 제외) 중
  // 현재 강의보다 시작 시간이 앞선 일정들을 시간순 정렬
  const earlierSameDayLectures = (allItems || [])
    .filter((it) => {
      if (!it || it.id === targetLecture.id) return false;
      const s = (it.summary || "").trim();
      const isTravel =
        Boolean(it.isTravelItem) ||
        (it.id || "").startsWith("travel_") ||
        s.startsWith("🚗") ||
        s.startsWith("[출발]") ||
        s.includes("출발 (권장)");
      if (isTravel || !it.isLecture) return false;

      const d = parseKstDate(it.startDateTime);
      const dParts = getKstDateParts(d);
      if (isNaN(d.getTime()) || !dParts) return false;
      if (dParts.dateStr !== targetParts.dateStr) return false;

      return d.getTime() < targetStart.getTime();
    })
    .sort(
      (a, b) =>
        parseKstDate(a.startDateTime).getTime() - parseKstDate(b.startDateTime).getTime()
    );

  if (earlierSameDayLectures.length === 0) {
    return { originAddress: fallbackOrigin, prevLecture: null };
  }

  // 직전 강의 정보
  const prevLecture = earlierSameDayLectures[earlierSameDayLectures.length - 1];

  // 1. 유효 주소 확인 (기관주소 orgAddress 최우선, rawLocation 보조)
  const cleanOrgAddr = sanitizeAddressField(
    prevLecture.orgAddress,
    prevLecture.lectureLocation,
    prevLecture.visitLocation
  );
  const cleanRawLoc = sanitizeAddressField(
    prevLecture.rawLocation,
    prevLecture.lectureLocation,
    prevLecture.visitLocation
  );
  const effectiveAddress =
    cleanOrgAddr ||
    (cleanRawLoc && isLikelyAddress(cleanRawLoc) ? cleanRawLoc : "");

  // 2. 기관명 (organization) 확인
  const cleanOrgName = (prevLecture.organization || "").trim();
  const resolvedOrgName = cleanOrgName ? resolveShortLocationName(cleanOrgName) : "";

  // [원칙] 출발지는 기관명/기관주소 로 해야 하고, 기관주소가 있다면 주소가 더 우선(1순위)
  let prevLocation = "";
  if (effectiveAddress) {
    // 1순위: 기관주소 (도로명/지번 주소)
    prevLocation = effectiveAddress;
  } else if (resolvedOrgName) {
    // 2순위: 기관명 (신동초등학교, 경기남부 스마트쉼센터 등)
    prevLocation = resolvedOrgName;
  } else {
    // 3순위: 기타 폴백 (extractDestinationQuery, 단독 과목명 제외됨)
    const destFallback = extractDestinationQuery(prevLecture);
    prevLocation = destFallback || fallbackOrigin;
  }

  return {
    originAddress: prevLocation || fallbackOrigin,
    prevLecture,
    originOrganization: resolvedOrgName,
    originOrgAddress: effectiveAddress,
  };
}

/**
 * 특정 출발/이동 일정이 주어진 강의 일정과 연관되어 있는지 엄격하게 판별하는 공통 헬퍼
 */
export function isRelatedTravelEventCommon(
  travelItem: Partial<LectureItem> | null | undefined,
  targetLecture: Partial<LectureItem> | null | undefined,
  otherLectureIds?: Set<string>
): boolean {
  if (!travelItem || !targetLecture || travelItem.id === targetLecture.id) return false;

  // 1. 명시적으로 연결된 출발 일정인 경우 (ID 일치 또는 travel_ 접두사)
  if (
    travelItem.relatedLectureId === targetLecture.id ||
    travelItem.id === `travel_${targetLecture.id}`
  ) {
    return true;
  }

  // 2. 다른 강의 ID에 명시적으로 연결된 출발 일정이면 제외
  // - 실제 구글 캘린더 이벤트 ID(lec_, new_, local_ 로 시작하지 않는 ID)가 relatedLectureId에 기록되어 있는데
  //   targetLecture.id와 다르다면, 해당 출발 일정은 다른 강의(또는 이미 삭제된 강의)의 출발 일정이므로 절대 다른 강의에 매칭하지 않음!
  if (travelItem.relatedLectureId && travelItem.relatedLectureId !== targetLecture.id) {
    const relId = travelItem.relatedLectureId.trim();
    const isTempLocalId =
      relId.startsWith("lec_") || relId.startsWith("new_") || relId.startsWith("local_");
    if (!isTempLocalId) {
      return false;
    }
    if (otherLectureIds && otherLectureIds.has(relId)) {
      return false;
    }
  }

  // 3. 출발 일정인지 제목/플래그 체크
  const s = (travelItem.summary || "").trim();
  const isTravelTitle =
    Boolean(travelItem.isTravelItem) ||
    s.startsWith("🚗") ||
    s.startsWith("[출발]") ||
    s.includes("출발");
  if (!isTravelTitle) return false;

  if (!travelItem.startDateTime || !travelItem.endDateTime || !targetLecture.startDateTime) {
    return false;
  }

  const itStart = parseKstDate(travelItem.startDateTime);
  const itEnd = parseKstDate(travelItem.endDateTime);
  const lecStart = parseKstDate(targetLecture.startDateTime);
  const itStartParts = getKstDateParts(itStart);
  const lecStartParts = getKstDateParts(lecStart);
  if (
    isNaN(itStart.getTime()) ||
    isNaN(itEnd.getTime()) ||
    isNaN(lecStart.getTime()) ||
    !itStartParts ||
    !lecStartParts
  ) {
    return false;
  }

  // 4. 같은 한국 표준시(KST) 날짜인지 판별
  if (itStartParts.dateStr !== lecStartParts.dateStr) return false;

  const travelOrgAddr = (travelItem.orgAddress || "").trim();
  const targetOrgAddr = (targetLecture.orgAddress || "").trim();
  const destOrg = (targetLecture.organization || "").trim();
  const noteText = `${travelItem.notes || ""} ${travelItem.rawDescription || ""}`;

  // 5. 출발 일정에 기록된 기관주소(목적지 주소)와 대상 강의의 기관주소가 서로 둘 다 존재하는데 다르면 다른 강의의 출발 일정이므로 제외
  if (
    travelOrgAddr &&
    targetOrgAddr &&
    !travelOrgAddr.includes(targetOrgAddr) &&
    !targetOrgAddr.includes(travelOrgAddr)
  ) {
    return false;
  }

  // 6. 출발 일정의 '출발지:'가 대상 강의의 주소나 기관명과 같다면, 대상 강의는 직전 강의(출발지)이지 목적지 강의가 아니므로 제외
  const originLineMatch = noteText.match(/출발지\s*:\s*([^\n\r]+)/);
  if (originLineMatch && originLineMatch[1]) {
    const originVal = originLineMatch[1].trim();
    if (
      originVal &&
      ((targetOrgAddr && (originVal.includes(targetOrgAddr) || targetOrgAddr.includes(originVal))) ||
        (destOrg && originVal.includes(destOrg))) &&
      (!travelOrgAddr || (targetOrgAddr && !travelOrgAddr.includes(targetOrgAddr)))
    ) {
      return false;
    }
  }

  // 7. 강의 시작시간(lecStart) 기준 도착 시간(itEnd)이 유효 범위 내에 있는지 판별
  // (사용자가 출발/이동 일정을 강의 시작 시간과 겹치게 직접 수정/등록한 경우까지 포함하도록 -120분 ~ 240분 허용)
  const minutesBeforeLecture = (lecStart.getTime() - itEnd.getTime()) / (60 * 1000);
  if (minutesBeforeLecture >= -120 && minutesBeforeLecture <= 240) {
    return true;
  }

  // 8. 도착 시간이 약간 벗어나더라도 목적지 주소(orgAddress)가 정확히 일치하는 경우 매칭
  if (
    travelOrgAddr &&
    targetOrgAddr &&
    (travelOrgAddr.includes(targetOrgAddr) || targetOrgAddr.includes(travelOrgAddr)) &&
    minutesBeforeLecture >= -60 &&
    minutesBeforeLecture <= 300
  ) {
    return true;
  }

  return false;
}

