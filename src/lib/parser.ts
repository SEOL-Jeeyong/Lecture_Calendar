// 한국어 텍스트 기반 핵심 강의 정보 추출 파서 (docs/2. 강의일정의_핵심정보_추출방법.txt 기준)

import { LectureItem, ExtractedLectureCoreInfo } from "@/types/lecture";
import {
  sanitizeAddressField,
  isLikelyAddress,
  resolveShortLocationName,
  NON_SCHOOL_ABBR_WORDS,
  KOREAN_PREDICATE_ENDING_REGEX,
  isKoreanPredicateOrEnding,
} from "@/lib/traffic";
import { cleanHtmlToPlainText } from "@/lib/utils";

/**
 * 한국 도로명/지번 주소 정규식
 */
export const KOREAN_ADDRESS_REGEX =
  /(?:(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)(?:특별시|광역시|특별자치시|도|특별자치도)?\s+)?[가-힣]+(?:시|군|구)?\s+[가-힣\s\d,()~-]+(?:로|길|동|읍|면|리|번지)\s*[\d-]+(?:\s*번지)?(?:\s*\([^)]*(?:동|리|로|길)\))?/gi;

/**
 * 1회 강사료 최대 상한선 (1,000만 원)
 * 1,000만 원을 초과하는 숫자는 계좌번호, 사업자등록번호(예: 121-93-67090), 전화번호 등 비정상 번호이므로 강사료 대상에서 제외 (0원 처리)
 */
export const MAX_LECTURE_FEE = 10_000_000;
export const MIN_LECTURE_FEE = 1;

/**
 * 강사료 안전 정제 함수
 * - 0 이하이거나 NaN인 경우 0 반환
 * - 10,000,000원(1,000만 원) 초과 금액은 계좌/사업자번호 등 오인식이므로 0 반환
 * - 30,000원 미만 소액 정산금(예: 12,000원, 16,000원, 28,960원 등)도 원래 금액 그대로 보존
 */
export function sanitizeLectureFee(fee: unknown): number {
  if (typeof fee !== "number" || isNaN(fee)) {
    if (typeof fee === "string") {
      const num = parseInt(fee.replace(/[^0-9]/g, ""), 10);
      if (isNaN(num) || num <= 0 || num > MAX_LECTURE_FEE) return 0;
      return num;
    }
    return 0;
  }
  const rounded = Math.round(fee);
  if (rounded <= 0 || rounded > MAX_LECTURE_FEE) return 0;
  return rounded;
}

/**
 * 건물 실내 강의장소(몇 층, 어느 실 - 교실, 과학실, 시청각실 등)만 정제 및 추출하는 함수
 * - 도로명/지번 주소나 '소 : ', '장소 : ' 같은 접두어 노이즈를 완벽히 제거하고
 *   실제 실내 공간 명칭만 반환합니다. 실내 장소가 없으면 빈 문자열("") 반환.
 */
export function cleanLectureRoomField(raw?: string): string {
  if (!raw) return "";
  let text = raw.trim();

  // 과거 7·8번 항목 순서 변경 시 6번 강의장소에 "7. 강사료 ... 8. 참고사항 ..."이 합쳐진 오염 데이터 절단
  text = text
    .replace(
      /(?:^|\s+)[1-8]\.\s*(?:기관명|기관\s*주소|담당자\s*연락처|담당자|방문\s*장소|강의\s*장소|강사료|강의료|수당|비용|금액|참고\s*사항)\b[\s\S]*$/i,
      ""
    )
    .trim();
  if (!text) return "";

  // 0. 개발 관련 프롬프트/마크다운/코드 줄/설정 줄은 실내 강의장소가 아니므로 즉시 제외
  if (
    /^(?:[-*•#>]|\d+\.)?\s*(?:Framework|React|Vite|Next\.js|Node|Python|Java|Spring|Git|DB|SQL|API|UI|UX|CSS|HTML|Javascript|Typescript|Frontend|Backend|풀스택|스택|개발|서버|배포|설정|라이브러리)/i.test(
      text
    ) ||
    /^(?:너는|당신은|나는|우리는|질문|답변|프롬프트|Instruction|Role)/i.test(text)
  ) {
    return "";
  }

  // 1. 교육청/학교/기관 구분 약칭(예: "화성오산(교)", "화성오산교", "(교)", "(학)") 등은 실내 장소가 아니므로 즉시 제외
  if (/화성오산\(교\)|화성오산교|\(교\)$|\(학\)$/.test(text)) {
    return "";
  }

  // 1-1. 단순 교육 대상/학년(예: "4학년", "1~6학년", "1~6학년 전학급", "전학년", "대상: 1~6학년", "4. 학년별 배당시간" 등)은 실내 강의장소가 아니므로 즉시 제외
  //      (단, "4학년 2반", "4학년 1반 교실", "4학년 교실"처럼 반이나 교실이 명시된 경우는 실내 장소로 인정)
  if (
    /^(?:[-*•○※■▶·\d.)\s]*)(?:대상|교육대상|참가대상|수강대상)\s*[:=-]/i.test(text) ||
    /^(?:[-*•○※■▶·\d.)\s]*)(?:\d+\s*[~-]\s*\d+\s*학년|\d+\s*학년|\d+\s*학기|전학년|전학급|전교생)(?:\s*(?:전체|전학급|전원|집체|통합|대상|학생|아동))?\s*$/i.test(text) ||
    /학년별\s*배당시간|배당시간|강의\s*요청|교육\s*요청/i.test(text)
  ) {
    return "";
  }

  // 2. 앞부분의 번호나 불릿 기호 제거 (예: ". 장소: 본교 3층 강당", "2. 장소: 본교 3층 강당", "○ 강의장소: 본교 3층 강당", "ㅇ 교육장소 : 강의실")
  text = text.replace(/^(?:[○※■▶•\-\*\·\s]|ㅇ\s+|\d+[\.)]|\.)+\s*/, "").trim();

  // 접두어 노이즈 ('소 : ', '장소 : ', '강의장소 : ', '진행장소 : ', '교육장소 : ', '[장소]' 등) 제거
  text = text
    .replace(/^(?:\[?(?:강의|수업|진행|방문|교육|행사|연수)?\s*장소\]?|장소|소)\s*[:=-]?\s*/i, "")
    .replace(/^(?:위치|주소)\s*[:=-]?\s*/i, "")
    .replace(/^(를|을|은|는|이|가)\s+/, "")
    .replace(/(?:으로|로)\s*하고\s*,?$/, "")
    .trim();

  // 접두어 제거 후 다시 한번 단순 학년/대상인지 점검
  if (
    /^(?:[-*•○※■▶·\d.)\s]*)(?:\d+\s*[~-]\s*\d+\s*학년|\d+\s*학년|\d+\s*학기|전학년|전학급|전교생)(?:\s*(?:전체|전학급|전원|집체|통합|대상|학생|아동))?\s*$/i.test(text)
  ) {
    return "";
  }

  // 3. 도로명/지번 주소 패턴 감지 및 분리 (예: "경기도 화성시 동탄구 동탄신리천로3길 11 (시청각실)")
  const withoutAddress = text.replace(KOREAN_ADDRESS_REGEX, " ").trim();

  // 4. 실내 공간/위치 패턴 탐색
  // (1) 괄호 안에 있는 실내 명칭 우선 확인 (예: "(시청각실)" -> "시청각실", "(3층 대강당)" -> "3층 대강당")
  //     단, (교), (학), (초), (중), (고), (센터) 등은 실내 공간이 아니므로 제외
  const bracketMatch = text.match(/\(([^)]*(?:층|호|실|교실|강당|체육관|클래스)[^)]*)\)/);
  let bracketRoom = "";
  if (bracketMatch && bracketMatch[1]) {
    const candidate = bracketMatch[1].trim();
    if (
      !/(?:동|리|읍|면|로|길|번지)$/.test(candidate) &&
      !candidate.includes("시 ") &&
      candidate !== "교" &&
      candidate !== "학" &&
      !/(?:센터|교육청|지원청|학교)$/.test(candidate)
    ) {
      bracketRoom = candidate;
    }
  }

  // (2) 실내 명칭 정규식 (층, 관/동, 본교/캠퍼스, 교실, 특정 실, 학년/반 등)
  const roomPattern =
    /((?:본교|당교|분교|캠퍼스|본관|신관|별관|후관|동관|서관|[가-힣]{1,6}관)?\s*(?:\d+층|\d+\s*[fF]|지하\s*\d+층|지상\s*\d+층)?\s*(?:각\s*(?:반|학급)\s*교실|각\s*교실|\d+학년\s*\d+반(?:\s*교실)?|\d+학년\s*교실|\d+반(?:\s*교실)?|\d{3,4}호(?:\s*실)?|시청각실|교실|과학실|음악실|미술실|도서실|도서관|방송실|컴퓨터실|어학실|전산실|체육관|대강당|소강당|강당|세미나실|회의실|다목적실|스마트교실|돌봄교실|모둠학습실|진로활동실|진로실|홈베이스|동아리실|보건실|상담실|Wee클래스|위클래스|꿈담터|체력단련실|급식실|연수실|강의실|실습실|학습실|멀티미디어실|예절실|무용실|창의실|발명실|메이커스페이스))/i;

  const roomMatch = withoutAddress.match(roomPattern) || text.match(roomPattern);
  if (roomMatch && roomMatch[1]) {
    const candidate = roomMatch[1].trim();
    if (!/화성오산\(교\)|화성오산교/.test(candidate)) {
      return candidate;
    }
  }

  if (bracketRoom) {
    return bracketRoom;
  }

  // (3) 실내 장소 필수 키워드가 반드시 포함되어 있을 때만 추가 확인 (단독 F 등 알파벳 1글자 오인 방지)
  const indoorKeywords =
    /(?:\b\d+\s*[fF]\b|\b[bB]\d+\s*[fF]?\b|\d+층|지하\s*\d+층|지상\s*\d+층|본관|신관|별관|후관|호실|\b\d+호\b|교실|시청각실|과학실|음악실|미술실|도서실|방송실|컴퓨터실|어학실|전산실|체육관|강당|세미나실|회의실|다목적실|스마트교실|돌봄교실|모둠학습실|동아리실|보건실|상담실|클래스|연수실|강의실|실습실|학습실|멀티미디어실)/i;

  if (withoutAddress && indoorKeywords.test(withoutAddress)) {
    // 슬래시(/)나 파이프(|)로 여러 정보가 한 줄에 섞여 있는 경우 실내 키워드가 포함된 조각만 추출
    const segments = withoutAddress.split(/\s*(?:\/|\||｜|¦)\s*/).map((s) => s.trim()).filter(Boolean);
    const matchingSeg = segments.find((seg) => indoorKeywords.test(seg)) || withoutAddress;
    const cleanedTail = matchingSeg.replace(/[()]/g, "").trim();
    if (
      cleanedTail &&
      !/^(시|군|구|읍|면|동|로|길|번지)$/.test(cleanedTail) &&
      !/(?:초등학교|중학교|고등학교|유치원|어린이집|교육지원청|교육청|대학교|센터)$/.test(cleanedTail) &&
      !/화성오산\(교\)|화성오산교/.test(cleanedTail)
    ) {
      return cleanedTail;
    }
  }

  return "";
}

// 기관명으로 잘못 오인되면 안 되는 한국어 조사/어미/직함/인사말/일반어 목록
export const INVALID_ORG_NAMES = new Set([
  ...Array.from(NON_SCHOOL_ABBR_WORDS),
  "캠퍼스", "분원", "지점", "지사", "본원", "어학원", // 단독 보통명사는 유효한 기관명이 아님
  "매니저라고", "담당자라고", "선생님이라고", "교사라고", "강사라고",
  "안녕하세요", "안녕하세", "감사합니다", "감사합니", "부탁드립니다", "연락드렸습니다",
  "그리고", "하고", "라고", "모시고", "있고", "없고", "보고", "받고",
  "높고", "낮고", "크고", "작고", "같고", "좋고", "맑고", "밝고", "쓰고", "두고",
  "최초", "기초", "원초", "당초", "애초", "약초",
  "개인정보", "개인정보보안", "보안교육", "부모교육", "학부모교육",
  "교육안내", "강의안내", "연수안내", "일정안내",
  "개발하려고", "하려고", "개발하려고등학교", "쓰고등학교", "보고등학교", "풀고등학교", "놀고등학교", "듣고등학교", "먹고등학교", "쉬고등학교", "두고등학교",
  "기관", "교육기관", "강의기관", "출강기관", "대상기관", "참여기관", "신청기관", "해당기관", "타기관", "본기관", "유관기관", "공공기관", "산하기관", "전문기관", "위탁기관",
]);

/**
 * 알려진 주요 교육/강의 기관명과 공식 도로명 주소 매핑 딕셔너리
 * - 일정에서 기관명이 확인되었으나 본문에 주소가 누락된 경우 기본 주소를 자동으로 보완합니다.
 */
export const KNOWN_INSTITUTION_ADDRESS_MAP: Record<string, string> = {
  "YBM 잉글루 관악인헌캠퍼스": "서울특별시 관악구 봉천로 576",
  "YBM 잉글루 관악인헌제1캠퍼스": "서울특별시 관악구 봉천로 576",
  "잉글루 관악인헌캠퍼스": "서울특별시 관악구 봉천로 576",
  "잉글루 관악구 인헌 캠퍼스": "서울특별시 관악구 봉천로 576",
  "잉글루 관악구 인헌캠퍼스": "서울특별시 관악구 봉천로 576",
  "잉글루 인헌캠퍼스": "서울특별시 관악구 봉천로 576",
  "화성시 마인드스탭센터": "경기도 화성시 향남읍 행정서로3길 4-16",
  "경기남부 스마트쉼센터": "경기도 수원시 장안구 경수대로 1150",
};

/**
 * 유효한 기관명/학교명인지 엄격히 검증
 */
export function isValidOrganizationName(name?: string): boolean {
  if (!name) return false;
  const trimmed = name.trim();
  if (trimmed.length < 2) return false;
  if (INVALID_ORG_NAMES.has(trimmed)) return false;

  // 0. '2개 기관', '2개기관', '3개교', '1개소', '두개기관', '여러기관' 등 기관/학교의 수량(숫자) 표현이나 보통명사는 절대 기관명이 아님
  const compact = trimmed.replace(/\s+/g, "");
  if (
    /^\d+\s*(?:개|곳|군데|개교|개소|개원|개관|차|회|건|명|학급|반|시간|교시|번)/.test(trimmed) ||
    /(?:^|\s)\d+\s*(?:개|곳|군데|개소|개교)?\s*(?:기관|학교|센터|원|관|기업|회사|유치원|어린이집|얼집|초|중|고|대|유)$/.test(trimmed) ||
    /^(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|몇|여러|각|전|모든|타|본|동|해당|관련|유관|대상|참여|신청|수요|교육|강의|출강|방문|외부|내부|공공|민간|산하|소속|협약|위탁|전문|일반|기타|신규|기존)\s*(?:개|곳|군데|개소|개교)?\s*(?:기관|학교|센터|원|관|기업|회사|유치원|어린이집|얼집|학급|교실)$/.test(
      trimmed
    ) ||
    /기관$/.test(compact)
  ) {
    return false;
  }

  // 한국어 어미/용언 서술어(예: '겪고', '끝난다고', '하려고', '하고' 등) 즉시 제외
  if (isKoreanPredicateOrEnding(trimmed)) {
    return false;
  }

  // 간접인용 및 서술/연결 어미 패턴 제외
  if (
    /(?:다고|ㄴ다고|는다고|은다고|냐고|더라고|대고|자고|려고|으려고|고자|라며|다며)$/.test(trimmed) ||
    KOREAN_PREDICATE_ENDING_REGEX.test(trimmed) ||
    /(?:려고|으려고|고자|라고|하고|되고|있고|없고|받고|주고|모시고|높이고)$/.test(trimmed)
  ) {
    return false;
  }

  // 허위 생성된 어미+등학교 형태(예: '쓰고등학교', '보고등학교', '풀고등학교', '겪고등학교', '끝난다고등학교', '개발하려고등학교') 차단
  if (
    /(?:다고|ㄴ다고|는다고|은다고|냐고|려고|으려고|고자|더라고|대고|자고|하고|되고|있고|없고|받고|주고|두고|보고|모시고|높이고|겪고|듣고|먹고|쉬고|쓰고|끄고|켜고|빼고|넣고|따고|차고|내고|대고|치고|타고|놀고|살고|품고|닫고|열고|맡고|찾고|믿고|풀고|팔고|잡고|놓고|웃고|울고|밝고|맑고|좋고|싫고|쉽고|맞고|크고|작고|남기고|돌리고|만들고|배우고|바꾸고)등학교$/.test(
      trimmed
    )
  ) {
    return false;
  }

  // 어미/용언 접두어 기반 일반화 차단: '고'로 끝나는 어미에 '등학교'가 결합된 가상 학교명 차단
  if (trimmed.endsWith("등학교")) {
    const stem = trimmed.slice(0, -3);
    if (stem.endsWith("고") && (isKoreanPredicateOrEnding(stem) || NON_SCHOOL_ABBR_WORDS.has(stem) || KOREAN_PREDICATE_ENDING_REGEX.test(stem))) {
      return false;
    }
  }

  // 허위 생성된 초등학교/중학교/대학교 결합 차단
  if (trimmed.endsWith("중학교") || trimmed.endsWith("초등학교") || trimmed.endsWith("대학교")) {
    const stem = trimmed.replace(/(?:중학교|초등학교|대학교)$/, "");
    if (isKoreanPredicateOrEnding(stem) || NON_SCHOOL_ABBR_WORDS.has(stem)) {
      return false;
    }
  }

  // 의료/건강/병원 관련 단독 단어는 기관명이 아님
  if (/^(?:병원|수술|시술|검사|뇌파검사|심리검사|건강검진|혈관종|진료|치료|입원|퇴원|외래|약국)$/i.test(trimmed)) {
    return false;
  }

  // 5글자 이상인데 끝이 단독 초/중/고/대/유 인 경우(약칭이 아님) 제외
  if (
    trimmed.length >= 5 &&
    (trimmed.endsWith("고") ||
      trimmed.endsWith("초") ||
      trimmed.endsWith("중") ||
      trimmed.endsWith("대") ||
      trimmed.endsWith("유")) &&
    !/(?:초등학교|중학교|고등학교|대학교|유치원|어린이집)$/.test(trimmed)
  ) {
    return false;
  }

  // '개발하려고' 등 허위 생성된 명칭 차단
  if (trimmed.includes("개발하") || trimmed.includes("하려고")) {
    return false;
  }

  // 단독 일반 과목명 제외
  if (/^(개인정보|개인정보보안|부모교육|학부모교육|도박예방|성교육|폭력예방)$/.test(trimmed)) return false;
  return true;
}

