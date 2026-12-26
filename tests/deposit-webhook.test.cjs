const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// src/lib/*.ts 모듈을 외부 의존성 없이 CommonJS로 트랜스파일해 로드
function loadTsModule(relativePath) {
  const source = fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
  const moduleExports = {};
  vm.runInNewContext(compiled, {
    exports: moduleExports,
    Intl,
    Date,
    Math,
    Number,
    String,
    RegExp,
    Array,
    Boolean,
    Object,
  });
  return moduleExports;
}

const { parseWooriPushDeposit } = loadTsModule('src/lib/wooriPushParser.ts');
const { matchDepositToLectures } = loadTsModule('src/lib/depositMatcher.ts');

function createLecture(overrides = {}) {
  return {
    id: 'evt-1',
    summary: '[강의] 세종중학교 개인정보보호 교육',
    startDateTime: '2026-12-20T10:00:00+09:00',
    endDateTime: '2026-12-20T12:00:00+09:00',
    rawDescription: '',
    isLecture: true,
    organization: '세종중학교',
    orgAddress: '세종시 테스트로 1',
    lectureLocation: '시청각실',
    contactPerson: '김철수',
    contactPhone1: '010-1234-5678',
    contactPhone2: '',
    fee: 250000,
    visitLocation: '교무실',
    parking: '가능',
    supplies: '',
    notes: '',
    isCompleted: true,
    isPaid: false,
    ...overrides,
  };
}

test('1. 정상 입금(한 줄·줄바꿈·법인명·시간 포함) 포맷 파싱', () => {
  const oneLine = parseWooriPushDeposit(
    { text: '[우리은행] 입금 250,000원 세종중학교 잔액 1,500,000원', timestamp: '2026-12-26T11:10:00+09:00' },
  );
  assert.equal(oneLine.isDeposit, true);
  assert.equal(oneLine.amount, 250000);
  assert.equal(oneLine.sender, '세종중학교');
  assert.equal(oneLine.depositDate, '2026-12-26');

  const multiLine = parseWooriPushDeposit(
    { text: '입금 241,750원\n세종중학교' },
    '2026-12-25',
  );
  assert.equal(multiLine.isDeposit, true);
  assert.equal(multiLine.amount, 241750);
  assert.equal(multiLine.sender, '세종중학교');
  assert.equal(multiLine.depositDate, '2026-12-25');

  const corp = parseWooriPushDeposit(
    { text: '입금 250,000원 (주)에이비씨', timestamp: '12/26' },
    '2026-12-01',
  );
  assert.equal(corp.isDeposit, true);
  assert.equal(corp.amount, 250000);
  assert.equal(corp.sender, '(주)에이비씨');
  assert.equal(corp.depositDate, '2026-12-26');

  const withTime = parseWooriPushDeposit(
    { title: '우리WON뱅킹', text: '입금 228,000원 김철수 12/26 11:10' },
  );
  assert.equal(withTime.isDeposit, true);
  assert.equal(withTime.amount, 228000);
  assert.equal(withTime.sender, '김철수');
  assert.match(withTime.depositDate, /^\d{4}-\d{2}-\d{2}$/);
});

test('2. 출금·취소·지급·빈 텍스트·비입금 알림 무시', () => {
  const cases = [
    { text: '[우리은행] 출금 50,000원 편의점' },
    { text: '우리WON뱅킹 입금 취소 250,000원 세종중학교' },
    { text: '[우리은행] 지급 100,000원 홍길동' },
    { text: '' },
    { title: '   ', text: '   ' },
    { text: '이벤트 안내: 연말 감사 쿠폰 지급 예정' },
  ];

  for (const payload of cases) {
    const parsed = parseWooriPushDeposit(payload);
    assert.equal(parsed.isDeposit, false);
    assert.equal(parsed.amount, 0);
    assert.ok(parsed.ignoreReason && parsed.ignoreReason.length > 0);

    const matched = matchDepositToLectures(parsed, [createLecture()]);
    assert.equal(matched.status, 'ignored_non_deposit');
    assert.equal(matched.candidates.length, 0);
  }
});

test('3. 정확 금액(exact) 단일 매칭', () => {
  const parsed = parseWooriPushDeposit({ text: '[우리은행] 입금 250,000원 세종중학교 잔액 1,000,000원' });
  const result = matchDepositToLectures(parsed, [createLecture()]);

  assert.equal(result.status, 'matched');
  assert.ok(result.matched);
  assert.equal(result.matched.eventId, 'evt-1');
  assert.equal(result.matched.institution, '세종중학교');
  assert.equal(result.matched.contactName, '김철수');
  assert.equal(result.matched.expectedFee, 250000);
  assert.equal(result.matched.matchKind, 'exact');
  assert.equal(result.matched.nameMatched, true);
  assert.equal(result.matched.score, 150);
});

