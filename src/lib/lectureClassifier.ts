// 강의 및 비강의/출발 일정 판별 순수 헬퍼 (클라이언트/서버 공용)

import { isKoreanPredicateOrEnding } from "@/lib/traffic";

/**
 * 구글 캘린더 색상이 강의 일정 점검 대상(기본 파란색 또는 초록색)인지 확인
 * - 기본 색상(파란색): colorId가 없거나 빈 문자열("")
 * - 초록색: "2" (세이지/에메랄드 초록), "10" (바질/연두 초록)
 * - 그 외 색상(빨강, 분홍, 주황, 노랑, 청록, 라벤더, 진파랑, 보라, 회색 등)은 강의 일정 점검 대상에서 제외(false)
 */
export function isEligibleLectureColor(googleColorId?: string): boolean {
  const cid = (googleColorId || "").trim();
  return cid === "" || cid === "2" || cid === "10";
}

/**
 * 출발/이동 일정 엄격 판별
 * - 시스템이 자동 등록한 출발 시간 블록([출발], 🚗 [출발] 등) 및 출발 시각 블록('OO시 출발')만 이동 블록으로 인정합니다.
 * - 사용자의 일반 일정("도착완료 카톡발송", "동탄 도착", "출발 전 미팅" 등)은 절대로 이동 일정으로 분류하지 않습니다.
 */
export function checkIfTravelEvent(summary: string, description: string): boolean {
  const s = (summary || "").trim();
  const d = (description || "").trim();
  if (
    s.startsWith("🚗") ||
    s.startsWith("[출발]") ||
    s.includes("[권장 출발시간]") ||
    d.includes("[권장 출발시간]") ||
    /^(?:\d{1,2}\s*시(?:\s*\d{1,2}\s*분)?|\d{1,2}:\d{2})\s*출발$/.test(s)
  ) {
    return true;
  }
  return false;
}

/**
 * 제외 대상(비강의 / 개인 루틴 / 일반 업무)인지 판별
 * - 건강 및 생활 루틴: 복약(약 이름, 영양제 등), 저녁 러닝, 운동, 체중 측정 등
 * - 개발 및 개인 업무: 소프트웨어 개발, 프로그래밍, GPT/커서 작업, 프롬프트 작성 등
 * - 이동 및 출발 블록: 자동차 표시(🚗), 출발 시각 블록('OO시 출발')
 * - 일반 일정/메모: 단순 식사/미팅, 일반 전화 통화, 단순 민원/신고, 단순 할 일 메모 등
 */