// 담당자 이름으로 잘못 추출되면 안 되는 인사말/일반어/단독 직함/기관명 목록
export const INVALID_CONTACT_NAMES = new Set([
  "안녕하세",
  "안녕하세요",
  "감사합니",
  "감사합니다",
  "선생님",
  "담당자",
  "연락처",
  "전화번호",
  "괜찮으신",
  "부탁드립",
  "부탁드립니다",
  "드림",
  "올림",
  "학교",
  "교무실",
  "행정실",
  "성함",
  "성명",
  "이름",
  "담당자명",
  "담당교사명",
  "담당선생님명",
  "자명", // "담당자명" 라벨 오탐지 파편(담당 + 자명) 방지
  // 단독 직함/역할 목록 (이름 없이 직함만 있는 경우 단독 이름으로 불인정)
  "교사",
  "담당교사",
  "인솔교사",
  "담임교사",
  "주무관",
  "주무관님",
  "매니저",
  "팀장",
  "팀장님",
  "과장",
  "과장님",
  "대리",
  "부장",
  "부장님",
  "차장",
  "주임",
  "실장",
  "센터장",
  "원장",
  "교감",
  "교장",
  "연구원",
  "선임",
  "책임",
  "수석",
  "간사",
  "대표",
  "강사",
  "인솔자",
  "인솔",
  "담당",
  "문의처",
  "문의",
  // 추가 일반어 및 수식어 (이름 오인 방지)
  "담임",
  "인솔",
  "담당",
  "우리",
  "저희",
  "해당",
  "모든",
  "다른",
  "많은",
  "좋은",
  "기관",
  "교육",
  "수업",
  "강의",
  "안내",
  // 경찰 / 공무원 / 소방 단독 직급 및 호칭
  "순경",
  "경장",
  "경사",
  "경사님",
  "경위",
  "경위님",
  "경감",
  "경감님",
  "경정",
  "총경",
  "수사관",
  "수사관님",
  "조사관",
  "형사",
  "소방사",
  "소방교",
  "소방장",
  "소방위",
  "소방경",
  "소방령",
  "사무관",
  "서기관",
  "지도사",
  "상담사",
  "복지사",
  // 학교 및 기관 부서 단어
  "림중학교",
  "중학교",
  "고등학교",
  "초등학교",
  "대학교",
  "유치원",
  "어린이집",
  "초교",
  "중교",
  "고교",
  "여청과",
  "청소년보호계",
  "보호계",
  "청소년과",
  "경찰서",
  "지구대",
  "파출소",
  "소방서",
  "교육청",
  "지원청",
]);

/**
 * 유효한 담당자 이름인지 엄격히 검증하는 함수
 * - 빈 값, 1글자, 금지 단어(인사말/단독 직함/학교·기관명)를 걸러냅니다.
 */
export function isValidContactPerson(name?: string): boolean {
  if (!name) return false;
  const trimmed = name.trim();
  if (trimmed.length < 2) return false;
  if (INVALID_CONTACT_NAMES.has(trimmed)) return false;

  // 학교, 유치원, 교육청, 관공서, 부서명 등 기관/조직 명칭 제외
  if (
    /(?:초등학교|중학교|고등학교|대학교|유치원|어린이집|학교|초교|중교|고교|교육청|지원청|센터|도서관|복지관|수련관|진흥원|경찰서|지구대|파출소|소방서|구청|시청|군청|주민센터|교무실|행정실|당직실|경비실|체육관|강당|시청각실|여청과|청소년과|보호계|청소년보호계|여성청소년계)$/.test(
      trimmed
    )
  ) {
    return false;
  }

  // 문장형 어미(~입니다, ~라고, ~하고, ~하십니다, ~합니다 등)로 끝나는지 검사
  if (/(?:입니다|이라고|라고|올림|드림|합니다|나가신다고|오신다고|가신다고|배정|문의)$/.test(trimmed)) {
    return false;
  }

  // 단독 직함/역할어만 있거나 문장형 어미(~입니다, ~라고 등)로 끝나는지 검사
  const soloTitleRegex =
    /^(?:담당자|담당교사|인솔교사|담임교사|인솔자|인솔|교사|선생님|주무관|주무관님|매니저|팀장|팀장님|과장|과장님|대리|부장|부장님|차장|주임|실장|센터장|원장|교감|교장|연구원|선임|책임|수석|간사|대표|강사|문의처|문의|순경|경장|경사|경사님|경위|경위님|경감|경감님|경정|총경|수사관|수사관님|조사관|형사|소방사|소방교|소방장|소방위|소방경|사무관|서기관|지도사|상담사|복지사)$/;
  if (soloTitleRegex.test(trimmed)) return false;

  return true;
}

/**
 * 연락처 1과 2를 정렬:
 * - 연락처 1에는 010(모바일) 번호 우선
 * - 연락처 2에는 지역번호(유선) 번호 우선
 */
export function sortContactPhones(
  phone1?: string,
  phone2?: string
): { contactPhone1: string; contactPhone2: string } {
  let p1 = (phone1 || "").trim();
  let p2 = (phone2 || "").trim();

  // 동일 번호 중복 배정 제거
  if (p1 && p2 && p1.replace(/\D/g, "") === p2.replace(/\D/g, "")) {
    p2 = "";
  }

  // p1이 010(모바일)이 아니고 p2가 010(모바일)인 경우 맞교환
  const isP1Mobile = /^01[016789]/.test(p1.replace(/\D/g, ""));
  const isP2Mobile = /^01[016789]/.test(p2.replace(/\D/g, ""));

  if (!isP1Mobile && isP2Mobile) {
    const temp = p1;
    p1 = p2;
    p2 = temp;
  }

  return { contactPhone1: p1, contactPhone2: p2 };
}

/**
 * 제목 및 본문에서 강의 주제(lectureTopic)를 추출하는 함수
 */
export function extractLectureTopic(
  title?: string,
  description?: string,
  organization?: string
): string {
  const cleanTitle = cleanHtmlToPlainText(title || "").trim();
  const cleanDesc = cleanHtmlToPlainText(description || "").trim();
  const combined = `${cleanTitle}\n${cleanDesc}`;

  // 1. 본문/제목 내 명시적 주제 라벨 우선 탐색 (예: "주제: 청소년 도박예방교육", "강의주제 : 개인정보보호", "교육명: ICT 진로특강")
  const explicitLines = combined.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of explicitLines) {
    const labelMatch = line.match(
      /^(?:[○※■▶•\-\*\·\d.)\s]*)(?:\[?(?:강의\s*주제|교육\s*주제|특강\s*주제|연수\s*주제|주제|강의\s*분야|교육\s*분야|프로그램\s*명|프로그램|교육\s*명|강의\s*명|과정\s*명|과목\s*명|과목|교육\s*내용|강의\s*내용)\]?\s*[:=-]\s*)(.+)/i
    );
    if (labelMatch && labelMatch[1]) {
      const candidate = labelMatch[1]
        .replace(/\s*\(\d+\)\s*$/, "")
        .trim();
      if (
        candidate.length >= 2 &&
        candidate.length <= 35 &&
        !KOREAN_ADDRESS_REGEX.test(candidate) &&
        !/(?:01[016789]|02|0[3-6][1-5])[-.\s]?\d{3,4}[-.\s]?\d{4}/.test(candidate)
      ) {
        return candidate;
      }
    }
  }

  // 2. 핵심 강의 주제 키워드 매칭 (제목 우선, 없으면 본문)
  const topicPatterns: { regex: RegExp; label?: string }[] = [
    { regex: /개인정보\s*보호\s*교육|개인정보\s*보호/i, label: "개인정보보호" },
    { regex: /개인정보\s*보안\s*교육|개인정보\s*보안/i, label: "개인정보보안" },
    { regex: /개인정보/i, label: "개인정보보호" },
    { regex: /사이버\s*도박\s*예방(?:\s*교육)?/i, label: "사이버도박예방" },
    { regex: /도박\s*중독\s*예방(?:\s*교육)?/i, label: "도박중독예방" },
    { regex: /도박\s*예방(?:\s*교육)?|청소년\s*도박/i, label: "도박예방" },
    { regex: /(?:^|[\s([\]])도박(?=[\s)\]]|교육|특강|$)/i, label: "도박예방" },
    { regex: /마약\s*예방(?:\s*교육)?|약물\s*오남용(?:\s*예방)?/i, label: "마약·약물예방" },
    { regex: /스마트폰\s*과의존(?:\s*예방)?|인터넷[·\s]*스마트폰\s*과의존/i, label: "스마트폰 과의존 예방" },
    { regex: /중독\s*예방(?:\s*교육)?/i, label: "중독예방" },
    { regex: /자살\s*예방(?:\s*교육)?/i, label: "자살예방" },
    { regex: /생명\s*존중(?:\s*교육)?/i, label: "생명존중" },
    { regex: /디지털\s*성범죄(?:\s*예방)?/i, label: "디지털성범죄예방" },
    { regex: /사이버\s*폭력(?:\s*예방)?/i, label: "사이버폭력예방" },
    { regex: /학교\s*폭력(?:\s*예방)?/i, label: "학교폭력예방" },
    { regex: /성폭력\s*예방(?:\s*교육)?/i, label: "성폭력예방" },
    { regex: /성희롱\s*예방(?:\s*교육)?/i, label: "성희롱예방" },
    { regex: /폭력\s*예방(?:\s*교육)?/i, label: "폭력예방" },
    { regex: /성인지(?:\s*감수성)?(?:\s*교육)?|성교육/i, label: "성교육" },
    { regex: /ICT\s*진로(?:\s*특강|\s*교육)?/i, label: "ICT진로" },
    { regex: /\bICT\b/i, label: "ICT교육" },
    { regex: /인공지능\s*윤리|AI\s*윤리/i, label: "AI 윤리" },
    { regex: /디지털\s*리터러시|미디어\s*리터러시/i, label: "디지털 리터러시" },
    { regex: /생성형\s*AI|AI[·\s]*SW|인공지능(?:\s*교육|\s*특강)?/i, label: "AI·SW교육" },
    { regex: /법정\s*의무(?:\s*교육)?/i, label: "법정의무교육" },
    { regex: /학부모\s*교육|학부모\s*연수|학부모\s*특강/i, label: "학부모교육" },
    { regex: /부모\s*교육|부모\s*특강/i, label: "부모교육" },
    { regex: /교원\s*연수|교사\s*연수/i, label: "교원연수" },
    { regex: /직업\s*특강|직업\s*체험|직업\s*인\s*특강/i, label: "직업특강" },
    { regex: /진로\s*특강|진로\s*체험|진로\s*교육|진로\s*캠프/i, label: "진로교육" },
    { regex: /MBTI(?:\s*특강|\s*교육|\s*캠프)?/i, label: "MBTI" },
    { regex: /(?:^|[^\w가-힣])뇌파(?!\s*검사|\s*측정|\s*진료)/i, label: "뇌파교육" },
    { regex: /(?:^|[^\w가-힣])심리(?!\s*검사|\s*치료|\s*진료)/i, label: "심리교육" },
    { regex: /리더십(?:\s*교육|\s*특강|\s*캠프)?/i, label: "리더십" },
    { regex: /청렴\s*교육/i, label: "청렴교육" },
    { regex: /안전\s*교육/i, label: "안전교육" },
    { regex: /CS\s*교육|친절\s*교육/i, label: "CS교육" },
  ];

  // 제목에서 먼저 매칭
  for (const p of topicPatterns) {
    if (p.regex.test(cleanTitle)) {
      return p.label || "";
    }
  }
  // 본문에서 매칭
  for (const p of topicPatterns) {
    if (p.regex.test(cleanDesc)) {
      return p.label || "";
    }
  }

  // 3. 제목에서 [강의], 연속강의 (N), 기관명(학교명/약칭)을 제거하고 남은 텍스트가 있으면 주제로 채택
  if (cleanTitle) {
    let remainder = cleanTitle
      .replace(/\[강의\]/g, "")
      .replace(/\(\d+\)\s*$/g, "")
      .replace(/\r?\n/g, " ")
      .trim();

    if (organization) {
      const orgClean = organization.trim();
      const shortOrg = orgClean
        .replace(/초등학교$/, "초")
        .replace(/중학교$/, "중")
        .replace(/고등학교$/, "고")
        .replace(/대학교$/, "대")
        .replace(/유치원$/, "유")
        .replace(/어린이집$/, "얼집");
      remainder = remainder
        .replace(orgClean, "")
        .replace(shortOrg, "")
        .trim();
    }

    // 일반 학교/기관 패턴도 제거
    remainder = remainder
      .replace(/[가-힣A-Za-z0-9]+(?:초등학교|중학교|고등학교|대학교|유치원|어린이집|얼집|초교|중교|고교|청소년센터|복지관|도서관|수련관|교육지원청|교육청|진흥원|센터|이엔에스|E&S)/g, "")
      .replace(/(?<=^|\s)[가-힣]{1,4}(?:초|중|고|대|유)(?=\s|$)/g, "")
      .replace(/^[-~:/·•,\s]+|[-~:/·•,\s]+$/g, "")
      .trim();

    if (
      remainder.length >= 2 &&
      remainder.length <= 20 &&
      !/^(?:강의|출강|특강|교육|수업|연수|일정|제목\s*없음)$/.test(remainder) &&
      !/^\d/.test(remainder)
    ) {
      return remainder;
    }
  }

  return "";
}

/**
 * 강의대상연령/학년 (target_age_or_grade) 추출 함수
 * - 예: "초등 5학년", "전교생", "중등 1~3학년", "학부모", "유아 7세" 등
 */
export function extractTargetAgeOrGrade(
  text?: string,
  organization?: string
): string {
  if (!text) return "";
  const clean = cleanHtmlToPlainText(text).trim();
  if (!clean) return "";

  const applySchoolLevelPrefix = (gradeStr: string): string => {
    const g = gradeStr
      .replace(/^초등학교\s*/, "초등 ")
      .replace(/^초등학생\s*/, "초등 ")
      .replace(/^중학교\s*/, "중등 ")
      .replace(/^중학생\s*/, "중등 ")
      .replace(/^고등학교\s*/, "고등 ")
      .replace(/^고등학생\s*/, "고등 ")
      .replace(/\s+/g, " ")
      .trim();
    if (!g) return "";

    if (
      /^(?:초등|중등|고등|유아|초|중|고|대학|전교생|전학년|학부모|교직원|임직원|성인|어르신|노인|청년|청소년)/.test(
        g
      )
    ) {
      return g;
    }

    if (/^\d+(?:\s*[~,-]\s*\d+)?\s*학년/.test(g) && organization) {
      if (organization.includes("초등학교") || /초교$/.test(organization)) {
        return `초등 ${g}`;
      }
      if (organization.includes("중학교") || /중교$/.test(organization)) {
        return `중등 ${g}`;
      }
      if (organization.includes("고등학교") || /고교$/.test(organization)) {
        return `고등 ${g}`;
      }
    }
    return g;
  };

  // 1. 명시적 대상/학년 라벨 탐색 (예: "대상: 초등 5학년 (64명)", "교육대상 : 전교생", "강의대상연령/학년: 초등 5학년")
  const explicitMatch = clean.match(
    /(?:강의\s*대상\s*(?:연령\s*\/?\s*학년)?|교육\s*대상|수강\s*대상|참여\s*대상|참석\s*대상|대상\s*학년|대상\s*연령|대상)\s*[:=-]\s*([^\r\n/|]+)/i
  );
  if (explicitMatch && explicitMatch[1]) {
    let candidate = explicitMatch[1]
      .replace(/\(\s*(?:약\s*|총\s*)?[\d,]+\s*(?:여\s*)?명[^)]*\)/g, "")
      .replace(/(?:약\s*|총\s*)?[\d,]+\s*(?:여\s*)?명(?:\s*내외)?/g, "")
      .replace(/\s*[,/]\s*$/, "")
      .trim();

    const shortMatch = candidate.match(/^(초|중|고)\s*([1-6])(?:\s*([~,-])\s*([1-6]))?(?:\s*학년)?$/);
    if (shortMatch) {
      const level = shortMatch[1] === "초" ? "초등" : shortMatch[1] === "중" ? "중등" : "고등";
      candidate = shortMatch[4]
        ? `${level} ${shortMatch[2]}${shortMatch[3]}${shortMatch[4]}학년`
        : `${level} ${shortMatch[2]}학년`;
    }
    if (candidate && candidate.length <= 25 && !KOREAN_ADDRESS_REGEX.test(candidate)) {
      return applySchoolLevelPrefix(candidate);
    }
  }

  // 2. 학교급 + 학년 명시 패턴 (예: "초등 5학년", "중등 1~3학년", "고등 2학년")
  const levelGradeMatch = clean.match(
    /((?:초등(?:학생|학교)?|중등(?:학생|학교)?|고등(?:학생|학교)?)\s*\d+\s*(?:[~,-]\s*\d+\s*)?학년)/
  );
  if (levelGradeMatch && levelGradeMatch[1]) {
    return applySchoolLevelPrefix(levelGradeMatch[1]);
  }

  // 3. 단축 학교급+학년 패턴 (예: "초5", "중2", "고1", "초 5~6학년")
  const abbrGradeMatch = clean.match(
    /(?<=^|[\s/:,()[\]·•|-])(초|중|고)\s*([1-6])(?:\s*([~,-])\s*([1-6]))?(?:\s*학년)?(?=[\s/:,()[\]·•|-]|\d+\s*명|$)/
  );
  if (abbrGradeMatch) {
    const level = abbrGradeMatch[1] === "초" ? "초등" : abbrGradeMatch[1] === "중" ? "중등" : "고등";
    const gradePart = abbrGradeMatch[4]
      ? `${abbrGradeMatch[2]}${abbrGradeMatch[3]}${abbrGradeMatch[4]}학년`
      : `${abbrGradeMatch[2]}학년`;
    return `${level} ${gradePart}`;
  }

  // 4. 전교생 / 전학년 우선 탐색
  const allStudentsMatch = clean.match(/(?<=^|[\s/:,()[\]·•|-])(전교생|전\s*학년)(?=[\s/:,()[\]·•|-]|\d|$)/);
  if (allStudentsMatch && allStudentsMatch[1]) {
    return allStudentsMatch[1].replace(/\s+/g, "");
  }

  // 5. 일반 학년 패턴 (예: "5학년", "1~6학년", "3, 4학년" - 단 교실 호수보다 일반 학년 안내 우선)
  const generalGradeMatch = clean.match(
    /(?<=^|[\s/:,()[\]·•|-])([1-6]\s*(?:[~,-]\s*[1-6]\s*)?학년)(?!\s*\d+\s*반\s*교실)/
  );
  if (generalGradeMatch && generalGradeMatch[1]) {
    return applySchoolLevelPrefix(generalGradeMatch[1]);
  }

  // 6. 교실 명칭 내 학년(예: "5학년 2반 교실")만 있는 경우 학년 추출
  const roomGradeMatch = clean.match(/([1-6]\s*학년)\s*\d+\s*반/);
  if (roomGradeMatch && roomGradeMatch[1]) {
    return applySchoolLevelPrefix(roomGradeMatch[1]);
  }

  // 7. 연령 또는 일반 교육 대상 집단 (예: "유아 6~7세", "7세", "학부모", "교직원", "임직원", "어르신", "성인")
  const ageOrGroupMatch = clean.match(
    /(?<=^|[\s/:,()[\]·•|-])((?:유아\s*|만\s*)?\d{1,2}\s*(?:[~,-]\s*\d{1,2}\s*)?세(?:\s*유아|\s*아동)?|학부모(?:\s*및\s*학생)?|교직원|교원|교사|임직원|성인|어르신|노인|청년|대학생|유아|초등학생|중학생|고등학생)(?=[\s/:,()[\]·•|-]|$)/
  );
  if (ageOrGroupMatch && ageOrGroupMatch[1]) {
    const grp = ageOrGroupMatch[1].trim();
    // 담당 교사("담당 교사", "김OO 교사") 오탐 방지
    if (grp !== "교사") {
      return grp;
    }
  }

  return "";
}