test('4. 원천징수 3.3%(net_3_3) 매칭', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 241,750원\n세종중학교' });
  const result = matchDepositToLectures(parsed, [createLecture({ fee: 250000 })]);

  assert.equal(result.status, 'matched');
  assert.ok(result.matched);
  assert.equal(result.matched.matchKind, 'net_3_3');
  assert.equal(result.matched.score, 140);
});

test('5. 원천징수 8.8%(net_8_8) 매칭', () => {
  const parsed = parseWooriPushDeposit({ text: '우리WON뱅킹 입금 228,000원 김철수 12/26 11:10' });
  const result = matchDepositToLectures(parsed, [createLecture({ fee: 250000 })]);

  assert.equal(result.status, 'matched');
  assert.ok(result.matched);
  assert.equal(result.matched.matchKind, 'net_8_8');
  assert.equal(result.matched.nameMatched, true);
  assert.equal(result.matched.score, 135);
});

test('6. 이미 수납 완료(isPaid 또는 paidDate)된 강의와 비강의 일정 제외', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 250,000원 세종중학교' });
  const lectures = [
    createLecture({ id: 'evt-paid', isPaid: true }),
    createLecture({ id: 'evt-paid-date', isPaid: false, paidDate: '2026-12-21' }),
    createLecture({ id: 'evt-non-lecture', isLecture: false }),
    createLecture({ id: 'evt-zero-fee', fee: 0 }),
  ];

  const result = matchDepositToLectures(parsed, lectures);
  assert.equal(result.status, 'not_found');
  assert.equal(result.candidates.length, 0);
});

test('7. 동일 금액 2건 + 입금자명 미일치 → not_found (엄격 매칭: 참고 후보만 유지)', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 250,000원 알수없는입금자' });
  const lectures = [
    createLecture({ id: 'evt-a', organization: '가나초등학교', summary: '가나초 강의', contactPerson: '박민수' }),
    createLecture({ id: 'evt-b', organization: '다라중학교', summary: '다라중 강의', contactPerson: '이영희' }),
  ];

  const result = matchDepositToLectures(parsed, lectures);
  assert.equal(result.status, 'not_found');
  assert.equal(result.matched, undefined);
  assert.equal(result.candidates.length, 2);
});

test('8. 동일 금액 2건 + 입금자명 1건 일치 → matched (해당 1건 확정)', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 250,000원 (주)에이비씨' });
  const lectures = [
    createLecture({ id: 'evt-a', organization: '다른기관', summary: '일반 강의', contactPerson: '홍길동' }),
    createLecture({ id: 'evt-b', organization: '주식회사 에이비씨', summary: 'ABC 특강', contactPerson: '김담당' }),
  ];

  const result = matchDepositToLectures(parsed, lectures);
  assert.equal(result.status, 'matched');
  assert.ok(result.matched);
  assert.equal(result.matched.eventId, 'evt-b');
  assert.equal(result.candidates.length, 2);
});

test('9. 일치 후보 0건 → not_found', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 999,000원 세종중학교' });
  const result = matchDepositToLectures(parsed, [createLecture({ fee: 250000 })]);

  assert.equal(result.status, 'not_found');
  assert.equal(result.matched, undefined);
  assert.equal(result.candidates.length, 0);
});

test('10. 연말·연초 MM/DD 경계 연도 보정 및 실존 달력 날짜 검증', () => {
  const prevYear = parseWooriPushDeposit(
    { text: '입금 250,000원 세종중학교', timestamp: '12/29' },
    '2027-01-03',
  );
  assert.equal(prevYear.depositDate, '2026-12-29');

  const nextYear = parseWooriPushDeposit(
    { text: '입금 250,000원 세종중학교', timestamp: '01/02' },
    '2026-12-30',
  );
  assert.equal(nextYear.depositDate, '2027-01-02');

  const invalidShort = parseWooriPushDeposit(
    { text: '입금 250,000원 세종중학교', timestamp: '02/31' },
    '2026-03-01',
  );
  assert.equal(invalidShort.depositDate, '2026-03-01');

  const invalidLeap = parseWooriPushDeposit(
    { text: '입금 250,000원 세종중학교', timestamp: '2026-02-29' },
    '2026-03-01',
  );
  assert.equal(invalidLeap.depositDate, '2026-03-01');
});