export function checkIfExcludedNonLectureEvent(summary: string, description: string): boolean {
  const s = (summary || "").trim();
  const d = (description || "").trim();
  const combined = `${s}\n${d}`;

  // Family gatherings and other personal events are never billable lectures,
  // even when the title also contains an organization or training venue name.
  if (/(?:가족\s*모임|가족\s*행사|친목\s*모임|동창\s*모임)/i.test(combined)) {
    return true;
  }

  // 1. 이동 및 출발 블록
  if (checkIfTravelEvent(s, d)) {
    return true;
  }

  // 1-1. 입금 확인 대기 큐 이벤트([입금확인필요])는 강의 일정으로 오인식되지 않도록 최우선 제외
  if (s.startsWith("[입금확인필요]")) {
    return true;
  }

  // 만약 사용자가 명시적으로 [강의] 태그를 달았거나, 이미지 Ctrl+V 업로드로 생성된 강의라면 제외하지 않음
  if (s.startsWith("[강의]")) {
    return false;
  }

  // 2. 건강 및 생활 루틴 / 병원 및 의료 일정 (제목 및 내용 판별)
  const healthRoutineTitleRegex =
    /(복약|영양제|유산균|비타민|오메가|탈모약|혈압약|약\s*먹기|약\s*복용|저녁\s*러닝|아침\s*러닝|러닝|달리기|조깅|헬스|운동|체중\s*측정|체중계|인바디|스트레칭|산책|수면|기상|취침|병원\s*진료|병원|진료|치과|피부과|안과|이비인후과|정형외과|내과|외과|약국|수술|시술|검사|뇌파검사|심리검사|건강검진|혈관종|입원|퇴원|외래|물리치료|도수치료|한의원)/i;
  if (healthRoutineTitleRegex.test(s)) {
    return true;
  }

  // 출강 현장 핵심 증거(선생님/담당자 연락처 + 도로명주소 또는 학교 강의실/선생님 명시) 여부
  const hasRealAddress = /(?:로|길)\s*\d+/.test(d);
  const hasTeacherPhone = /(?:01[016789]|02|0[3-6][1-5]|070)[-.\s]?\d{3,4}[-.\s]?\d{4}/.test(d);
  const hasSchoolLectureContext =
    /(?:방송실|시청각실|대강당|소강당|강당|교실|체육관|컴퓨터실|과학실|도서실|세미나실|다목적실|교무실|행정실|선생님)/.test(
      d
    );

  // 본문/제목에 명백한 병원/수술/검사 일정이 포함되어 있고 실제 학교 출강 정보(연락처+강의실/주소)가 없는 경우 비강의 제외
  const medicalRoutineRegex =
    /(?:뇌파검사|심리검사|혈관종|건강검진|병원\s*진료|혈관종\s*수술|수술|입원|퇴원|조직검사|피검사)/i;
  if (medicalRoutineRegex.test(combined)) {
    if (!hasTeacherPhone || (!hasRealAddress && !hasSchoolLectureContext)) {
      return true;
    }
  }

  // 3. 개발 및 개인 업무 (소프트웨어 개발, 프로그래밍, GPT/커서 작업, 프롬프트 작성 등)
  const devWorkTitleRegex =
    /(소프트웨어\s*개발|프로그램\s*개발|앱\s*개발|웹\s*개발|개발\s*업무|개발|만들기|프로그래밍|코딩|디버깅|리팩토링|배포|커밋|깃허브|GitHub|GPT|ChatGPT|챗GPT|커서|Cursor|클로드|Claude|제미나이|Gemini|프롬프트\s*작성|프롬프트\s*엔지니어링|프롬프트\s*수정|API\s*연동|\.dev|달력에|캘린더\s*만들기)/i;
  const devWorkDescRegex =
    /(프롬프트\s*작성|프롬프트\s*지침|시스템\s*프롬프트|코드\s*작성|컴포넌트\s*구현|요구사항\s*정의서|기능\s*명세|라우트\s*구현|Next\.js|React|TypeScript|Tailwind|개발하려고)/i;
  if (devWorkTitleRegex.test(s) || devWorkDescRegex.test(combined)) {
    // 실제 도로명 주소(또는 학교 강의실)와 선생님 연락처가 명시되지 않은 단순 개발 메모는 무조건 비강의로 제외
    if (!hasTeacherPhone || (!hasRealAddress && !hasSchoolLectureContext)) {
      return true;
    }
  }

  // 3-1. 강의 사후 정리 / 행정 업무 / 강의 준비 작업 (예: "개인정보 강의한거 2개기관 사진정리", "강의 자료정리", "결과보고서 작성", "교안 수정" 등)
  const adminOrPostTaskTitleRegex =
    /(?:사진|자료|파일|서류|영수증|명함|일정|강의안|교안|설문|설문지|출강부|장비|짐|폴더|노트|메모)\s*정리|(?:강의|수업|교육|특강|연수)\s*(?:한\s*거|한거|했던\s*거|했던거|끝난\s*거|마친\s*거)|(?:결과\s*보고|보고서\s*작성|보고서\s*제출|보고서\s*정리|강의\s*준비|수업\s*준비|특강\s*준비|교안\s*작성|교안\s*수정|강의안\s*작성|강의안\s*수정|PPT\s*작성|PPT\s*수정|PPT\s*정리|자료\s*준비|자료\s*작성|자료\s*수정|자료\s*업로드|사진\s*업로드|영상\s*편집|영상\s*정리|정산\s*서류|세금\s*계산서|원천\s*징수)/i;
  if (adminOrPostTaskTitleRegex.test(s)) {
    const hasRealAddress = /(?:로|길)\s*\d+/.test(d);
    const hasTeacherPhone = /(?:01[016789])[-.\s]?\d{3,4}[-.\s]?\d{4}/.test(d);
    if (!hasRealAddress || !hasTeacherPhone) {
      return true;
    }
  }

  // 4. 일반 일정/메모 (단순 식사/미팅, 일반 전화 통화, 단순 민원/신고, 단순 할 일 메모 등)
  // 단, 출강 현장 실무 정보(도로명주소 + 담당자 연락처 등)가 없는 단순 일정인 경우 제외
  const generalMemoTitleRegex =
    /^(식사|점심\s*식사|저녁\s*식사|점심\s*약속|저녁\s*약속|미팅|회의|사전\s*미팅|줌\s*미팅|전화\s*통화|통화|전화\s*문의|민원|민원\s*신청|민원\s*접수|신고|세금|이체|입금\s*확인|장보기|마트|택배|청소|세차|은행|할\s*일|투두|TODO|메모)(\s|$)/i;
  if (generalMemoTitleRegex.test(s)) {
    return true;
  }

  return false;
}