/**
 * 강의대상인원 (target_headcount) 추출 함수
 * - 예: "64명", "1,137명"
 */
export function extractTargetHeadcount(text?: string): string {
  if (!text) return "";
  const clean = cleanHtmlToPlainText(text).trim();
  if (!clean) return "";

  const formatHeadcount = (rawNumStr: string): string => {
    const digits = parseInt(rawNumStr.replace(/,/g, ""), 10);
    if (isNaN(digits) || digits <= 0) return "";
    return `${digits.toLocaleString("ko-KR")}명`;
  };

  // 1. 명시적 인원 라벨 우선 탐색 (예: "인원: 64명", "대상인원 : 1,137명", "학생수: 120명")
  const explicitMatch = clean.match(
    /(?:강의\s*대상\s*인원|교육\s*대상\s*인원|대상\s*인원|교육\s*인원|참석\s*인원|수강\s*인원|참여\s*인원|학생\s*수|인원\s*수|인원)\s*[:=-]?\s*(?:약\s*|총\s*|전체\s*)?(\d{1,3}(?:,\d{3})+|\d{1,5})\s*(?:여\s*)?명/i
  );
  if (explicitMatch && explicitMatch[1]) {
    return formatHeadcount(explicitMatch[1]);
  }

  // 2. 문맥 내 인원수 패턴 탐색 (단, '강사 1명', '보조강사 1명', '담당자 1명' 등 강사/진행 인원은 제외)
  const allMatches = Array.from(
    clean.matchAll(
      /(?:약\s*|총\s*|전교생\s*|\(\s*|\/\s*|^|[\s,·•|-])(\d{1,3}(?:,\d{3})+|\d{1,5})\s*(?:여\s*)?명/g
    )
  );
  for (const m of allMatches) {
    const rawNum = m[1];
    const matchIndex = m.index ?? 0;
    const prefixContext = clean.slice(Math.max(0, matchIndex - 12), matchIndex);
    if (/(?:강사|보조|인솔|담당자|선생님|교사)\s*$/.test(prefixContext)) {
      continue;
    }
    const formatted = formatHeadcount(rawNum);
    if (formatted) {
      return formatted;
    }
  }

  return "";
}

/**
 * 한 줄에 슬래시(/), 파이프(|), 특수 불릿(■, ▶, ●, ◆) 등으로 여러 항목이 섞여 있을 때
 * 날짜(11/04)나 URL(http://)을 훼손하지 않고 의미 단위의 세그먼트 배열로 분리하는 헬퍼
 */
function splitLineIntoSegments(line: string): string[] {
  if (!line) return [];
  // 날짜(예: 2026/11/04, 11/04)나 학년/인원 라벨("연령/학년")이 아닌 구분자 슬래시(/), 파이프(|), 특수기호 및 한 줄 내 'ㅇ 항목 :' 불릿 기준 분리
  const parts = line
    .split(
      /(?<!https?:|http:|\d|연령|학년|초|중|고)\s*(?:\/|\||｜|¦|■|▶|◆|●)\s*(?!\d|학년)|\s+(?=(?:[○※]|ㅇ)\s+[가-힣A-Za-z0-9\s]{1,12}\s*[:=])/
    )
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [line];
}

/**
 * 텍스트(제목, 본문, 위치 등)에서 11개 항목을 휴리스틱/정규식으로 자동 추출
 */
/**
 * 1~8번 표준 강의 텍스트 항목 헤더 줄인지 판별
 * - 7번: 강사료, 8번: 참고사항 (구버전 7. 참고사항 / 8. 강사료 텍스트도 호환하여 표준 번호로 매핑)
 */
export function isNumberedLectureHeaderLine(line: string): number | null {
  const trimmed = (line || "").trim();
  if (/^1\.\s*기관명\s*[:=-]?\s*$/i.test(trimmed)) return 1;
  if (/^2\.\s*기관\s*주소\s*[:=-]?\s*$/i.test(trimmed)) return 2;
  if (/^3\.\s*담당자\s*[:=-]?\s*$/i.test(trimmed)) return 3;
  if (/^4\.\s*담당자\s*연락처\s*[:=-]?\s*$/i.test(trimmed)) return 4;
  if (/^5\.\s*방문\s*장소(?:\s*\(\s*대기\s*장소\s*\))?\s*[:=-]?\s*$/i.test(trimmed)) return 5;
  if (/^6\.\s*강의\s*장소\s*[:=-]?\s*$/i.test(trimmed)) return 6;
  if (/^[78]\.\s*(?:강사료|강의료|수당|비용|금액)\s*[:=-]?\s*$/i.test(trimmed)) return 7;
  if (/^[78]\.\s*참고\s*사항\s*[:=-]?\s*$/i.test(trimmed)) return 8;
  return null;
}

/**
 * 1~8번 번호와 줄바꿈으로 구성된 표준 강의 텍스트 포맷 생성
 * - 항목 내용이 없어도 1~8번 번호 헤더는 절대 사라지지 않고 유지됨
 * - 구글 캘린더와 앱 내부 텍스트 영역에 100% 동일하게 저장·표시됨
 */
export function formatStructuredLectureText(it: Partial<LectureItem>): string {
  const org = (it.organization || "").trim();
  const addr = (it.orgAddress || "").trim();
  const person = (it.contactPerson || "").trim();

  const rawPhones = [it.contactPhone1, it.contactPhone2]
    .map((p) => (p || "").trim())
    .filter(Boolean);
  const uniquePhones: string[] = [];
  for (const p of rawPhones) {
    if (!uniquePhones.some((u) => u.replace(/\D/g, "") === p.replace(/\D/g, ""))) {
      uniquePhones.push(p);
    }
  }
  const phonesText = uniquePhones.join("\n");

  const visitLoc = (it.visitLocation || "").trim();
  const lectureLoc = (it.lectureLocation || "").trim();

  // 만약 notes 자체에 1~8번 전체 구조화 텍스트가 들어있다면 8번 참고사항 섹션만 추출하여 중복 방지
  const structuredInNotes = parseStructuredLectureSections(it.notes);
  const baseNotes = structuredInNotes ? structuredInNotes.notes : (it.notes || "");

  // 참고사항에서 혹시 섞여 들어온 1~8번 빈 헤더 줄 제거
  const cleanNotes = baseNotes
    .split(/\r?\n/)
    .filter((l) => isNumberedLectureHeaderLine(l) === null)
    .join("\n")
    .trim();

  const feeVal = typeof it.fee === "number" && it.fee > 0 ? it.fee : 0;
  let feeText = feeVal > 0 ? `${feeVal.toLocaleString("ko-KR")}원` : "";
  if (it.isPaid) {
    const paidSuffix = it.paidDate ? ` (수납완료 - 입금일: ${it.paidDate})` : " (수납완료)";
    feeText = feeText ? `${feeText}${paidSuffix}` : `수납완료${it.paidDate ? ` (${it.paidDate})` : ""}`;
  }

  return [
    `1. 기관명\n${org}`,
    `2. 기관주소\n${addr}`,
    `3. 담당자\n${person}`,
    `4. 담당자 연락처\n${phonesText}`,
    `5. 방문장소(대기장소)\n${visitLoc}`,
    `6. 강의장소\n${lectureLoc}`,
    `7. 강사료\n${feeText}`,
    `8. 참고사항\n${cleanNotes}`,
  ].join("\n\n");
}

/**
 * 1~8번 번호 포맷으로 작성된 텍스트에서 각 번호의 항목 값을 직접 추출
 * (사용자가 단일 텍스트창이나 구글 캘린더에서 1~8번 항목을 직접 수정했을 때 정확히 반영)
 */
export function parseStructuredLectureSections(text?: string): {
  isStructured: boolean;
  organization: string;
  orgAddress: string;
  contactPerson: string;
  contactPhone1: string;
  contactPhone2: string;
  visitLocation: string;
  lectureLocation: string;
  notes: string;
  fee?: number;
  isPaid?: boolean;
  paidDate?: string;
} | null {
  if (!text) return null;
  const clean = cleanHtmlToPlainText(text);

  // 과거 7·8번 순서 전환 과정에서 6번 강의장소 줄에 "7. 강사료 ... 8. 참고사항 ..."이 공백으로 합쳐진 경우 줄바꿈 자동 복원
  let hadCollapsedSections = false;
  const rawLines: string[] = [];
  for (const origLine of clean.split(/\r?\n/)) {
    const t = origLine.trim();
    if (!t) {
      rawLines.push(origLine);
      continue;
    }
    if (isNumberedLectureHeaderLine(t) !== null) {
      rawLines.push(t);
      continue;
    }
    const splitByHeaders = t
      .replace(
        /(?:^|\s+)([1-8]\.\s*(?:기관명|기관\s*주소|담당자\s*연락처|담당자|방문\s*장소(?:\s*\(\s*대기\s*장소\s*\))?|강의\s*장소|강사료|강의료|수당|비용|금액|참고\s*사항))(?:\s*[:=-]\s*|\s+)(?=\S)/gi,
        "\n$1\n"
      )
      .replace(
        /\s+([1-8]\.\s*(?:기관명|기관\s*주소|담당자\s*연락처|담당자|방문\s*장소(?:\s*\(\s*대기\s*장소\s*\))?|강의\s*장소|강사료|강의료|수당|비용|금액|참고\s*사항))\s*$/gi,
        "\n$1"
      );
    if (splitByHeaders !== t) {
      hadCollapsedSections = true;
      for (const sub of splitByHeaders.split("\n")) {
        if (sub.trim()) rawLines.push(sub.trim());
      }
    } else {
      rawLines.push(origLine);
    }
  }

  let matchedHeaderCount = 0;
  const buckets: Record<number, string[]> = {
    1: [],
    2: [],
    3: [],
    4: [],
    5: [],
    6: [],
    7: [],
    8: [],
  };
  let currentSection: number | null = null;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    const headerNum = isNumberedLectureHeaderLine(trimmed);
    if (headerNum !== null) {
      currentSection = headerNum;
      matchedHeaderCount++;
      continue;
    }

    // 한 줄에 "1. 기관명: 오산고등학교", "7. 강사료: 300,000원" 처럼 콜론과 함께 적힌 경우도 지원 (구버전 7. 참고사항 / 8. 강사료 호환 포함)
    const inlineMatch = trimmed.match(
      /^([1-8])\.\s*(기관명|기관\s*주소|담당자\s*연락처|담당자|방문\s*장소(?:\s*\(\s*대기\s*장소\s*\))?|강의\s*장소|강사료|강의료|수당|비용|금액|참고\s*사항)\s*[:=-]\s*(.*)$/i
    );
    if (inlineMatch) {
      let secNum = parseInt(inlineMatch[1], 10);
      const label = inlineMatch[2].replace(/\s+/g, "");
      if (/^(?:강사료|강의료|수당|비용|금액)$/i.test(label)) {
        secNum = 7;
      } else if (/^참고사항$/i.test(label)) {
        secNum = 8;
      }
      currentSection = secNum;
      matchedHeaderCount++;
      if (inlineMatch[3].trim()) {
        buckets[secNum].push(inlineMatch[3].trim());
      }
      continue;
    }

    if (currentSection !== null) {
      buckets[currentSection].push(rawLine);
    }
  }

  if (matchedHeaderCount < 2) {
    return null;
  }

  // 참고사항(8번)에서 공백으로 한 줄에 합쳐진 'ㅇ 항목 : 값' 불릿 줄바꿈 복원 및 중복 줄 제거
  const restoredNoteLines: string[] = [];
  for (const rawNoteLine of buckets[8]) {
    const expandedNote = hadCollapsedSections
      ? rawNoteLine.replace(
          /\s+(?=(?:[○※■▶◆●]|ㅇ)\s+[가-힣A-Za-z0-9\s]{1,12}\s*[:=])/g,
          "\n"
        )
      : rawNoteLine;
    for (const subLine of expandedNote.split(/\r?\n/)) {
      const trimmedSub = subLine.trim();
      if (trimmedSub && !restoredNoteLines.includes(trimmedSub)) {
        restoredNoteLines.push(trimmedSub);
      }
    }
  }
  buckets[8] = restoredNoteLines;

  const getSectionText = (num: number) =>
    buckets[num]
      .map((l) => l.trim())
      .filter(Boolean)
      .join(num === 8 || num === 4 ? "\n" : " ")
      .trim();

  const phoneLines = getSectionText(4)
    .split(/[\r\n/,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const { contactPhone1, contactPhone2 } = sortContactPhones(phoneLines[0] || "", phoneLines[1] || "");

  const uniqueFeeLines = Array.from(
    new Set((buckets[7] || []).map((l) => l.trim()).filter(Boolean))
  );
  const rawFeeText = uniqueFeeLines.join(" ").trim();
  let extractedFee = 0;
  let parsedIsPaid: boolean | undefined = undefined;
  let parsedPaidDate = "";

  if (rawFeeText) {
    if (/수납\s*완료|입금\s*완료|수납됨|입금됨/i.test(rawFeeText)) {
      parsedIsPaid = true;
    }
    const paidDateMatch = rawFeeText.match(/(?:입금일|수납일|입금|수납)\s*[:=-]?\s*(\d{4}[-.]\d{1,2}[-.]\d{1,2})/i);
    if (paidDateMatch) {
      parsedPaidDate = paidDateMatch[1].replace(/\./g, "-");
      parsedIsPaid = true;
    }

    // 사업자등록번호(예: 121-93-67090), 계좌번호(예: 121-9367-090), 전화번호(010-...) 등 하이픈 포함 번호가 강사료로 오인식되는 것 방지
    const manMatch = rawFeeText.match(/(\d+(?:\.\d+)?)\s*만\s*원?/);
    if (manMatch) {
      extractedFee = sanitizeLectureFee(Math.round(parseFloat(manMatch[1]) * 10000));
    } else {
      // "수납완료" 등의 문자 및 입금 날짜를 제거하고 첫 번째 유효 금액 숫자만 추출 (중복 줄 병합 시 금액 부풀림 방지)
      const withoutDate = rawFeeText.replace(/\d{4}[-.]\d{1,2}[-.]\d{1,2}/g, "");
      // 명시적으로 "원"이나 쉼표가 붙은 금액 토큰 우선 매칭 (예: "300,000원", "200,000", "500000원")
      const wonMatch = withoutDate.match(/([1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{3,6})\s*원/);
      const amountTokenMatch = wonMatch || withoutDate.match(/([1-9]\d{0,2}(?:,\d{3})+)/);
      if (amountTokenMatch) {
        const cleanFeeDigits = amountTokenMatch[1].replace(/[^0-9]/g, "");
        const digits = parseInt(cleanFeeDigits, 10);
        extractedFee = sanitizeLectureFee(digits);
      } else if (!/\d+-\d+/.test(withoutDate)) {
        // 하이픈(-)이 없는 순수 숫자 토큰만 MAX_LECTURE_FEE 이하 범위 내에서 강사료로 인정
        const digitsOnlyMatch = withoutDate.match(/(?:^|\s)([1-9]\d{4,6})(?:\s|$)/);
        if (digitsOnlyMatch) {
          extractedFee = sanitizeLectureFee(parseInt(digitsOnlyMatch[1], 10));
        }
      }
    }
  }

  let resolvedSection6Loc = getSectionText(6);
  // 참고사항(8번)에 명시적 교육장소(예: "○ 교육장소 : 강의실", "ㅇ 교육장소 : 강의실", "장소 : 본교 3층 강당")가 기재되어 있는지 확인
  let explicitNoteRoom = "";
  for (const nLine of buckets[8]) {
    const m = nLine.match(
      /^(?:[○※■▶•\-\*\·\s]|ㅇ\s+|\d+[\.)]|\.)*(?:\[?(?:강의|수업|진행|교육)?\s*장소\]?|장소)\s*[:=-]\s*(.+)/i
    );
    if (m && m[1]) {
      const cleaned = cleanLectureRoomField(m[1].trim());
      if (cleaned) {
        explicitNoteRoom = cleaned;
        break;
      }
    }
  }
  // 6번 강의장소가 비어있거나, 과거 '교육방식 : 학급' 등을 보고 잘못 추론된 단독 '교실'이거나, 병합 오염이 있었던 경우 명시적 교육장소(예: '강의실')로 즉시 보정
  if (
    explicitNoteRoom &&
    (!resolvedSection6Loc || resolvedSection6Loc === "교실" || hadCollapsedSections)
  ) {
    resolvedSection6Loc = explicitNoteRoom;
  } else if (resolvedSection6Loc) {
    resolvedSection6Loc = cleanLectureRoomField(resolvedSection6Loc) || resolvedSection6Loc;
  }

  const rawSection3Contact = getSectionText(3);
  const validSection3Contact = isValidContactPerson(rawSection3Contact) ? rawSection3Contact : "";

  return {
    isStructured: true,
    organization: resolveShortLocationName(getSectionText(1)),
    orgAddress: getSectionText(2),
    contactPerson: validSection3Contact,
    contactPhone1,
    contactPhone2,
    visitLocation: getSectionText(5),
    lectureLocation: resolvedSection6Loc,
    notes: buckets[8].join("\n").trim(),
    fee: extractedFee,
    isPaid: parsedIsPaid,
    paidDate: parsedPaidDate,
  };
}

export function parseLectureText(params: {
  title?: string;
  description?: string;
  location?: string;
  startDateTime?: string;
  endDateTime?: string;
}): Partial<LectureItem> {
  const { title = "", description = "", location = "", startDateTime = "", endDateTime = "" } = params;
  const cleanTitle = cleanHtmlToPlainText(title);
  const rawCleanDesc = cleanHtmlToPlainText(description);
  // 시스템 자동 생성 [권장 출발시간] 안내 블록은 일반 강의 항목(기관명, 방문장소 등) 파싱 대상에서 제외
  const cleanDesc = rawCleanDesc
    .replace(/\[권장 출발시간\][\s\S]*?(?=(?:\r?\n\r?\n|$))/gi, "")
    .replace(/^출발지:\s*[^\r\n]*/gim, "")
    .trim();
  const cleanLocation = cleanHtmlToPlainText(location);
  const combinedText = `${cleanTitle}\n${cleanLocation}\n${cleanDesc}`;
  const rawLines = combinedText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  // 슬래시(/)나 파이프(|), 특수기호로 한 줄에 여러 정보가 혼합된 메모도 항목별로 정밀 분석할 수 있도록 세그먼트 확장
  const lines: string[] = [];
  for (const rLine of rawLines) {
    const segs = splitLineIntoSegments(rLine);
    if (segs.length > 1) {
      lines.push(...segs);
    } else {
      lines.push(rLine);
    }
  }

  const result: Partial<LectureItem> = {
    organization: "",
    orgAddress: isLikelyAddress(cleanLocation) ? sanitizeAddressField(cleanLocation) : "",
    contactPerson: "",
    contactPhone1: "",
    contactPhone2: "",
    visitLocation: "",
    lectureLocation: "",
    targetAgeOrGrade: "",
    targetHeadcount: "",
    fee: 0,
    parking: "",
    supplies: "",
    notes: "",
    isCompleted: false,
    isPaid: false,
  };

  // 1. 전화번호 추출 (010, 02, 031, 032, 033, 041, 042, 043, 051, 052, 053, 054, 055, 061, 062, 063, 064, 070 등)
  // 규칙: 연락처1에는 010(모바일) 번호, 연락처2에는 지역번호(유선/인터넷), 나머지 번호는 7번 참고사항(notes)에 표시
  const phoneRegex = /(01[016789]|02|0[3-6][1-5]|070)[-.\s]?\d{3,4}[-.\s]?\d{4}/g;
  const rawPhoneMatches = combinedText.match(phoneRegex);
  const extraPhones: string[] = []; // 연락처1/2에 배정되지 않고 7번 참고사항으로 보낼 나머지 번호 목록

  if (rawPhoneMatches && rawPhoneMatches.length > 0) {
    const uniquePhones: string[] = [];
    for (const rawP of rawPhoneMatches) {
      const normalized = rawP.replace(/\s+/g, "-");
      const pureDigits = normalized.replace(/\D/g, "");
      if (!uniquePhones.some((p) => p.replace(/\D/g, "") === pureDigits)) {
        uniquePhones.push(normalized);
      }
    }

    // 010(모바일) 번호와 지역번호(유선/인터넷) 번호 분류
    const mobilePhones: string[] = [];
    const localPhones: string[] = [];
    const otherPhones: string[] = [];

    for (const p of uniquePhones) {
      const pure = p.replace(/\D/g, "");
      if (/^01[016789]/.test(pure)) {
        mobilePhones.push(p);
      } else if (/^(02|0[3-6][1-5]|070)/.test(pure)) {
        localPhones.push(p);
      } else {
        otherPhones.push(p);
      }
    }

    // [규칙 1] 연락처1에는 010으로 시작하는 번호(모바일)를 최우선 기록
    if (mobilePhones.length > 0) {
      result.contactPhone1 = mobilePhones.shift()!;
    } else if (localPhones.length > 0) {
      // 010 번호가 아예 없는 경우 첫 번째 지역번호 배정
      result.contactPhone1 = localPhones.shift()!;
    } else if (otherPhones.length > 0) {
      result.contactPhone1 = otherPhones.shift()!;
    }

    // [규칙 2] 연락처2에는 지역번호가 붙어있는 번호를 기록
    if (localPhones.length > 0) {
      result.contactPhone2 = localPhones.shift()!;
    } else if (mobilePhones.length > 0) {
      // 지역번호가 없고 모바일 번호가 더 남아있는 경우 배정
      result.contactPhone2 = mobilePhones.shift()!;
    } else if (otherPhones.length > 0) {
      result.contactPhone2 = otherPhones.shift()!;
    }

    // [규칙 3] 연락처1, 연락처2에 배정되지 않은 나머지 번호들은 7번 참고사항에 표시되도록 수집
    extraPhones.push(...mobilePhones, ...localPhones, ...otherPhones);
  }

  // 2. 강사료 추출 (예: 강사료: 300,000원, 30만원, 200,000원 등 - MAX_LECTURE_FEE 초과 숫자는 계좌/사업자번호 등으로 간주하여 제외)
  const feeLineRegex = /(강사료|강의료|수당|비용|입금액|금액)\s*[:=]?\s*([0-9,]+)\s*(만\s*원|만원|원)?/i;
  const feeLineMatch = combinedText.match(feeLineRegex);
  if (feeLineMatch) {
    let rawNum = parseInt(feeLineMatch[2].replace(/,/g, ""), 10);
    const unit = feeLineMatch[3] ? feeLineMatch[3].trim() : "";
    if (unit.includes("만")) {
      rawNum = rawNum * 10000;
    }
    result.fee = sanitizeLectureFee(rawNum);
  } else {
    // 텍스트 내 "XX만원" 단독 패턴 탐색
    const simpleFeeMatch = combinedText.match(/(\d+)\s*(만원|만\s*원)/);
    if (simpleFeeMatch) {
      result.fee = sanitizeLectureFee(parseInt(simpleFeeMatch[1], 10) * 10000);
    } else {
      // 슬래시(/) 구분 메모 등에서 라벨 없이 명시된 금액 패턴 (예: "200,000원", "150,000원")
      const standaloneWonMatch = combinedText.match(
        /(?:^|[\s/:,()[\]·•|-])([1-9]\d{0,3}(?:,\d{3})+|[1-9]\d{4,6})\s*원(?=[\s/:,()[\]·•|-]|$)/
      );
      if (standaloneWonMatch) {
        const rawNum = parseInt(standaloneWonMatch[1].replace(/,/g, ""), 10);
        if (!isNaN(rawNum) && rawNum >= 10000) {
          result.fee = sanitizeLectureFee(rawNum);
        }
      }
    }
  }

  // 3. 기관명 및 주소 추출
  let candidateOrg = "";

  // (1) 명시적 '장소 : OO' 또는 '기관명 : OO' 우선 확인
  const explicitOrgMatch = combinedText.match(
    /(?:기관명|학교명|장소|기관|교육기관|회사명|기업명)\s*[:=]\s*([가-힣A-Za-z0-9]+(?:초등학교|중학교|고등학교|대학교|유치원|어린이집|얼집|초교|중교|고교|초|중|고|대|유|센터|복지관|도서관|수련관|진흥원|교육청|교육지원청|기업|회사|공사|공단|이엔에스|E&S))/i
  );
  if (explicitOrgMatch && isValidOrganizationName(explicitOrgMatch[1])) {
    candidateOrg = explicitOrgMatch[1].trim();
  }

  // (2) 기업/위탁 교육 문맥에서 교육 대상 기업/기관 파악 (예: "대륜이엔에스 개인정보보안 교육", "작년에 대륜이엔에스 개인정보보안 교육을...")
  if (!candidateOrg) {
    const contextEduMatch = combinedText.match(
      /(?:작년에|올해|이번에|지난해|대상으로|진행하는|임직원|사원)?\s*([가-힣A-Za-z0-9]+(?:이엔에스|E&S|홀딩스|건설|산업|화학|제약|전자|물산|상사|생명|화재|카드|캐피탈|증권|은행|통운|텔레콤|정보통신|소프트|엔지니어링|네트웍스|리테일|모빌리티|바이오|에너지|도시가스|공사|공단|진흥원|재단|센터|아카데미|컨설팅|연구소|주식회사|\(주\)|주\)))\s*(?:개인정보|법정의무|성희롱|보안|직무|CS|안전|청렴|소통|리더십|역량|연수|교육|강의)/i
    );
    if (contextEduMatch && isValidOrganizationName(contextEduMatch[1])) {
      candidateOrg = contextEduMatch[1].trim();
    }
  }

  // (3) 제목(title)의 키워드와 본문 연계 매칭 (예: 제목 "개인정보\n대륜" -> 본문의 "대륜이엔에스")
  if (!candidateOrg && title) {
    const titleTokens = title
      .replace(/\[.*?\]|\(.*?\)/g, " ")
      .split(/[\s\r\n]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2 && !/^(개인정보|부모교육|도박예방|강의|교육|연수|특강|수업)/.test(t));

    for (const token of titleTokens) {
      // 제목 토큰에 정규식 메타문자(+2, A*B, 미닫힘 괄호 등)가 포함되어도 런타임 오류가 나지 않도록 이스케이프
      const escapedToken = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const extRegex = new RegExp(`(${escapedToken}[가-힣A-Za-z0-9]*(?:이엔에스|E&S|홀딩스|건설|산업|화학|제약|전자|물산|상사|생명|화재|카드|증권|은행|통운|텔레콤|정보통신|소프트|엔지니어링|네트웍스|에너지|도시가스|공사|공단|진흥원|센터|초등학교|중학교|고등학교|대학교|유치원|어린이집|얼집|초교|중교|고교|초|중|고|대|유))`, "i");
      const extMatch = combinedText.match(extRegex);
      if (extMatch && isValidOrganizationName(extMatch[1])) {
        candidateOrg = extMatch[1].trim();
        break;
      }
    }
  }

  // (4) 본문 내 기업/회사 고유명칭 패턴 매칭 (대륜이엔에스, 삼성이엔에스 등)
  if (!candidateOrg) {
    const companyMatch = combinedText.match(
      /([가-힣A-Za-z0-9]+(?:이엔에스|E&S|홀딩스|엔지니어링|네트웍스|정보통신|도시가스|주식회사|\(주\)))/i
    );
    if (companyMatch && isValidOrganizationName(companyMatch[1])) {
      candidateOrg = companyMatch[1].trim();
    }
  }

  // (5) 정규 학교, 유치원 및 공공기관 패턴 매칭
  if (!candidateOrg) {
    const fullSchoolMatch = combinedText.match(
      /([가-힣A-Za-z0-9]+(?:초등학교|중학교|고등학교|대학교|유치원|어린이집|얼집|교육지원청|교육청|복지관|도서관|수련관|진흥원|센터))/
    );
    if (fullSchoolMatch && isValidOrganizationName(fullSchoolMatch[1])) {
      candidateOrg = fullSchoolMatch[1]
        .replace(/^(도박예방|부모교육|학부모교육|학부모|교원연수|교사연수|특강|강의|교육|연수|캠프|MBTI|진로|성교육|폭력예방|중독예방)+/i, "")
        .trim();
    }
  }

  // (5-1) 학원/어학원/캠퍼스 복합 명칭 패턴 매칭 (예: "잉글루 관악구 인헌 캠퍼스", "청담어학원 서초캠퍼스", "정상어학원 일산분원")
  if (!candidateOrg) {
    const academyCampusRegex =
      /(?:^|[\s\r\n,()[\]])([가-힣A-Za-z0-9]{2,10}(?:\s+[가-힣A-Za-z0-9]{1,10}){1,3}\s*(?:캠퍼스|어학원|입시학원|보습학원|학원|분원))(?=[\s\r\n,()[\]]|$)/g;
    const academyMatches = Array.from(combinedText.matchAll(academyCampusRegex));
    for (const matchItem of academyMatches) {
      let cleaned = matchItem[1]
        .replace(/^(도박예방|부모교육|학부모교육|학부모|교원연수|교사연수|특강|강의|교육|연수|캠프|MBTI|진로|성교육|폭력예방|중독예방)+/i, "")
        .trim();
      if (cleaned && isValidOrganizationName(cleaned) && !INVALID_ORG_NAMES.has(cleaned)) {
        candidateOrg = cleaned;
        break;
      }
    }
  }

  // (6) 학교/유치원/어린이집 약칭(초교/중교/고교/얼집/초/중/고/대/유) 및 협회 패턴 매칭 (예: 수달초->수달초등학교, 미산중->미산중학교, 오동고->오동고등학교, 영산대->영산대학교, 오미유->오미유치원, OO얼집->OO어린이집)
  // - 1단계: 명확한 2글자 학교 접미사(초교/중교/고교/여고/여중/여대/얼집) 및 협회/학원 우선 탐색
  // - 2단계: 단독 1글자 약칭(초/중/고/대/유)은 서술어/어미('겪고', '끝난다고', '듣고' 등)가 절대 아니어야 하며,
  //          본문에 교육/출강 관련 맥락(학교, 교실, 학년, 반, 특강, 강의, 학생 등)이 존재할 때만 엄격하게 매칭
  if (!candidateOrg) {
    // 1단계: 명확한 학교 접미사
    const explicitSchoolAbbrRegex =
      /(?<=^|[\s\r\n,()[\]])([가-힣A-Za-z0-9]{1,5}(?:초교|중교|고교|여고|여중|여대|얼집)|[가-힣A-Za-z0-9]{2,6}(?:협회|학원))(?=[\s\r\n,()[\]]|$)/g;
    const explicitMatches = Array.from(combinedText.matchAll(explicitSchoolAbbrRegex));
    for (const matchItem of explicitMatches) {
      let cleaned = matchItem[1]
        .replace(/^(도박예방|부모교육|학부모교육|학부모|교원연수|교사연수|특강|강의|교육|연수|캠프|MBTI|진로|성교육|폭력예방|중독예방)+/i, "")
        .trim();
      if (cleaned && isValidOrganizationName(cleaned)) {
        candidateOrg = cleaned;
        break;
      }
    }
  }

  if (!candidateOrg) {
    // 2단계: 단독 1글자 초/중/고/대/유 매칭 (예: '수원(교) 상촌중S', '오산고S' 등)
    // 제목(cleanTitle)에 있는 학교 약칭은 즉시 허용하고, 본문(description)은 교육 관련 문맥이 있을 때 허용
    const hasEducationContext =
      /(?:초등학교|중학교|고등학교|대학교|유치원|어린이집|학교|교실|학년|반|교무실|행정실|학생|학부모|교사|선생님|특강|강의|강사료|교육|연수|출강|캠프|수업|\(교\))/i.test(
        combinedText
      );
    const searchTargetForShortSchool = hasEducationContext ? combinedText : cleanTitle;

    if (searchTargetForShortSchool) {
      const shortSchoolRegex =
        /(?<=^|[\s\r\n,()[\]])([가-힣]{1,4}(?:초|중|고|대|유)(?:[a-zA-Z]|\d+)?)(?=[\s\r\n,()[\]]|$)/g;
      const shortMatches = Array.from(searchTargetForShortSchool.matchAll(shortSchoolRegex));
      for (const matchItem of shortMatches) {
        let cleaned = matchItem[1]
          .replace(/^(도박예방|부모교육|학부모교육|학부모|교원연수|교사연수|특강|강의|교육|연수|캠프|MBTI|진로|성교육|폭력예방|중독예방)+/i, "")
          .trim();
        // '상촌중S', '오산고S' 등 끝에 붙은 영문 식별 기호나 번호 분리 (초/중/고/대/유 뒤의 알파벳/숫자)
        cleaned = cleaned.replace(/^([가-힣]{1,4}(?:초|중|고|대|유))(?:[a-zA-Z]|\d+)$/, "$1");

        // 서술어/어미('겪고', '끝난다고', '듣고', '먹고' 등) 및 비기관명 완벽 차단
        if (
          cleaned &&
          !isKoreanPredicateOrEnding(cleaned) &&
          isValidOrganizationName(cleaned)
        ) {
          candidateOrg = cleaned;
          break;
        }
      }
    }
  }

  // (7) location이 진짜 주소가 아닌 기관명(예: "청림중학교")이고 candidateOrg가 없다면 기관명으로 채택
  if (!candidateOrg && cleanLocation && !isLikelyAddress(cleanLocation) && isValidOrganizationName(cleanLocation)) {
    candidateOrg = cleanLocation;
  }

  // (8) 최종 단축 장소명 및 학교/유치원 약칭 정식 명칭 치환 (예: 수달초->수달초등학교, 미산중->미산중학교, 오동고->오동고등학교, 영산대->영산대학교, 오미유->오미유치원)
  if (candidateOrg) {
    const resolved = resolveShortLocationName(candidateOrg);
    result.organization = isValidOrganizationName(resolved) ? resolved : "";
  }

  // 한국 주소 패턴 (시/도 생략된 '화성시 동탄대로24길 112(영천동)' 형태까지 지원)
  const addressRegex =
    /((?:(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)(?:특별시|광역시|특별자치시|도|특별자치도)?\s+)?[가-힣]+(?:시|군|구)\s+[가-힣\s\d,()~-]+(?:로|길|동|읍|면|리)\s*[\d-]+(?:\s*\([^)]*\))?)/;
  const addressMatch = combinedText.match(addressRegex);
  if (addressMatch && !result.orgAddress) {
    const candAddr = sanitizeAddressField(addressMatch[1].trim());
    if (isLikelyAddress(candAddr)) {
      result.orgAddress = candAddr;
    }
  }

  // 3-1. 기관명이 등록되었으나 본문에 주소가 없는 경우 알려진 공식 교육기관 도로명 주소 자동 보완
  if (result.organization && !result.orgAddress) {
    const knownAddr =
      KNOWN_INSTITUTION_ADDRESS_MAP[result.organization] ||
      (candidateOrg ? KNOWN_INSTITUTION_ADDRESS_MAP[candidateOrg] : undefined);
    if (knownAddr) {
      result.orgAddress = knownAddr;
    }
  }

  // 4-0. 명시적 강의장소 라인 최우선 탐색
  // 예: ". 장소: 본교 3층 강당", "2. 장소: 본교 3층 강당", "○ 장소 : 본교 3층 강당", "ㅇ 교육장소 : 강의실", "강의장소 : 본교 3층 강당"
  for (const line of lines) {
    const explicitLocMatch = line.match(
      /^(?:[○※■▶•\-\*\·\s]|ㅇ\s+|\d+[\.)]|\.)*(?:\[?(?:강의|수업|진행|교육)?\s*장소\]?|장소)\s*[:=-]\s*(.+)/i
    );
    if (explicitLocMatch && explicitLocMatch[1]) {
      const val = explicitLocMatch[1].trim();
      // 해당 줄에 도로명/지번 주소가 포함되어 있고 기관주소가 아직 없다면 주소로 우선 배정
      const addrInVal = val.match(KOREAN_ADDRESS_REGEX);
      if (addrInVal && !result.orgAddress) {
        const candAddr = sanitizeAddressField(addrInVal[0].trim());
        if (isLikelyAddress(candAddr)) {
          result.orgAddress = candAddr;
        }
      }
      const room = cleanLectureRoomField(val);
      if (room) {
        result.lectureLocation = room;
        break; // 명시적 장소 태그를 찾았으면 최우선 확정!
      }
    }
  }

  // 4. 라인별 키워드 매칭 분석
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const prevLine = i > 0 ? lines[i - 1] : "";

    // 0) 파견/출강/방문/배정/안내 형태 (예: "도준호 경사님께서 나가신다고 합니다.", "도준호 경사 배정", "김철수 주무관 방문")
    if (!result.contactPerson || !isValidContactPerson(result.contactPerson)) {
      const dispatchMatch = line.match(
        /(?:^|[\s,()[\]])([가-힣]{2,4})\s*(경사|경위|경감|경정|총경|경장|순경|수사관|조사관|형사|소방[가-힣]{1,2}|주무관|사무관|서기관|선생님|교사|매니저|팀장|과장|대리|부장|차장|주임|실장|센터장|원장|교감|교장|연구원|선임|책임|수석|간사|지도사|상담사|복지사)(님)?\s*(?:께서|이|가)?\s*(?:나가신다고|나가십니다|나갑니다|오신다고|오십니다|옵니다|가신다고|가십니다|갑니다|진행하신다고|진행하십니다|진행합니다|출강하신다고|출강하십니다|출강|방문하신다고|방문하십니다|방문|참석하신다고|참석하십니다|참석|배정|담당|출장)/i
      );
      if (dispatchMatch && dispatchMatch[1]) {
        const extractedName = dispatchMatch[1].trim();
        if (isValidContactPerson(extractedName)) {
          const matchedTitle = dispatchMatch[2];
          const hasNim = Boolean(dispatchMatch[3]);
          if (matchedTitle === "교사" || matchedTitle === "선생님") {
            result.contactPerson = `${extractedName} 선생님`;
          } else if (/^(경사|경위|경감|경정|총경|경장|순경|수사관|조사관|형사)$/.test(matchedTitle)) {
            // 경찰 공무원 등은 '도준호 경사님'과 같이 존칭('님') 적용
            result.contactPerson = `${extractedName} ${matchedTitle}님`;
          } else if (hasNim) {
            result.contactPerson = `${extractedName} ${matchedTitle}님`;
          } else {
            result.contactPerson = `${extractedName} ${matchedTitle}`;
          }
        }
      }
    }

    // 1-0) 멀티라인 헤더 연계: 이전 줄이 연락처/담당자 헤더 라인인 경우 (예: "기관 연락처\n천무길 선생님", "연락처\n홍길동 선생님")
    if (!result.contactPerson || !isValidContactPerson(result.contactPerson)) {
      const isPrevContactHeader = /^(?:\[?(?:기관\s*연락처|학교\s*연락처|담당자\s*연락처|담당자\s*성함|담당자\s*성명|담당자\s*이름|담당자명|담당교사명|담당선생님명|담당자|담당교사|담당선생님|담당관|담당|인솔자|인솔교사|인솔|주무관|성함|성명|문의처|문의|연락처)\]?\s*[:=-]?\s*)$/i.test(prevLine);
      if (isPrevContactHeader) {
        const headerNextMatch = line.match(
          /^([가-힣]{2,4})\s*(선생님|교사|주무관(?:님)?|부장(?:님)?|팀장(?:님)?|과장(?:님)?|대리(?:님)?|차장(?:님)?|실장(?:님)?|원장(?:님)?|센터장(?:님)?|교감(?:선생님)?|교장(?:선생님)?)(?:\s*\([^)]+\))?$/
        );
        if (headerNextMatch && isValidContactPerson(headerNextMatch[1])) {
          const t = headerNextMatch[2];
          result.contactPerson = (t === "교사" || t === "선생님") ? `${headerNextMatch[1]} 선생님` : `${headerNextMatch[1]} ${t}`;
        } else {
          const simpleNameMatch = line.match(/^([가-힣]{2,4})(?:\s*\([^)]+\))?$/);
          if (simpleNameMatch && isValidContactPerson(simpleNameMatch[1])) {
            result.contactPerson = `${simpleNameMatch[1]} 선생님`;
          }
        }
      }
    }

    // 1-1) 직함이 앞에 오는 자기소개/안내 형태 (예: "도박예방교육 담당교사 이정민입니다", "담당교사 이정민입니다", "교사 이정민입니다", "인솔교사 김철수입니다", "담당경찰 도준호 경사입니다")
    if (!result.contactPerson || !isValidContactPerson(result.contactPerson)) {
      const titleBeforeNameMatch = line.match(
        /(?:담당교사|담임교사|인솔교사|담당선생님|담당경찰|인솔자|교사|선생님|주무관|경사|경위|경감|순경)\s*[:=-]?\s*([가-힣]{2,4})(?=\s*(?:입니다|이라고|라고\s*합|올림|드림|님)|[\s,()\[\].!?:;~-]|$)/i
      );
      if (titleBeforeNameMatch && titleBeforeNameMatch[1]) {
        const extractedName = titleBeforeNameMatch[1].trim();
        if (isValidContactPerson(extractedName)) {
          if (/교사|선생님/.test(line)) {
            result.contactPerson = `${extractedName} 선생님`;
          } else if (/경사|경위|경감|순경|경찰/.test(line)) {
            result.contactPerson = `${extractedName} 경사님`;
          } else {
            result.contactPerson = extractedName;
          }
        }
      }
    }

    // 1-2) 이름이 앞에 오는 자기소개/호칭 형태 (예: "도준호 경사님께서 나가신다고 합니다", "고려아카데미컨설팅 지은경 매니저라고 합니다", "지은경 매니저입니다", "이정민 교사입니다")
    if (!result.contactPerson || !isValidContactPerson(result.contactPerson)) {
      const introMatch = line.match(
        /([가-힣]{2,4})\s*(경사|경위|경감|경정|총경|경장|순경|수사관|조사관|형사|소방[가-힣]{1,2}|주무관|사무관|서기관|지도사|상담사|복지사|매니저|팀장|과장|대리|부장|차장|주임|실장|센터장|담당자|선생님|교사|연구원|선임|책임|수석|이사|대표)(님)?(?:라고\s*합|입니다|이라고|이|가)/i
      );
      if (introMatch && introMatch[1]) {
        let extractedName = introMatch[1].trim();
        extractedName = extractedName.replace(/(?:입니다|이라고|라고|올림|드림)$/, "").trim();
        if (isValidContactPerson(extractedName)) {
          const matchedTitle = introMatch[2];
          const hasNim = Boolean(introMatch[3]);
          if (matchedTitle === "교사" || matchedTitle === "선생님") {
            result.contactPerson = `${extractedName} 선생님`;
          } else if (/^(경사|경위|경감|경정|총경|경장|순경|수사관|조사관|형사)$/.test(matchedTitle)) {
            result.contactPerson = `${extractedName} ${matchedTitle}님`;
          } else if (hasNim) {
            result.contactPerson = `${extractedName} ${matchedTitle}님`;
          } else {
            result.contactPerson = `${extractedName} ${matchedTitle}`;
          }
        }
      }
    }

    // 1-3) 단독 줄 또는 줄 내 [이름 2~4자] + [직함] (예: "천무길 선생님", "천무길 선생님 (진로진학부장)", "천무길 교사", "홍길동 주무관님")
    if (!result.contactPerson || !isValidContactPerson(result.contactPerson)) {
      const nameWithTitleMatch = line.match(
        /(?:^|[\s,()[\]])([가-힣]{2,4})\s*(선생님|교사|주무관(?:님)?|부장(?:님)?|팀장(?:님)?|과장(?:님)?|대리(?:님)?|차장(?:님)?|주임(?:님)?|실장(?:님)?|센터장(?:님)?|원장(?:님)?|교감(?:선생님)?|교장(?:선생님)?|경사(?:님)?|경위(?:님)?|경감(?:님)?)(?=\s*(?:\([^)]+\)|입니다|이라고|라고|올림|드림|님)|[\s,()\[\].!?:;~-]|$)/i
      );
      if (nameWithTitleMatch && isValidContactPerson(nameWithTitleMatch[1])) {
        const extractedName = nameWithTitleMatch[1].trim();
        const matchedTitle = nameWithTitleMatch[2];
        if (matchedTitle === "교사" || matchedTitle === "선생님") {
          result.contactPerson = `${extractedName} 선생님`;
        } else if (/^(경사|경위|경감|경정|총경|경장|순경|수사관)$/.test(matchedTitle.replace(/님$/, ""))) {
          result.contactPerson = `${extractedName} ${matchedTitle.replace(/님$/, "")}님`;
        } else {
          result.contactPerson = `${extractedName} ${matchedTitle}`;
        }
      }
    }

    // 2) 명시적 담당자 라벨 형태 (예: "담당자 : 박민혜 선생님", "담당자명: 고미원", "담당: 박민혜", "담당자: 도준호 경사님", "인솔교사 : 김철수 주무관")
    //    주의: "담당자명: 고미원"에서 "담당" 뒤의 "자명"을 이름으로 오인하지 않도록 긴 라벨 우선 매칭 및 라벨-이름 사이 구분자 필수화
    if (!result.contactPerson || !isValidContactPerson(result.contactPerson)) {
      const contactMatch = line.match(
        /(?:^|[\s\[○※■▶•\-\*\·\d.)(,:;/])\[?(?:담당자\s*성함|담당자\s*성명|담당자\s*이름|담당자명|담당교사명|담당선생님명|인솔자명|인솔교사명|담당자|담당교사|담당선생님|담당경찰|담당관|담당|인솔자|인솔교사|인솔|주무관|성함|성명|문의처|문의)\]?(?:\s*[:=-]\s*|\s+)([가-힣]{2,4})(?:\s*(경사|경위|경감|경정|총경|경장|순경|수사관|조사관|형사|소방[가-힣]{1,2}|주무관|사무관|서기관|선생님|교사|매니저|팀장|과장|대리|부장|차장|주임|실장|원장|센터장|교감|교장|연구원|선임|책임|지도사|상담사)(님)?)?/i
      );
      if (contactMatch && contactMatch[1]) {
        let candidateName = contactMatch[1].trim();
        candidateName = candidateName.replace(/(?:입니다|이라고|라고|올림|드림)$/, "").trim();
        // 단독 직함("교사", "담당자", "중학교" 등)이 아닌 실제 유효한 이름인 경우에만 배정
        if (isValidContactPerson(candidateName)) {
          const matchedTitle = contactMatch[2];
          const hasNim = Boolean(contactMatch[3]);
          if (matchedTitle === "교사" || matchedTitle === "선생님" || line.includes("교사") || line.includes("선생님")) {
            result.contactPerson = `${candidateName} 선생님`;
          } else if (matchedTitle && /^(경사|경위|경감|경정|총경|경장|순경|수사관|조사관|형사)$/.test(matchedTitle)) {
            result.contactPerson = `${candidateName} ${matchedTitle}님`;
          } else if (matchedTitle) {
            result.contactPerson = `${candidateName} ${matchedTitle}${hasNim ? "님" : ""}`;
          } else {
            result.contactPerson = candidateName;
          }
        }
      }
    }

    // 방문장소 (교무실, 행정실, 로비, 본관 등)
    if (!result.visitLocation && /^(?:\[?(?:방문|대기|접견|인솔|도착|집합)\s*(?:장소|처)?\]?\s*[:=-]\s*)(.+)/i.test(line)) {
      const match = line.match(/^(?:\[?(?:방문|대기|접견|인솔|도착|집합)\s*(?:장소|처)?\]?\s*[:=-]\s*)(.+)/i);
      if (match && match[1]) {
        const val = match[1].trim();
        // 시간 표현(예: "21:20", "오후 2시", "14:00", "30분 전 도착", "2026.11.19" 등)은 방문장소가 아니므로 제외
        const isTimeFormat =
          /^(?:(?:\d{1,2}[:시])|(?:\d{1,2}\s*분)|오전|오후|\d{4}[-./])/.test(val) ||
          /(?:\d{1,2}:\d{2}|\d{1,2}시|\d+분\s*전\s*도착)/.test(val);
        if (!isTimeFormat) {
          result.visitLocation = val;
        }
      }
    } else if (!result.visitLocation && /(교무실|행정실|당직실|경비실|1층\s*로비|본관)/i.test(line)) {
      result.visitLocation = line;
    }

    // 강의장소 (주소가 아닌 건물 실내 공간: 몇 층, 어느 실 - 교실, 과학실, 시청각실 등)
    if (!result.lectureLocation) {
      // 해당 줄에 도로명/지번 주소가 포함되어 있고 기관주소가 아직 비어있다면 주소 추출 배정
      const addrInLine = line.match(KOREAN_ADDRESS_REGEX);
      if (addrInLine && !result.orgAddress) {
        const candAddr = sanitizeAddressField(addrInLine[0].trim());
        if (isLikelyAddress(candAddr)) {
          result.orgAddress = candAddr;
        }
      }

      const extractedRoom = cleanLectureRoomField(line);
      if (extractedRoom) {
        result.lectureLocation = extractedRoom;
      }
    }

    // 주차 정보
    if (!result.parking && /^(?:\[?(?:주차|차량)\]?\s*[:=-]\s*)(.+)/i.test(line)) {
      const match = line.match(/^(?:\[?(?:주차|차량)\]?\s*[:=-]\s*)(.+)/i);
      if (match) result.parking = match[1].trim();
    } else if (!result.parking && /(주차\s*가능|사전\s*등록|차량\s*번호|주차\s*불가|운동장\s*주차)/i.test(line)) {
      result.parking = line;
    }

    // 준비물
    if (!result.supplies && /^(?:\[?(?:준비물|지참|교재|재료|노트북)\]?\s*[:=-]\s*)(.+)/i.test(line)) {
      const match = line.match(/^(?:\[?(?:준비물|지참|교재|재료|노트북)\]?\s*[:=-]\s*)(.+)/i);
      if (match) result.supplies = match[1].trim();
    }

    // 참고사항/특이사항
    if (/^(?:\[?(?:참고|비고|유의사항|특이사항|메모|참고사항)\]?\s*[:=-]\s*)(.+)/i.test(line)) {
      const match = line.match(/^(?:\[?(?:참고|비고|유의사항|특이사항|메모|참고사항)\]?\s*[:=-]\s*)(.+)/i);
      if (match) result.notes = match[1].trim();
    }
  }

  // 담당자명이 아직 비어있거나 단독 직함 등 무효한 경우, 전화번호 바로 앞/뒤의 한글 이름(+직함) 추출 시도
  if ((!result.contactPerson || !isValidContactPerson(result.contactPerson)) && result.contactPhone1) {
    const phoneParts = combinedText.split(result.contactPhone1);
    const rawBeforePhone = phoneParts[0] || "";
    const rawAfterPhone = phoneParts.slice(1).join(result.contactPhone1) || "";
    const nameNearPhone = rawBeforePhone
      .trim()
      .match(/(?:^|[\s\r\n,()[\]:;~\-/|｜¦·•])([가-힣]{2,4})(?:\s*(경사|경위|경감|경정|총경|경장|순경|수사관|조사관|형사|선생님|주무관|교사|부장|팀장|간사|대리|과장|실장|원장|센터장|교감|교장)(?:님)?)?[\s:,-]*$/);
    if (nameNearPhone && nameNearPhone[1]) {
      let candidateName = nameNearPhone[1].trim();
      candidateName = candidateName.replace(/(?:입니다|이라고|라고|올림|드림)$/, "").trim();
      // 기관명(청림중학교 등)의 일부이거나 기관 접미사로 끝나는 경우 제외
      const isOrgNameSub =
        (result.organization && result.organization.includes(candidateName)) ||
        (candidateOrg && candidateOrg.includes(candidateName));
      if (isValidContactPerson(candidateName) && !isOrgNameSub) {
        const matchedTitle = nameNearPhone[2];
        if (matchedTitle === "교사" || matchedTitle === "선생님" || rawBeforePhone.includes("교사") || rawBeforePhone.includes("선생님")) {
          result.contactPerson = `${candidateName} 선생님`;
        } else if (matchedTitle && /^(경사|경위|경감|경정|총경|경장|순경|수사관|조사관|형사)$/.test(matchedTitle)) {
          result.contactPerson = `${candidateName} ${matchedTitle}님`;
        } else if (matchedTitle) {
          result.contactPerson = `${candidateName} ${matchedTitle}`;
        } else {
          result.contactPerson = candidateName;
        }
      }
    } else {
      // 전화번호 바로 뒤에 이름이 오는 패턴 (예: "010-4549-8885 김정서", "010-4549-8885 (김정서 선생님)")
      const nameAfterPhoneMatch = rawAfterPhone
        .trim()
        .match(/^[\s,()[\]:;~-]*([가-힣]{2,4})(?:\s*(경사|경위|경감|경정|총경|경장|순경|수사관|조사관|형사|선생님|주무관|교사|부장|팀장|간사|대리|과장|실장|원장|센터장|교감|교장)(?:님)?)?(?=[\s\r\n,()[\]:;~\-/|｜¦·•]|$)/);
      if (nameAfterPhoneMatch && nameAfterPhoneMatch[1]) {
        let candidateName = nameAfterPhoneMatch[1].trim();
        candidateName = candidateName.replace(/(?:입니다|이라고|라고|올림|드림)$/, "").trim();
        const isOrgNameSub =
          (result.organization && result.organization.includes(candidateName)) ||
          (candidateOrg && candidateOrg.includes(candidateName));
        if (isValidContactPerson(candidateName) && !isOrgNameSub) {
          const matchedTitle = nameAfterPhoneMatch[2];
          if (matchedTitle === "교사" || matchedTitle === "선생님") {
            result.contactPerson = `${candidateName} 선생님`;
          } else if (matchedTitle && /^(경사|경위|경감|경정|총경|경장|순경|수사관|조사관|형사)$/.test(matchedTitle)) {
            result.contactPerson = `${candidateName} ${matchedTitle}님`;
          } else if (matchedTitle) {
            result.contactPerson = `${candidateName} ${matchedTitle}`;
          } else {
            result.contactPerson = candidateName;
          }
        }
      }
    }
  }

  // 본문 전체에서 출강/파견/배정 형태 전역 fallback 탐색 (예: 본문 중간에 "도준호 경사님께서 나가신다고 합니다", "도준호 경사님 배정" 등이 있는 경우)
  if (!result.contactPerson || !isValidContactPerson(result.contactPerson)) {
    const globalDispatchMatch = combinedText.match(
      /(?:^|[\s,()[\]])([가-힣]{2,4})\s*(경사|경위|경감|경정|총경|경장|순경|수사관|조사관|형사|소방[가-힣]{1,2}|주무관|사무관|선생님|교사|매니저|팀장|과장)(님)?\s*(?:께서|이|가)?\s*(?:나가신다고|나가십니다|나갑니다|오신다고|오십니다|옵니다|가신다고|가십니다|갑니다|진행하신다고|진행하십니다|진행합니다|출강하신다고|출강하십니다|출강|방문하신다고|방문하십니다|방문|참석하신다고|참석하십니다|참석|배정|담당|출장)/i
    );
    if (globalDispatchMatch && globalDispatchMatch[1]) {
      const gName = globalDispatchMatch[1].trim();
      if (isValidContactPerson(gName)) {
        const gTitle = globalDispatchMatch[2];
        const gHasNim = Boolean(globalDispatchMatch[3]);
        if (gTitle === "교사" || gTitle === "선생님") {
          result.contactPerson = `${gName} 선생님`;
        } else if (/^(경사|경위|경감|경정|총경|경장|순경|수사관|조사관|형사)$/.test(gTitle)) {
          result.contactPerson = `${gName} ${gTitle}님`;
        } else if (gHasNim) {
          result.contactPerson = `${gName} ${gTitle}님`;
        } else {
          result.contactPerson = `${gName} ${gTitle}`;
        }
      }
    }
  }

  // 본문 전체에서 성함+경찰/공무원 직급 단독 형태 전역 fallback 탐색 (예: "여청과 도준호 경사님", "도준호 경사")
  if (!result.contactPerson || !isValidContactPerson(result.contactPerson)) {
    const globalOfficerMatch = combinedText.match(
      /(?:^|[\s,()[\]])([가-힣]{2,4})\s*(경사|경위|경감|경정|총경|경장|순경|수사관|소방교|소방장|소방위)(님)?(?=[\s,()\[\].!?:;~-]|$)/i
    );
    if (globalOfficerMatch && globalOfficerMatch[1]) {
      const oName = globalOfficerMatch[1].trim();
      if (isValidContactPerson(oName)) {
        const oTitle = globalOfficerMatch[2];
        result.contactPerson = `${oName} ${oTitle}님`;
      }
    }
  }

  // 본문 전체에서 [이름] 선생님 / [이름] 교사 / [이름] 주무관 형태 전역 fallback 탐색 (예: "천무길 선생님", "천무길 교사")
  if (!result.contactPerson || !isValidContactPerson(result.contactPerson)) {
    const globalNameTeacherMatch = combinedText.match(
      /(?:^|[\s,()[\]])([가-힣]{2,4})\s*(선생님|교사|주무관(?:님)?|경사(?:님)?|경위(?:님)?|경감(?:님)?)(?=\s*(?:\([^)]+\)|입니다|이라고|라고\s*합|올림|드림|님)|[\s,()\[\].!?:;~-]|$)/i
    );
    if (globalNameTeacherMatch && isValidContactPerson(globalNameTeacherMatch[1])) {
      const gName = globalNameTeacherMatch[1].trim();
      const gTitle = globalNameTeacherMatch[2];
      if (gTitle === "교사" || gTitle === "선생님") {
        result.contactPerson = `${gName} 선생님`;
      } else if (/^(경사|경위|경감|경정|총경|경장|순경|수사관)$/.test(gTitle.replace(/님$/, ""))) {
        result.contactPerson = `${gName} ${gTitle.replace(/님$/, "")}님`;
      } else {
        result.contactPerson = `${gName} ${gTitle}`;
      }
    }
  }

  // 본문 전체에서 교사/선생님 형태 전역 fallback 탐색
  if (!result.contactPerson || !isValidContactPerson(result.contactPerson)) {
    const globalTeacherMatch = combinedText.match(
      /(?:담당교사|담임교사|인솔교사|담당선생님|교사|선생님)\s*[:=-]?\s*([가-힣]{2,4})(?=\s*(?:입니다|이라고|라고\s*합|올림|드림|님)|[\s,()\[\].!?:;~-]|$)/i
    );
    if (globalTeacherMatch && globalTeacherMatch[1]) {
      const gName = globalTeacherMatch[1].trim();
      if (isValidContactPerson(gName)) {
        result.contactPerson = `${gName} 선생님`;
      }
    }
  }

  // 기관명이 아직 비어있다면 제목에서 불필요 태그 제거 후 학교/기관 형태인 경우에만 추출
  if (!result.organization && title) {
    const cleanTitle = title.replace(/\[.*?\]|\(.*?\)/g, "").trim();

    // 1단계: 제목에서 주제/과목 키워드 및 번호/차수를 제외한 연속 구문이 학원/캠퍼스/학교 등으로 끝나는지 복합 명칭 우선 점검
    // (예: "잉글루 관악구 인헌 캠퍼스 부모교육" -> "잉글루 관악구 인헌 캠퍼스")
    const titleWithoutTopic = cleanTitle
      .replace(/^(도박예방|사이버도박|부모교육|학부모교육|학부모|교원연수|교사연수|특강|강의|교육|연수|캠프|MBTI|진로|성교육|폭력예방|중독예방|\d+차|\d+기|\d+회)\s*/i, "")
      .replace(/\s*(도박예방|사이버도박|부모교육|학부모교육|학부모|교원연수|교사연수|특강|강의|교육|연수|캠프|MBTI|진로|성교육|폭력예방|중독예방|\d+차|\d+기|\d+회)$/i, "")
      .trim();

    if (
      titleWithoutTopic &&
      titleWithoutTopic.length >= 2 &&
      /(?:캠퍼스|어학원|입시학원|보습학원|학원|분원|초등학교|중학교|고등학교|대학교|유치원|어린이집|센터|복지관|도서관|초교|중교|고교|초|중|고|대|유)$/.test(titleWithoutTopic) &&
      isValidOrganizationName(titleWithoutTopic) &&
      !INVALID_ORG_NAMES.has(titleWithoutTopic)
    ) {
      result.organization = resolveShortLocationName(titleWithoutTopic);
    } else {
      const words = cleanTitle.split(/[\s\r\n]+/);
      for (const word of words) {
        if (isValidOrganizationName(word) && !INVALID_ORG_NAMES.has(word)) {
          const isShortSuffix = ["초", "중", "고", "대", "유"].some((sfx) => word.endsWith(sfx));
          const isFullSuffix = [
            "얼집", "초교", "중교", "고교", "학교", "유치원", "어린이집", "센터",
            "복지관", "도서관", "수련관", "문화의집", "문화관", "박물관", "미술관", "과학관", "기념관", "체육관", "회관",
            "연수원", "진흥원", "교육원", "문화원", "연구원", "학원", "대학원", "의료원", "개발원", "평가원", "보육원", "요양원",
            "교육청", "지원청", "시청", "구청", "군청", "경찰서", "소방서", "공단", "공사", "재단", "협회",
            "이엔에스", "E&S", "홀딩스", "주식회사", "(주)"
          ].some((sfx) => word.endsWith(sfx));

          // 단독 초/중/고/대/유는 2~4글자일 때만 학교 약칭으로 인정
          if ((isShortSuffix && word.length >= 2 && word.length <= 4) || (isFullSuffix && word.length >= 2)) {
            result.organization = resolveShortLocationName(word);
            break;
          }
        }
      }
    }

    // 제목에서 기관명이 채워진 후에도 주소가 비어있다면 알려진 기관 주소 매핑 확인
    if (result.organization && !result.orgAddress) {
      const knownAddr = KNOWN_INSTITUTION_ADDRESS_MAP[result.organization];
      if (knownAddr) {
        result.orgAddress = knownAddr;
      }
    }
  }

  // 4-9. 강의대상연령/학년 (target_age_or_grade) 및 강의대상인원 (target_headcount) 추출
  result.targetAgeOrGrade = extractTargetAgeOrGrade(combinedText, result.organization);
  result.targetHeadcount = extractTargetHeadcount(combinedText);

  // 5. 구글 일정표 본문(description) 중 핵심 추출 항목에 포함되지 않은 나머지 내용을 참고사항(notes)에 통합
  const descLines = cleanDesc
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const noteLines: string[] = [];

  for (const dLine of descLines) {
    // 1~7번 표준 번호 헤더 줄(예: "1. 기관명", "5. 방문장소(대기장소)")은 참고사항에서 제외
    if (isNumberedLectureHeaderLine(dLine) !== null) {
      continue;
    }

    // 시스템이 자동 생성한 빈 태그 줄(예: "[방문장소]", "[담당자] ()")은 제외
    if (
      /^\[(기관명|주소|담당자|방문장소|강의장소|대상연령|대상학년|강의대상|강의대상연령\/학년|대상인원|강의대상인원|강사료|주차|준비물|참고사항)\]\s*(?:\(\s*\))?$/.test(
        dLine
      )
    ) {
      continue;
    }

    // 앞부분의 불릿 기호(○, ※, ■, ▶, •, -, *, ·) 및 번호(1., 1) 등)를 제거한 텍스트
    const bulletStripped = dLine.replace(/^[○※■▶•\-\*\·\d.)\s]+/, "").trim();

    // 1. 기관명 줄인지 판별 (예: "○ 기관명: 안양대학교", "장소 : 다원초등학교", "[기관명] 다원초등학교")
    const orgStripped = bulletStripped
      .replace(/^(?:\[?(?:기관명|학교명|장소|기관)\]?\s*[:=-]?\s*)/i, "")
      .trim();
    if (
      result.organization &&
      (dLine === result.organization ||
        bulletStripped === result.organization ||
        orgStripped === result.organization ||
        resolveShortLocationName(orgStripped) === result.organization)
    ) {
      continue;
    }

    // 2. 기관주소 줄인지 판별 (예: "※ 기관 주소 : 경기도 안양시...", "화성시 동탄대로24길 112(영천동)")
    const addrStripped = bulletStripped
      .replace(/^(?:\[?(?:기관주소|주소|위치|도로명주소|지번주소)\]?\s*[:=-]?\s*)/i, "")
      .trim();
    const addrOnlyMatch = addrStripped.match(addressRegex);
    if (
      (result.orgAddress && (dLine.includes(result.orgAddress) || addrStripped.includes(result.orgAddress))) ||
      (addrOnlyMatch && addrOnlyMatch[0].trim() === addrStripped)
    ) {
      continue;
    }

    // 3. 일시/교육일정 줄인지 판별 (예: "○ 교육일정: 2026년 11월 23일(월) 14:00 ~ 15:00")
    if (/^(?:교육일정|일정|일시|교육일시|강의일시|시간|일자|날짜)\s*[:=-]/i.test(bulletStripped)) {
      continue;
    }

    // 4. 담당자 및 담당자연락처 줄인지 판별 (예: "○ 담당자: 홍길동 010-5245-9452", "담당자명: 고미원", "010-7112-7987", "기관 연락처")
    let contactStripped = bulletStripped
      .replace(
        /^(?:\[?(?:기관\s*연락처|학교\s*연락처|담당자\s*연락처|담당자\s*성함|담당자\s*성명|담당자\s*이름|담당자명|담당교사명|담당선생님명|인솔자명|인솔교사명|담당자|담당교사|담당선생님|담당관|담당|인솔자|인솔교사|인솔|주무관|성함|성명|연락처|전화번호|전화|휴대폰|핸드폰|문의처|문의)\]?\s*[:=-]?\s*)/i,
        ""
      )
      .trim();
    if (result.contactPerson) {
      const basePerson = result.contactPerson.split(/\s+/)[0];
      contactStripped = contactStripped
        .replace(result.contactPerson, "")
        .replace(basePerson, "");
    }
    contactStripped = contactStripped
      .replace(/(?:경사님|경위님|경감님|주무관님|팀장님|과장님|선생님|경사|경위|경감|경정|총경|경장|순경|수사관|조사관|형사|소방[가-힣]{1,2}|주무관|사무관|서기관|교사|부장|팀장|간사|대리|과장|실장|원장|센터장|교감|교장|지도사|상담사)/g, "");

    // 💡 중요: 연락처1과 연락처2에 이미 배정된 번호만 줄에서 제거합니다.
    // 배정되지 않은 나머지 번호(3번째 이상)는 제거하지 않으므로 contactStripped에 남아 7번 참고사항(notes)에 그대로 보존됩니다!
    if (result.contactPhone1) {
      const p1Digits = result.contactPhone1.replace(/\D/g, "");
      contactStripped = contactStripped
        .replace(result.contactPhone1, "")
        .replace(p1Digits, "");
    }
    if (result.contactPhone2) {
      const p2Digits = result.contactPhone2.replace(/\D/g, "");
      contactStripped = contactStripped
        .replace(result.contactPhone2, "")
        .replace(p2Digits, "");
    }

    contactStripped = contactStripped
      .replace(/[\s/:,()[\]-]+/g, "")
      .trim();
    if (contactStripped === "") {
      continue;
    }

    // 5. 방문장소 줄인지 판별
    const visitStripped = bulletStripped
      .replace(/^(?:\[?(?:방문|대기|접견|인솔|도착|집합)\s*(?:장소|처)?\]?\s*[:=-]?\s*)/i, "")
      .trim();
    if (
      result.visitLocation &&
      (dLine === result.visitLocation || visitStripped === result.visitLocation)
    ) {
      continue;
    }

    // 6. 강의장소 줄인지 판별 (줄 전체가 강의장소만 나타내는 경우만 제외하고, 긴 안내문은 참고사항에 유지)
    const lectureLocStripped = bulletStripped
      .replace(/^(?:\[?(?:강의|수업|진행|교육)?\s*장소\]?|장소)\s*[:=-]?\s*/i, "")
      .trim();
    if (
      result.lectureLocation &&
      (dLine === result.lectureLocation ||
        bulletStripped === result.lectureLocation ||
        lectureLocStripped === result.lectureLocation ||
        cleanLectureRoomField(dLine) === result.lectureLocation ||
        cleanLectureRoomField(bulletStripped) === result.lectureLocation)
    ) {
      continue;
    }

    // 7. 강의대상연령/학년 또는 강의대상인원 단독 줄인지 판별
    const targetStripped = bulletStripped
      .replace(
        /^(?:\[?(?:강의\s*대상\s*연령\s*\/?\s*학년|강의\s*대상\s*인원|교육\s*대상|강의\s*대상|대상\s*연령|대상\s*학년|대상\s*인원|참석\s*인원|수강\s*인원|예상\s*인원|인원수|학년|연령|대상|인원)\]?\s*[:=-]?\s*)/i,
        ""
      )
      .trim();
    if (
      (result.targetAgeOrGrade &&
        (dLine === result.targetAgeOrGrade ||
          bulletStripped === result.targetAgeOrGrade ||
          targetStripped === result.targetAgeOrGrade)) ||
      (result.targetHeadcount &&
        (dLine === result.targetHeadcount ||
          bulletStripped === result.targetHeadcount ||
          targetStripped === result.targetHeadcount))
    ) {
      continue;
    }
    if (result.targetAgeOrGrade && result.targetHeadcount) {
      const combinedTarget = targetStripped
        .replace(result.targetAgeOrGrade, "")
        .replace(result.targetHeadcount, "")
        .replace(/[\s/:,()[\]·•|-]+/g, "")
        .trim();
      if (combinedTarget === "") {
        continue;
      }
    }

    // 8. 강사료 단독 줄인지 판별
    if (result.fee && result.fee > 0) {
      const feeFormatted = `${result.fee.toLocaleString("ko-KR")}원`;
      const feeStripped = bulletStripped
        .replace(/^(?:\[?(?:강사료|강의료|수당|비용|입금액|금액)\]?\s*[:=-]?\s*)/i, "")
        .trim();
      if (
        dLine === feeFormatted ||
        bulletStripped === feeFormatted ||
        feeStripped === feeFormatted ||
        feeStripped === `${result.fee}원` ||
        feeStripped === result.fee.toLocaleString("ko-KR")
      ) {
        continue;
      }
    }

    // 1~6번 항목에 해당하지 않는 나머지 모든 줄은 '[참고사항]' 등 접두어만 정리하여 7번 참고사항에 추가
    const cleanedNoteLine = cleanHtmlToPlainText(
      dLine.replace(/^(?:\[?(?:참고사항|참고|비고|유의사항|특이사항|메모)\]?\s*[:=-]\s*)/i, "").trim()
    );
    if (cleanedNoteLine && !noteLines.includes(cleanedNoteLine)) {
      noteLines.push(cleanedNoteLine);
    }
  }

  // 💡 [규칙 3 보장] 연락처1, 연락처2에 배정되지 않은 나머지 번호가 7번 참고사항에 누락되지 않도록 확인 및 추가
  for (const extraP of extraPhones) {
    const extraDigits = extraP.replace(/\D/g, "");
    const isAlreadyInNotes = noteLines.some((l) => l.replace(/\D/g, "").includes(extraDigits));
    if (!isAlreadyInNotes) {
      noteLines.push(`기타 연락처: ${extraP}`);
    }
  }

  if (noteLines.length > 0) {
    result.notes = noteLines.join("\n");
  }

  // 만약 본문이 1~8번 번호 포맷으로 작성되어 있다면 각 번호의 항목 값을 최우선 반영
  const structured = parseStructuredLectureSections(cleanDesc);
  if (structured && structured.isStructured) {
    if (structured.organization) result.organization = structured.organization;
    if (structured.orgAddress) result.orgAddress = structured.orgAddress;
    if (structured.contactPerson && isValidContactPerson(structured.contactPerson)) {
      result.contactPerson = structured.contactPerson;
    }
    if (structured.contactPhone1) result.contactPhone1 = structured.contactPhone1;
    if (structured.contactPhone2) result.contactPhone2 = structured.contactPhone2;
    if (structured.visitLocation) result.visitLocation = structured.visitLocation;
    if (structured.lectureLocation) result.lectureLocation = structured.lectureLocation;
    if (structured.fee && structured.fee > 0) result.fee = structured.fee;
    result.notes = structured.notes;
  }

  // 연락처1과 연락처2가 동일하다면 두 번 기록하지 않고 연락처2를 비움
  if (
    result.contactPhone1 &&
    result.contactPhone2 &&
    result.contactPhone1.replace(/\D/g, "") === result.contactPhone2.replace(/\D/g, "")
  ) {
    result.contactPhone2 = "";
  }

  // 강의 주제(lectureTopic) 추출
  result.lectureTopic = extractLectureTopic(cleanTitle, cleanDesc, result.organization);

  return result;
}