test('11. 입금자명에 지급/취소가 포함된 정상 입금 통과 vs 실제 출금/입금취소/자동출금 무시', () => {
  const validPaySender = parseWooriPushDeposit({ text: '입금 250,000원 강사료지급' });
  assert.equal(validPaySender.isDeposit, true);
  assert.equal(validPaySender.amount, 250000);
  assert.equal(validPaySender.sender, '강사료지급');

  const validCancelSender = parseWooriPushDeposit({ text: '입금 250,000원 취소분환급' });
  assert.equal(validCancelSender.isDeposit, true);
  assert.equal(validCancelSender.amount, 250000);
  assert.equal(validCancelSender.sender, '취소분환급');

  for (const text of [
    '[우리은행] 출금 50,000원 입금정산',
    '우리WON뱅킹 입금취소 250,000원 세종중학교',
    '자동출금 100,000원',
  ]) {
    const ignored = parseWooriPushDeposit({ text });
    assert.equal(ignored.isDeposit, false);
    assert.equal(ignored.amount, 0);
  }
});

test('12. rawDescription 템플릿 상투어 2글자 오매칭 방지 및 명시 라벨 우선 매칭', () => {
  // 상투어 2글자('안내')는 일반 본문에 있어도 nameMatched가 되면 안 됨
  const boilerplateParsed = parseWooriPushDeposit({ text: '입금 250,000원 안내' });
  const boilerplateResult = matchDepositToLectures(boilerplateParsed, [
    createLecture({ id: 'evt-1', organization: '가나초', summary: '특강A', contactPerson: '박민수', rawDescription: '교육 안내 및 주차 안내' }),
    createLecture({ id: 'evt-2', organization: '다라중', summary: '특강B', contactPerson: '이영희', rawDescription: '사전 안내 및 자료 안내' }),
  ]);
  assert.equal(boilerplateResult.status, 'not_found');
  assert.equal(boilerplateResult.candidates[0].nameMatched, false);
  assert.equal(boilerplateResult.candidates[1].nameMatched, false);

  // 명시 라벨(1. 기관명 / 3. 담당자) 값은 2글자라도 정상 매칭
  const labeledParsed = parseWooriPushDeposit({ text: '입금 250,000원 희망' });
  const labeledResult = matchDepositToLectures(labeledParsed, [
    createLecture({ id: 'evt-1', organization: '가나초', summary: '특강A', contactPerson: '박민수', rawDescription: '1. 기관명: 가나초\n3. 담당자: 박민수' }),
    createLecture({ id: 'evt-2', organization: '다라중', summary: '특강B', contactPerson: '이영희', rawDescription: '1. 기관명: 희망중학교\n3. 담당자: 이민지' }),
  ]);
  assert.equal(labeledResult.status, 'matched');
  assert.equal(labeledResult.matched.eventId, 'evt-2');

  // 일반 본문 3글자 이상 일치는 정상 허용
  const threeCharParsed = parseWooriPushDeposit({ text: '입금 250,000원 대한교육원' });
  const threeCharResult = matchDepositToLectures(threeCharParsed, [
    createLecture({ id: 'evt-1', organization: '가나초', summary: '특강A', contactPerson: '박민수', rawDescription: '일반 메모' }),
    createLecture({ id: 'evt-2', organization: '다라중', summary: '특강B', contactPerson: '이영희', rawDescription: '입금 관련 메모: 대한교육원 위탁' }),
  ]);
  assert.equal(threeCharResult.status, 'matched');
  assert.equal(threeCharResult.matched.eventId, 'evt-2');
});

test('13. 동일 금액 2건 + 입금자명 2건 모두 일치 → ambiguous (자동 선택 금지)', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 250,000원 세종중학교' });
  const result = matchDepositToLectures(parsed, [
    createLecture({ id: 'evt-a', organization: '세종중학교', summary: '오전 특강' }),
    createLecture({ id: 'evt-b', organization: '세종중학교', summary: '오후 특강' }),
  ]);
  assert.equal(result.status, 'ambiguous');
  assert.equal(result.matched, undefined);
  assert.equal(result.candidates.length, 2);
});

test('14. 엄격 매칭: 금액만 일치하고 입금자명 완전 불일치 → not_found (참고 후보 유지)', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 250,000원 김지인' });
  const result = matchDepositToLectures(parsed, [createLecture({ fee: 250000 })]);

  assert.equal(result.status, 'not_found');
  assert.equal(result.matched, undefined);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].nameMatched, false);
});

test('15. 도박예방 + 수원대학교산학협력단 → matched', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 250,000원 수원대학교산학협력단' });
  const result = matchDepositToLectures(parsed, [
    createLecture({ id: 'evt-gamble', organization: '도박문제예방센터', summary: '청소년 도박예방 교육' }),
  ]);

  assert.equal(result.status, 'matched');
  assert.equal(result.matched.eventId, 'evt-gamble');
  assert.equal(result.matched.nameMatched, true);
});