/**
 * 강의 일정인지 일반 일정인지 판별 (docs/강의 판정기준.txt 엄격 적용)
 *
 * [분류 기준]
 * 1. 제목(Summary)의 출강 기관명 및 강의 주제
 *  - 교육기관/기관명: 초·중·고·대학교(예: OO초, OO중, OO고, OO대) 또는 기관/기업명(예: 청소년센터, 기업체 등)
 *  - 강의 주제 키워드: '개인정보', '도박예방', '자살예방', 'ICT진로', '뇌파', '심리', '부모교육', '특강' 등
 * 2. 메모/상세설명(Description)의 출강 현장 정보
 *  - 학교/기관 도로명 주소 (예: 경기도 OO시 OO로...)
 *  - 담당자(선생님) 성함 및 연락처 (예: 김OO 선생님 010-XXXX-XXXX)
 *  - 강의 장소 (예: 방송실, 시청각실, 강당, 교실 등)
 *  - 교육 대상 및 인원 (예: 5학년 64명, 전교생 등)
 *  - 주차 및 건물 진입 안내
 *  - 제목만으로 판단이 모호할 때, 메모란에 도로명 주소, 담당자(선생님) 연락처, 강의 장소가 기재되어 있다면 출강 강의 일정으로 판정
 * 3. 제외 대상 (비강의 / 개인 루틴 / 일반 업무)
 *  - 복약/러닝/운동/체중측정, SW개발/프로그래밍/GPT/커서/프롬프트, 이동(🚗/OO시 출발), 단순 식사/미팅/통화/민원/신고/할일 메모는 무조건 제외
 * 4. 사용자가 직접 이미지 파일을 Ctrl+V 해서 업로드하는 경우 무조건 강의
 */