/**
 * 기존에 저장된 참고사항(existingNotes, parking, supplies)과
 * 구글 캘린더 본문(rawDescription)에서 1~6번 항목을 제외하고 추출한 참고사항(reparsedNotes)을
 * 중복 없이 줄바꿈(\n)으로 병합합니다.
 */
export function mergeNotesWithReparsed(
  existingNotes?: string,
  reparsedNotes?: string,
  parking?: string,
  supplies?: string,
  lectureLocation?: string
): string {
  const lines: string[] = [];
  const structuredExisting = parseStructuredLectureSections(existingNotes);
  const structuredReparsed = parseStructuredLectureSections(reparsedNotes);
  const cleanExisting = cleanHtmlToPlainText(
    structuredExisting?.isStructured ? structuredExisting.notes : existingNotes
  );
  const cleanReparsed = cleanHtmlToPlainText(
    structuredReparsed?.isStructured ? structuredReparsed.notes : reparsedNotes
  );

  const isLectureLocationLine = (line: string): boolean => {
    if (!lectureLocation) return false;
    const stripped = line
      .replace(/^[○※■▶•\-\*\·\d.)\s]+/, "")
      .replace(/^(?:\[?(?:강의|수업|진행|교육)?\s*장소\]?|장소)\s*[:=-]?\s*/i, "")
      .trim();
    return (
      line === lectureLocation ||
      stripped === lectureLocation ||
      cleanLectureRoomField(line) === lectureLocation
    );
  };

  const addLine = (text?: string) => {
    if (!text) return;
    cleanHtmlToPlainText(text)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .forEach((l) => {
        if (isNumberedLectureHeaderLine(l) !== null) return; // 1~7번 헤더 줄 제외
        if (isLectureLocationLine(l)) return; // 강의장소로 이미 추출된 줄은 참고사항에 중복 추가하지 않음
        if (!lines.some((existing) => existing === l)) {
          lines.push(l);
        }
      });
  };

  // 원문(rawDescription)의 1~6번 외 나머지 줄들을 순서대로 먼저 배치
  addLine(cleanReparsed);
  // 기존 주차/준비물/참고사항에 추가로 입력된 내용이 있으면 누락 없이 병합
  if (parking && !cleanReparsed.includes(parking) && !cleanExisting.includes(parking)) {
    addLine(`주차: ${parking}`);
  }
  if (supplies && !cleanReparsed.includes(supplies) && !cleanExisting.includes(supplies)) {
    addLine(`준비물: ${supplies}`);
  }
  addLine(cleanExisting);

  return lines.join("\n");
}