test('16. 안산(교) + 안산교육지원청 / 안산교육중등 → matched', () => {
  const lecture = createLecture({ id: 'evt-ansan', organization: '안산(교)', summary: '안산(교) 연수' });
  for (const sender of ['안산교육지원청', '안산교육중등']) {
    const parsed = parseWooriPushDeposit({ text: `입금 250,000원 ${sender}` });
    const result = matchDepositToLectures(parsed, [lecture]);
    assert.equal(result.status, 'matched');
    assert.equal(result.matched.eventId, 'evt-ansan');
  }
});

test('17. 레몬교실 / 멘토링 / 쉼센터 + 여성비전센터 → matched', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 250,000원 여성비전센터' });
  for (const summary of ['레몬교실 강의', '청년 멘토링 특강', '쉼센터 인권교육']) {
    const result = matchDepositToLectures(parsed, [
      createLecture({ id: `evt-${summary}`, organization: '일반기관', summary }),
    ]);
    assert.equal(result.status, 'matched');
    assert.equal(result.matched.nameMatched, true);
  }
});

test('18. 쉼센터 슈퍼비전 배타 규칙: 한국지능정보원 matched, 여성비전센터 not_found', () => {
  const lecture = createLecture({
    id: 'evt-supervision',
    organization: '쉼센터',
    summary: '쉼센터 슈퍼비전',
  });

  const ok = matchDepositToLectures(
    parseWooriPushDeposit({ text: '입금 250,000원 한국지능정보원' }),
    [lecture],
  );
  assert.equal(ok.status, 'matched');
  assert.equal(ok.matched.eventId, 'evt-supervision');

  const blocked = matchDepositToLectures(
    parseWooriPushDeposit({ text: '입금 250,000원 여성비전센터' }),
    [lecture],
  );
  assert.equal(blocked.status, 'not_found');
  assert.equal(blocked.candidates.length, 1);
  assert.equal(blocked.candidates[0].nameMatched, false);
});

test('19. 대학교→대 축약 및 접미어 제거: 영남대학교 + 영남대재무팀 → matched', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 250,000원 영남대재무팀' });
  const result = matchDepositToLectures(parsed, [
    createLecture({ id: 'evt-yu', organization: '영남대학교', summary: '특강' }),
  ]);

  assert.equal(result.status, 'matched');
  assert.equal(result.matched.eventId, 'evt-yu');
});

test('20. 마약예방 / 마퇴 + 경기마약강사료 (exact 전액 40,000원 포함) → matched', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 40,000원 경기마약강사료' });
  for (const summary of ['마약예방 교육', '마퇴 강의']) {
    const result = matchDepositToLectures(parsed, [
      createLecture({ id: `evt-${summary}`, organization: '협회', summary, fee: 40000 }),
    ]);
    assert.equal(result.status, 'matched');
    assert.equal(result.matched.matchKind, 'exact');
    assert.equal(result.matched.nameMatched, true);
  }
});

test('21. 접두/접미어 유연 매칭: 팽성청소년문화의집 + 급여평택시팽성청소년 → matched', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 250,000원 급여평택시팽성청소년' });
  const result = matchDepositToLectures(parsed, [
    createLecture({ id: 'evt-pyeongtaek', organization: '팽성청소년문화의집', summary: '특강' }),
  ]);

  assert.equal(result.status, 'matched');
  assert.equal(result.matched.eventId, 'evt-pyeongtaek');
});

test('22. 화성(교) / 화성오산(교) + 화성오산생교 → matched', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 250,000원 화성오산생교' });
  for (const summary of ['화성(교) 연수', '화성오산(교) 특강']) {
    const result = matchDepositToLectures(parsed, [
      createLecture({ id: `evt-${summary}`, organization: '교육청', summary }),
    ]);
    assert.equal(result.status, 'matched');
    assert.equal(result.matched.nameMatched, true);
  }
});

test('23. 일반 (교) 지역 prefix 확인: 수원(교)+수원교육지원청 matched vs 수원(교)+안산교육지원청 not_found', () => {
  const lecture = createLecture({ id: 'evt-suwon', organization: '교육청', summary: '수원(교) 연수' });

  const matched = matchDepositToLectures(
    parseWooriPushDeposit({ text: '입금 250,000원 수원교육지원청' }),
    [lecture],
  );
  assert.equal(matched.status, 'matched');
  assert.equal(matched.matched.eventId, 'evt-suwon');

  const mismatched = matchDepositToLectures(
    parseWooriPushDeposit({ text: '입금 250,000원 안산교육지원청' }),
    [lecture],
  );
  assert.equal(mismatched.status, 'not_found');
  assert.equal(mismatched.candidates.length, 1);
  assert.equal(mismatched.candidates[0].nameMatched, false);
});