export function checkIfLectureEvent(
  summary: string,
  description: string,
  fee: number,
  organization: string,
  extra?: {
    orgAddress?: string;
    contactPerson?: string;
    contactPhone1?: string;
    lectureLocation?: string;
    visitLocation?: string;
    parking?: string;
    isUploadedByImage?: boolean;
    googleColorId?: string;
  }
): boolean {
  const s = (summary || "").trim();
  const d = (description || "").trim();
  const text = `${s}\n${d}`;

  // 4번 기준: 사용자가 직접 이미지 파일을 Ctrl+V 해서 업로드한 경우 무조건 강의
  if (extra?.isUploadedByImage) {
    return true;
  }

  // 색상 기준: 구글 캘린더에서 기본 색깔(파란색, "")과 초록색("2", "10")인 경우에만 강의 일정 여부 점검
  if (extra?.googleColorId !== undefined && !isEligibleLectureColor(extra.googleColorId)) {
    return false;
  }

  // 3번 기준: 제외 대상 (이동 블록, 건강/생활 루틴, 개발/개인 업무, 일반 식사/통화/민원/메모) 최우선 제외
  if (checkIfExcludedNonLectureEvent(s, d)) {
    return false;
  }

  // 강사료가 명시되어 있거나 제목이 '[강의]'로 시작하면 강의로 판정
  if (fee > 0 || s.startsWith("[강의]")) {
    return true;
  }

  // 1번 기준: 제목(Summary)의 출강 기관명 및 강의 주제 키워드 확인
  // 한국어 어미/용언('겪고', '끝난다고' 등), 허위 생성된 가짜 학교명, 또는 '2개기관'/'2개 기관'/'교육기관' 등 수량·보통명사는 기관명으로 인정하지 않음
  const compactOrg = (organization || "").replace(/\s+/g, "");
  const isInvalidBogusOrg =
    !organization ||
    isKoreanPredicateOrEnding(organization) ||
    /^\d+\s*(?:개|곳|군데|개교|개소)/.test(organization) ||
    /기관$/.test(compactOrg) ||
    /(?:다고|ㄴ다고|는다고|은다고|냐고|려고|으려고|고자|더라고|대고|자고|하고|되고|있고|없고|받고|주고|모시고|높이고|겪고|듣고|먹고|쉬고|치고|타고|놀고|살고|품고|닫고|열고|맡고|찾고|믿고|풀고|팔고|잡고|놓고|웃고|울고|밝고|맑고|좋고|싫고|쉽고|맞고)등학교$/.test(
      organization
    );

  const orgInTitleRegex =
    /([가-힣A-Za-z0-9]{1,12}(?:초등학교|중학교|고등학교|대학교|유치원|어린이집|얼집|초교|중교|고교|청소년센터|청소년수련관|청소년문화의집|복지관|도서관|교육지원청|교육청|진흥원|연수원|센터|이엔에스|E&S|홀딩스|주식회사|\(주\)))/;

  let hasOrgInTitle = orgInTitleRegex.test(s);
  if (!hasOrgInTitle) {
    // 1글자 약칭(예: 상촌중, 상촌중S, 오산고S 등 끝에 영문/숫자 기호가 붙은 형태 포함) 매칭
    const shortMatches = Array.from(
      s.matchAll(/(?<=^|[\s([\]])([가-힣]{1,5}(?:초|중|고|대|유))(?:[A-Za-z]|\d+)?(?=[\s)\]]|$)/g)
    );
    if (shortMatches.some((m) => !isKoreanPredicateOrEnding(m[1]))) {
      hasOrgInTitle = true;
    }
  }

  const hasValidOrg =
    (!isInvalidBogusOrg &&
      /(?:학교|유치원|어린이집|얼집|센터|복지관|도서관|수련관|문화의집|문화관|박물관|미술관|과학관|기념관|체육관|회관|연수원|진흥원|교육원|문화원|연구원|학원|대학원|의료원|개발원|평가원|교육청|지원청|시청|구청|군청|경찰서|소방서|공단|공사|재단|협회|이엔에스|E&S|홀딩스|주식회사|\(주\))/.test(
        organization
      )) ||
    hasOrgInTitle;

  // 강의 주제 키워드 (의료 검사/치료인 '뇌파검사', '심리검사' 등은 강의 키워드에서 제외)
  const topicKeywordRegex =
    /(개인정보|도박\s*예방|도박|자살\s*예방|생명\s*존중|ICT\s*진로|ICT|부모\s*교육|학부모\s*교육|학부모\s*연수|교원\s*연수|교사\s*연수|직업\s*특강|진로\s*특강|진로\s*체험|진로\s*교육|성폭력\s*예방|학교\s*폭력\s*예방|폭력\s*예방|중독\s*예방|스마트폰\s*과의존|디지털\s*리터러시|인공지능\s*윤리|법정\s*의무\s*교육|성희롱\s*예방|특강|출강|강의|강연|(?:^|[^\w가-힣])뇌파(?!\s*검사|\s*측정|\s*진료)|(?:^|[^\w가-힣])심리(?!\s*검사|\s*치료|\s*진료))/i;
  const hasTopicKeywordInTitle = topicKeywordRegex.test(s);

  if (hasValidOrg || hasTopicKeywordInTitle) {
    return true;
  }

  // 2번 기준: 메모/상세설명(Description)의 출강 현장 정보 확인
  const hasRoadAddress =
    Boolean(extra?.orgAddress && extra.orgAddress.trim()) ||
    /(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)?\s*[가-힣]+(?:시|군|구)\s+[가-힣\d\s]+(?:로|길)\s*\d+/.test(
      d
    );
  const hasTeacherOrContactPhone =
    Boolean(extra?.contactPhone1 && extra.contactPhone1.trim()) ||
    /(?:선생님|담당자|부장|교사|주무관|매니저)[\s:,-]*(?:01[016789]|02|0[3-6][1-5]|070)[-.\s]?\d{3,4}[-.\s]?\d{4}/.test(
      d
    ) ||
    /(?:01[016789]|02|0[3-6][1-5]|070)[-.\s]?\d{3,4}[-.\s]?\d{4}/.test(d);
  const hasLectureRoom =
    Boolean(extra?.lectureLocation && extra.lectureLocation.trim()) ||
    Boolean(extra?.visitLocation && extra.visitLocation.trim()) ||
    /(방송실|시청각실|대강당|소강당|강당|교실|체육관|컴퓨터실|과학실|도서실|세미나실|다목적실|교무실|행정실|\d+학년\s*\d+반|\d+교시|\d+차시)/.test(
      d
    );
  const hasTargetStudentsOrCount =
    /(\d+\s*학년|\d+\s*학급|전교생|재학생|임직원|\d+\s*명)/.test(d);
  const hasParkingOrEntryGuide =
    Boolean(extra?.parking && extra.parking.trim()) ||
    /(주차|정문|후문|출입|차량\s*등록|인터폰|방문증|본관|별관\s*진입)/.test(d);

  const fieldEvidenceCount = [
    hasRoadAddress,
    hasTeacherOrContactPhone,
    hasLectureRoom,
    hasTargetStudentsOrCount,
    hasParkingOrEntryGuide,
  ].filter(Boolean).length;

  if (
    (hasRoadAddress && (hasTeacherOrContactPhone || hasLectureRoom)) ||
    (hasTeacherOrContactPhone && hasLectureRoom) ||
    fieldEvidenceCount >= 2
  ) {
    return true;
  }

  return false;
}