/**
 * 일정 제목(summary) 끝에 표시된 강의 개수 `(N)` 추출 (없으면 기본값 1)
 * 예: "[강의] 동탄초등학교 (4)" -> 4, "동탄초등학교(2)" -> 2, "[강의] 동탄초등학교" -> 1
 */
export function extractLectureCountFromSummary(summary?: string): number {
  if (!summary) return 1;
  const match = summary.trim().match(/\((\d+)\)\s*$/);
  if (match && match[1]) {
    const num = parseInt(match[1], 10);
    if (num >= 1 && num <= 30) {
      return num;
    }
  }
  return 1;
}

/**
 * 일정 제목(summary) 끝에 연속강의 개수 `(N)`을 부착/갱신하는 헬퍼
 * - count가 2 이상이면 제목 끝에 ` (N)` 표시 (예: "[강의] 동탄초등학교 (4)")
 * - 이미 끝에 `(숫자)`가 있었다면 중복 부착하지 않고 새 숫자로 교체
 */
export function applyLectureCountToSummary(baseSummary: string, count: number): string {
  const cleaned = (baseSummary || "")
    .trim()
    .replace(/\s*\(\d+\)\s*$/, "")
    .trim();
  if (!cleaned) {
    return count > 1 ? `[강의] 출강 (${count})` : "[강의] 출강";
  }
  return count > 1 ? `${cleaned} (${count})` : cleaned;
}

/**
 * 날짜/시간 문자열에서 한국 시간(KST) 기준 YYYY-MM-DD 날짜 문자열과 시각(HH:mm) 추출 헬퍼
 */
function parseLectureDateTimeInfo(dt?: string): {
  dateStr: string;
  timeStr: string;
  ms: number;
} | null {
  if (!dt) return null;
  const trimmed = dt.trim();
  const parsed = new Date(trimmed);
  if (isNaN(parsed.getTime())) return null;

  // 타임존 표기(Z 또는 +09:00)가 없는 로컬 ISO 형태("YYYY-MM-DDTHH:mm...")인 경우 문자열에서 직접 추출
  const localMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (localMatch && !trimmed.endsWith("Z")) {
    return {
      dateStr: localMatch[1],
      timeStr: localMatch[2],
      ms: parsed.getTime(),
    };
  }

  // UTC("...Z") 등인 경우 한국 시간(UTC+9) 기준으로 날짜/시각 계산
  const kstDate = new Date(parsed.getTime() + 9 * 60 * 60 * 1000);
  const iso = kstDate.toISOString();
  return {
    dateStr: iso.substring(0, 10),
    timeStr: iso.substring(11, 16),
    ms: parsed.getTime(),
  };
}

/**
 * 강의 일정 객체에서 정규화된 유효 기관명(학교/기관)을 추출하는 헬퍼
 * - 약칭(예: '동탄초' -> '동탄초등학교')을 정식 명칭으로 변환 후 유효성 검증 수행
 */
function extractCanonicalOrganization(item: Partial<LectureItem>): string {
  let rawOrg = (item.organization || "").trim();
  if (!rawOrg && (item.summary || item.orgAddress)) {
    const parsed = parseLectureText({
      title: (item.summary || "").replace(/\s*\(\d+\)\s*$/, "").trim(),
      description: "",
      location: item.orgAddress || "",
    });
    rawOrg = (parsed.organization || "").trim();
  }
  if (!rawOrg) return "";
  const resolved = resolveShortLocationName(rawOrg).trim();
  if (!isValidOrganizationName(resolved)) return "";
  return resolved.replace(/\s+/g, "");
}

/**
 * 두 강의 일정이 '같은 기관(학교/기관)'의 강의인지 엄격히 판별
 * - 반드시 두 일정 모두 유효한 기관명이 존재하고, 정규화된 기관명이 일치해야 함
 * - 두 일정 모두 기관주소가 있는 경우 주소도 서로 충돌하지 않아야 함
 */
function isSameOrganization(
  a: Partial<LectureItem>,
  b: Partial<LectureItem>
): boolean {
  const orgA = extractCanonicalOrganization(a);
  const orgB = extractCanonicalOrganization(b);

  // 두 일정 모두 명확한 기관명이 있어야 하며, 같은 기관일 때만 true
  if (!orgA || !orgB || orgA !== orgB) {
    return false;
  }

  // 만약 두 일정 모두 도로명/지번 주소가 명시되어 있는데 주소가 서로 다르다면 다른 기관(동명이교 등)으로 간주
  const addrA = sanitizeAddressField(a.orgAddress || "").replace(/\s+/g, "");
  const addrB = sanitizeAddressField(b.orgAddress || "").replace(/\s+/g, "");
  if (addrA && addrB && addrA !== addrB) {
    return false;
  }

  return true;
}

/**
 * 동일한 날짜·동일한 기관에서 10분~20분(최대 30분 이내) 간격으로 연속 진행되는 강의 일정들을
 * 1개의 긴 강의 일정으로 병합하고, 제목 뒤에 `(N)` 강의 개수를 표시하는 함수
 * - 예: 09:00~09:40, 09:50~10:30, 10:40~11:20, 11:30~12:10 (4건)
 *   -> 09:00~12:10 (1건), 제목: "[강의] 동탄초등학교 (4)"
 */
export function mergeConsecutiveLectures<T extends Partial<LectureItem>>(
  items: T[],
  options?: {
    maxGapMinutes?: number;
    onMergedAway?: (mergedAwayItems: T[], mergedPrimaryItems: T[]) => void;
  }
): T[] {
  if (!items || items.length <= 1) return items;

  const maxGapMinutes = options?.maxGapMinutes ?? 30; // 기본 최대 30분 간격(0분~30분 쉬는시간 연속강의) 병합

  // 출발/이동 일정이나 비강의 일정은 병합 대상에서 제외하고 그대로 보존
  const targetLectures: { item: T; originalIndex: number }[] = [];
  const passthroughItems: { item: T; originalIndex: number }[] = [];

  items.forEach((it, idx) => {
    const s = (it.summary || "").trim();
    const isTravel =
      Boolean(it.isTravelItem) ||
      (it.id || "").startsWith("travel_") ||
      s.startsWith("🚗") ||
      s.startsWith("[출발]") ||
      s.includes("출발 (권장)");
    const isExplicitNonLecture = it.isLecture === false;
    const startInfo = parseLectureDateTimeInfo(it.startDateTime);
    const endInfo = parseLectureDateTimeInfo(it.endDateTime);

    if (!isTravel && !isExplicitNonLecture && startInfo && endInfo) {
      targetLectures.push({ item: it, originalIndex: idx });
    } else {
      passthroughItems.push({ item: it, originalIndex: idx });
    }
  });

  if (targetLectures.length <= 1) return items;

  // 시작 시간 오름차순 정렬 (동일 시작 시간이면 종료 시간 오름차순)
  const sortedTargets = [...targetLectures].sort((a, b) => {
    const sA = parseLectureDateTimeInfo(a.item.startDateTime)!.ms;
    const sB = parseLectureDateTimeInfo(b.item.startDateTime)!.ms;
    if (sA !== sB) return sA - sB;
    const eA = parseLectureDateTimeInfo(a.item.endDateTime)!.ms;
    const eB = parseLectureDateTimeInfo(b.item.endDateTime)!.ms;
    return eA - eB;
  });

  const groups: { item: T; originalIndex: number }[][] = [];

  for (const entry of sortedTargets) {
    const curr = entry.item;
    const currStart = parseLectureDateTimeInfo(curr.startDateTime)!;
    const currEnd = parseLectureDateTimeInfo(curr.endDateTime)!;

    // 기존 그룹들 중 병합 가능한(동일 날짜 + 동일 기관 + 종료~시작 간격이 maxGapMinutes 이내) 그룹 탐색
    let matchedGroup: { item: T; originalIndex: number }[] | null = null;

    for (let gIdx = groups.length - 1; gIdx >= 0; gIdx--) {
      const grp = groups[gIdx];
      const firstInGrp = grp[0].item;
      const lastInGrp = grp[grp.length - 1].item;
      const firstStart = parseLectureDateTimeInfo(firstInGrp.startDateTime)!;
      const lastEnd = parseLectureDateTimeInfo(lastInGrp.endDateTime)!;

      if (currStart.dateStr !== firstStart.dateStr) continue;
      // 반드시 '같은 기관'인 연속강의일 때만 병합
      if (!isSameOrganization(firstInGrp, curr)) continue;

      const gapMinutes = (currStart.ms - lastEnd.ms) / (60 * 1000);
      // 연속된 차시(예: 09:40 종료 후 09:50 시작 -> gap 10분, 또는 0분~30분 사이 간격)인 경우 병합
      if (gapMinutes >= -5 && gapMinutes <= maxGapMinutes && currEnd.ms > lastEnd.ms) {
        matchedGroup = grp;
        break;
      }
    }

    if (matchedGroup) {
      matchedGroup.push(entry);
    } else {
      groups.push([entry]);
    }
  }

  const mergedAwayAll: T[] = [];
  const mergedPrimaryAll: T[] = [];
  const resultEntries: { item: T; originalIndex: number }[] = [...passthroughItems];

  for (const grp of groups) {
    if (grp.length === 1) {
      resultEntries.push(grp[0]);
      continue;
    }

    const first = grp[0].item;
    const last = grp[grp.length - 1].item;

    // 합쳐진 총 강의 차시(개수) 산출
    const totalCount = grp.reduce(
      (sum, entry) => sum + extractLectureCountFromSummary(entry.item.summary),
      0
    );

    const org =
      grp.map((e) => (e.item.organization || "").trim()).find(Boolean) || "";
    const baseTitle =
      first.summary ||
      (org ? `[강의] ${org}` : "[강의] 추출된 강의 일정");
    const mergedSummary = applyLectureCountToSummary(baseTitle, totalCount);

    // 개별 시간대 요약 (예: "09:00~09:40, 09:50~10:30, 10:40~11:20, 11:30~12:10")
    const timeSlotsText = grp
      .map((e) => {
        const s = parseLectureDateTimeInfo(e.item.startDateTime);
        const en = parseLectureDateTimeInfo(e.item.endDateTime);
        return s && en ? `${s.timeStr}~${en.timeStr}` : "";
      })
      .filter(Boolean)
      .join(", ");

    // 강의장소 중복 제거 병합
    const uniqueRooms = Array.from(
      new Set(
        grp
          .map((e) => (e.item.lectureLocation || "").trim())
          .filter(Boolean)
      )
    );

    // 참고사항(notes) 병합
    const noteLines: string[] = [];
    if (timeSlotsText) {
      noteLines.push(`연속강의(${totalCount}): ${timeSlotsText}`);
    }
    for (const e of grp) {
      const n = (e.item.notes || "").trim();
      if (n && !noteLines.includes(n) && !n.startsWith("연속강의(")) {
        noteLines.push(n);
      }
    }

    // 강사료 합산: 기존에 그룹 내 일정에 설정된 명시적 fee(예: 통합 30만원으로 수동 저장된 값)가 있다면 축소되지 않고 보존
    const sumFee = grp.reduce((sum, e) => sum + (e.item.fee || 0), 0);
    const existingExplicitFee = grp.map((e) => e.item.fee || 0).reduce((max, f) => Math.max(max, f), 0);
    const totalFee = Math.max(sumFee, existingExplicitFee);
    const mergedIsPaid = grp.some((e) => Boolean(e.item.isPaid));
    const mergedPaidDate = mergedIsPaid
      ? (grp.map((e) => (e.item.paidDate || "").trim()).find(Boolean) || first.paidDate || "")
      : "";
    const mergedIsCompleted = grp.some((e) => Boolean(e.item.isCompleted));

    const mergedItem: T = {
      ...first,
      summary: mergedSummary,
      startDateTime: first.startDateTime,
      endDateTime: last.endDateTime,
      lectureTopic:
        grp.map((e) => (e.item.lectureTopic || "").trim()).find(Boolean) ||
        first.lectureTopic ||
        "",
      organization: org || first.organization || "",
      orgAddress:
        grp.map((e) => (e.item.orgAddress || "").trim()).find(Boolean) ||
        first.orgAddress ||
        "",
      contactPerson:
        grp.map((e) => (e.item.contactPerson || "").trim()).find(Boolean) ||
        first.contactPerson ||
        "",
      contactPhone1:
        grp.map((e) => (e.item.contactPhone1 || "").trim()).find(Boolean) ||
        first.contactPhone1 ||
        "",
      contactPhone2:
        grp.map((e) => (e.item.contactPhone2 || "").trim()).find(Boolean) ||
        first.contactPhone2 ||
        "",
      visitLocation:
        grp.map((e) => (e.item.visitLocation || "").trim()).find(Boolean) ||
        first.visitLocation ||
        "",
      lectureLocation: uniqueRooms.join(", ") || first.lectureLocation || "",
      targetAgeOrGrade:
        Array.from(
          new Set(
            grp.map((e) => (e.item.targetAgeOrGrade || "").trim()).filter(Boolean)
          )
        ).join(", ") ||
        first.targetAgeOrGrade ||
        "",
      targetHeadcount:
        Array.from(
          new Set(
            grp.map((e) => (e.item.targetHeadcount || "").trim()).filter(Boolean)
          )
        ).join(", ") ||
        first.targetHeadcount ||
        "",
      fee: totalFee,
      isPaid: mergedIsPaid,
      paidDate: mergedPaidDate,
      isCompleted: mergedIsCompleted,
      parking:
        grp.map((e) => (e.item.parking || "").trim()).find(Boolean) ||
        first.parking ||
        "",
      supplies:
        grp.map((e) => (e.item.supplies || "").trim()).find(Boolean) ||
        first.supplies ||
        "",
      notes: noteLines.join("\n"),
    };

    resultEntries.push({
      item: mergedItem,
      originalIndex: grp[0].originalIndex,
    });

    mergedPrimaryAll.push(mergedItem);
    for (let i = 1; i < grp.length; i++) {
      mergedAwayAll.push(grp[i].item);
    }
  }

  if (mergedAwayAll.length > 0 && options?.onMergedAway) {
    options.onMergedAway(mergedAwayAll, mergedPrimaryAll);
  }

  // 원래 순서대로 정렬하여 반환
  resultEntries.sort((a, b) => a.originalIndex - b.originalIndex);
  return resultEntries.map((e) => e.item);
}

/**
 * OCR 추출 텍스트나 클립보드 복사 텍스트(여러 행의 표 데이터 또는 단일 행)에서
 * 복수의 강의 일정 배열(Partial<LectureItem>[])을 추출하는 파서
 * - 10분~20분(최대 30분) 차이의 연속강의는 1개의 긴 일정으로 자동 병합하고 제목 뒤에 (N) 표시
 */
export function parseScheduleRowsFromText(rawText: string): Partial<LectureItem>[] {
  if (!rawText || !rawText.trim()) return [];

  // OCR 노이즈 문자 정리 (파이프 기호나 깨진 특수문자 등을 공백/구분자로 정리)
  const cleanedText = rawText
    .replace(/[|｜¦]/g, "  ")
    .replace(/\r/g, "");

  const rawLines = cleanedText
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length >= 2);

  if (rawLines.length === 0) return [];

  // 표 헤더만 있는 줄 제거 (예: "학교명 주소 일시 시간" 등)
  const headerOnlyRegex = /^(순번|번호|학교명|기관명|장소|주소|일자|날짜|일시|시간|비고|담당자|연락처|강사료|\s)+$/;
  const contentLines = rawLines.filter((l) => !headerOnlyRegex.test(l));
  const linesToProcess = contentLines.length > 0 ? contentLines : rawLines;

  // 각 줄에 날짜(YYYY-MM-DD, YYYY.MM.DD, MM/DD, M월 D일 등)나 시간(HH:MM) 또는 학교명이 있는지 확인하여
  // 여러 일정이 줄 단위로 나뉘어 있는지 판단
  const datePattern = /(20\d{2})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*일?|(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*일?/;
  const timeRangePattern = /(?:오전|오후)?\s*\d{1,2}\s*(?::|시)\s*\d{0,2}\s*분?\s*[~\-–—]\s*(?:오전|오후)?\s*\d{1,2}\s*(?::|시)\s*\d{0,2}\s*분?/;

  // 날짜나 시간 범위가 포함된 줄의 개수 확인
  const scheduleRowLines = linesToProcess.filter(
    (line) => datePattern.test(line) || timeRangePattern.test(line)
  );
  const timeRangeLines = linesToProcess.filter((line) => timeRangePattern.test(line));

  // 여러 줄이 각각 시간 범위(또는 날짜+시간)를 가진 표의 행(Row) 형태라면 노이즈 줄이 섞여 있더라도 각 행별로 파싱
  const chunks: string[] =
    timeRangeLines.length >= 2
      ? timeRangeLines
      : scheduleRowLines.length >= 2
        ? scheduleRowLines
        : [linesToProcess.join("\n")];

  // 전체 텍스트에서 공통 기관명/기관주소/날짜 백업 추출 (OCR 시 일부 행에서 학교명이나 날짜가 깨진 경우 보완용)
  const globalParsed = parseLectureText({
    title: "",
    description: linesToProcess.join("\n"),
    location: "",
  });
  const globalFullDateMatch = cleanedText.match(
    /(20\d{2})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/
  );

  const now = new Date();
  const currentYear = now.getFullYear();
  const items: Partial<LectureItem>[] = [];

  for (const chunk of chunks) {
    const baseParsed = parseLectureText({
      title: "",
      description: chunk,
      location: "",
    });

    // 날짜 추출 (현재 행에 날짜가 없으면 전체 텍스트의 날짜 fallback 적용)
    let year = globalFullDateMatch ? parseInt(globalFullDateMatch[1], 10) : currentYear;
    let month = globalFullDateMatch ? parseInt(globalFullDateMatch[2], 10) : now.getMonth() + 1;
    let day = globalFullDateMatch ? parseInt(globalFullDateMatch[3], 10) : now.getDate();

    const fullDateMatch = chunk.match(/(20\d{2})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/);
    if (fullDateMatch) {
      year = parseInt(fullDateMatch[1], 10);
      month = parseInt(fullDateMatch[2], 10);
      day = parseInt(fullDateMatch[3], 10);
    } else {
      const shortDateMatch = chunk.match(/(?:^|\s)(\d{1,2})\s*[-./월]\s*(\d{1,2})(?:\s|$|일|\()/);
      if (shortDateMatch) {
        const m = parseInt(shortDateMatch[1], 10);
        const d = parseInt(shortDateMatch[2], 10);
        if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
          month = m;
          day = d;
        }
      }
    }

    // 시간 추출 (예: 09:00~09:40, 오후 12:20~2:00, 12시 20분~14시 00분 등)
    let startHour = 9;
    let startMin = 0;
    let endHour = 10;
    let endMin = 0;

    const rangeMatch = chunk.match(
      /(오전|오후)?\s*(\d{1,2})\s*(?::|시)\s*(\d{1,2})?\s*분?\s*[~\-–—]\s*(오전|오후)?\s*(\d{1,2})\s*(?::|시)\s*(\d{1,2})?\s*분?/
    );
    if (rangeMatch) {
      const startAmPm = rangeMatch[1];
      startHour = parseInt(rangeMatch[2], 10);
      startMin = rangeMatch[3] ? parseInt(rangeMatch[3], 10) : 0;
      const endAmPm = rangeMatch[4];
      endHour = parseInt(rangeMatch[5], 10);
      endMin = rangeMatch[6] ? parseInt(rangeMatch[6], 10) : 0;

      if (startAmPm === "오후" && startHour < 12) startHour += 12;
      if (endAmPm === "오후" && endHour < 12) endHour += 12;
      // 예: 12:20 ~ 2:00 처럼 오후 표시 없이 종료 시각이 시작 시각보다 작은 12시간제 표기 보정
      if (endHour < startHour && endHour >= 1 && endHour <= 11) {
        endHour += 12;
      }
    } else {
      const singleMatch = chunk.match(/(오전|오후)?\s*(\d{1,2})\s*:\s*(\d{2})/);
      if (singleMatch) {
        const amPm = singleMatch[1];
        startHour = parseInt(singleMatch[2], 10);
        startMin = parseInt(singleMatch[3], 10);
        if (amPm === "오후" && startHour < 12) startHour += 12;
        endHour = Math.min(23, startHour + 1);
        endMin = startMin;
      }
    }

    const pad = (n: number) => String(n).padStart(2, "0");
    const datePrefix = `${year}-${pad(month)}-${pad(day)}`;
    const startDateTime = `${datePrefix}T${pad(startHour)}:${pad(startMin)}:00`;
    const endDateTime = `${datePrefix}T${pad(endHour)}:${pad(endMin)}:00`;

    // 기관명 보완 추출: 명확한 학교/초/중/고/대/유/기관 패턴이 있을 때만 추출 (행에 없으면 전체 텍스트 공통 기관명 보완)
    let organization = baseParsed.organization || "";
    if (!organization) {
      const tokens = chunk.split(/\s+/).filter(Boolean);
      for (const tk of tokens) {
        const cleanTk = tk.replace(/[^가-힣A-Za-z0-9]/g, "");
        const isShortSuffix = /(초|중|고|대|유)$/.test(cleanTk);
        const isFullSuffix =
          /(초등학교|중학교|고등학교|대학교|유치원|어린이집|얼집|학교|초교|중교|고교|센터|도서관|복지관|교육청|수련관)$/.test(
            cleanTk
          );
        if (
          cleanTk.length >= 2 &&
          isValidOrganizationName(cleanTk) &&
          ((isShortSuffix && cleanTk.length <= 4) || isFullSuffix)
        ) {
          organization = resolveShortLocationName(cleanTk);
          break;
        }
      }
    }
    if (!organization && chunks.length === 1 && globalParsed.organization) {
      organization = globalParsed.organization;
    }

    // 주소 및 강의장소 정밀 분리 (예: "(18438) 경기 화성시 동탄구 동탄문화센터로 13 (반송동, 금곡초등학교) 3층 각 반교실 (3학년)")
    let orgAddress =
      baseParsed.orgAddress ||
      (chunks.length === 1 ? globalParsed.orgAddress || "" : "");
    let lectureLocation = baseParsed.lectureLocation || "";

    // 우편번호 제거 후 도로명/지번 주소 추출
    const addrWithParenMatch = chunk.match(
      /(?:\(\d{5}\)\s*)?((?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)[가-힣\s\d,.-]+(?:로|길|동|읍|면|리)\s*[\d-]+(?:\s*\([^)]+\))?)/
    );
    if (addrWithParenMatch) {
      const candAddr = sanitizeAddressField(addrWithParenMatch[1].trim());
      if (isLikelyAddress(candAddr)) {
        orgAddress = candAddr;
      }
      // 주소 뒤에 이어지는 층/교실/학년 정보 추출
      const afterAddrIdx =
        chunk.indexOf(addrWithParenMatch[0]) + addrWithParenMatch[0].length;
      const tailText = chunk
        .slice(afterAddrIdx)
        .replace(/20\d{2}\s*[-./]\s*\d{1,2}\s*[-./]\s*\d{1,2}/g, "")
        .replace(/\d{1,2}\s*:\s*\d{2}\s*(?:[~\-–—]\s*\d{1,2}\s*:\s*\d{2})?/g, "")
        .trim();

      if (tailText && !lectureLocation) {
        lectureLocation = cleanLectureRoomField(tailText);
      }
    }

    // 강의장소 패턴 보완 (예: "3층 각 반교실 (3학년)")
    if (!lectureLocation) {
      lectureLocation = cleanLectureRoomField(chunk);
    }

    items.push({
      summary: organization ? `[강의] ${organization}` : "[강의] 추출된 강의 일정",
      startDateTime,
      endDateTime,
      organization,
      orgAddress,
      contactPerson: baseParsed.contactPerson || globalParsed.contactPerson || "",
      contactPhone1: baseParsed.contactPhone1 || globalParsed.contactPhone1 || "",
      contactPhone2: baseParsed.contactPhone2 || globalParsed.contactPhone2 || "",
      visitLocation: baseParsed.visitLocation || globalParsed.visitLocation || "",
      lectureLocation,
      targetAgeOrGrade: baseParsed.targetAgeOrGrade || globalParsed.targetAgeOrGrade || "",
      targetHeadcount: baseParsed.targetHeadcount || globalParsed.targetHeadcount || "",
      fee: baseParsed.fee || 0,
      parking: baseParsed.parking || globalParsed.parking || "",
      supplies: baseParsed.supplies || globalParsed.supplies || "",
      notes: baseParsed.notes || chunk.replace(/\s+/g, " ").trim(),
    });
  }

  // 10분~20분(최대 30분 이내) 간격의 연속강의는 1개의 긴 일정으로 통합하고 제목 뒤에 (강의개수) 부착
  return mergeConsecutiveLectures(items);
}

/**
 * docs/2. 강의일정의_핵심정보_추출방법.txt 명세에 따라
 * 일정의 [제목(Summary)]과 [메모(Description)] 텍스트를 분석하여
 * 8가지 핵심 항목을 표준 JSON 구조(언급되지 않은 항목은 null)로 추출하는 함수
 */
export function extractLectureCoreInfo(params: {
  title?: string;
  description?: string;
  location?: string;
}): ExtractedLectureCoreInfo {
  const parsed = parseLectureText(params);

  const institutionName = (parsed.organization || "").trim() || null;
  const institutionAddress = (parsed.orgAddress || "").trim() || null;
  const venue = (parsed.lectureLocation || "").trim() || null;
  const contactName = (parsed.contactPerson || "").trim() || null;
  const contactPhone =
    (parsed.contactPhone1 || "").trim() ||
    (parsed.contactPhone2 || "").trim() ||
    null;
  const targetAgeOrGrade = (parsed.targetAgeOrGrade || "").trim() || null;
  const targetHeadcount = (parsed.targetHeadcount || "").trim() || null;
  const fee =
    parsed.fee && parsed.fee > 0
      ? `${parsed.fee.toLocaleString("ko-KR")}원`
      : null;

  return {
    institution_name: institutionName,
    institution_address: institutionAddress,
    venue,
    contact_name: contactName,
    contact_phone: contactPhone,
    target_age_or_grade: targetAgeOrGrade,
    target_headcount: targetHeadcount,
    fee,
  };
}

/**
 * 표준 8대 핵심정보 JSON(ExtractedLectureCoreInfo)을 앱 내부 LectureItem 필드로 변환/병합하는 헬퍼
 * - 강사료 문자열(예: "200,000원", "20만원")을 숫자(200000)로 안전하게 변환
 * - 전화번호는 010 모바일 번호와 지역번호 유선전화를 구분하여 연락처1/연락처2에 배정
 */
export function mapCoreInfoToLectureItem(
  core: Partial<ExtractedLectureCoreInfo>,
  fallback?: Partial<LectureItem>
): Partial<LectureItem> {
  const cleanStr = (v: unknown): string => {
    if (v === null || v === undefined) return "";
    const s = String(v).trim();
    if (!s || s.toLowerCase() === "null" || s.toLowerCase() === "none" || s === "없음" || s === "미정") {
      return "";
    }
    return s;
  };

  const instName = cleanStr(core.institution_name);
  const instAddr = cleanStr(core.institution_address);
  const venue = cleanStr(core.venue);
  const contactName = cleanStr(core.contact_name);
  const rawPhone = cleanStr(core.contact_phone);
  const targetAgeOrGrade = cleanStr(core.target_age_or_grade);
  const targetHeadcount = cleanStr(core.target_headcount);
  const rawFee = cleanStr(core.fee);

  // 강사료 문자열 -> 숫자 변환 ("200,000원" -> 200000, "20만원" -> 200000, MAX_LECTURE_FEE 초과 시 비정상 번호로 간주하여 0)
  let feeNum = sanitizeLectureFee(fallback?.fee || 0);
  if (rawFee) {
    // 사업자등록번호(121-93-67090 등)나 하이픈이 2개 이상 있는 번호는 강사료가 아님
    if (!/\d+-\d+-\d+/.test(rawFee)) {
      const manMatch = rawFee.match(/(\d+(?:\.\d+)?)\s*만\s*원?/);
      if (manMatch) {
        feeNum = sanitizeLectureFee(Math.round(parseFloat(manMatch[1]) * 10000));
      } else {
        const digits = parseInt(rawFee.replace(/[^0-9]/g, ""), 10);
        if (!isNaN(digits) && digits > 0) {
          feeNum = sanitizeLectureFee(digits);
        }
      }
    }
  }

  // 연락처 분류 (010 모바일 우선 contactPhone1, 지역번호는 contactPhone2)
  let contactPhone1 = fallback?.contactPhone1 || "";
  let contactPhone2 = fallback?.contactPhone2 || "";
  if (rawPhone) {
    const phoneRegex = /(01[016789]|02|0[3-6][1-5]|070)[-.\s]?\d{3,4}[-.\s]?\d{4}/g;
    const matches = rawPhone.match(phoneRegex) || [rawPhone];
    const normalized = matches.map((m) => m.trim().replace(/\s+/g, "-"));
    const mobile = normalized.find((p) => /^01[016789]/.test(p.replace(/\D/g, "")));
    const local = normalized.find((p) => /^(02|0[3-6][1-5]|070)/.test(p.replace(/\D/g, "")));

    if (mobile) {
      contactPhone1 = mobile;
      if (local && local !== mobile) {
        contactPhone2 = local;
      }
    } else if (local) {
      if (!contactPhone1) {
        contactPhone1 = local;
      } else if (contactPhone1.replace(/\D/g, "") !== local.replace(/\D/g, "")) {
        contactPhone2 = local;
      }
    } else if (normalized[0]) {
      contactPhone1 = normalized[0];
    }
  }

  const resolvedOrg = instName
    ? resolveShortLocationName(instName)
    : fallback?.organization || "";

  const sanitizedAddr = instAddr && isLikelyAddress(instAddr)
    ? sanitizeAddressField(instAddr)
    : fallback?.orgAddress || "";

  const cleanedVenue = venue
    ? cleanLectureRoomField(venue) || (!isLikelyAddress(venue) ? venue : "")
    : fallback?.lectureLocation || "";

  const validContact =
    contactName && isValidContactPerson(contactName)
      ? contactName
      : fallback?.contactPerson || "";

  return {
    ...fallback,
    organization: resolvedOrg,
    orgAddress: sanitizedAddr,
    lectureLocation: cleanedVenue,
    contactPerson: validContact,
    contactPhone1,
    contactPhone2,
    targetAgeOrGrade: targetAgeOrGrade || fallback?.targetAgeOrGrade || "",
    targetHeadcount: targetHeadcount || fallback?.targetHeadcount || "",
    fee: feeNum,
  };
}
