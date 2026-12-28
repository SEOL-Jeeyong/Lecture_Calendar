const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// src/lib/*.ts 모듈을 외부 의존성 없이 CommonJS로 트랜스파일해 로드
function loadTsModule(relativePath, mocks = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
  const moduleExports = {};
  const customRequire = (specifier) => {
    if (Object.prototype.hasOwnProperty.call(mocks, specifier)) {
      return mocks[specifier];
    }
    const mod = require(specifier);
    if (specifier === 'node:crypto') {
      return { __esModule: true, default: mod, ...mod };
    }
    return mod;
  };
  vm.runInNewContext(compiled, {
    exports: moduleExports,
    require: customRequire,
    process,
    Buffer,
    console,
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
const { matchDepositToLectures, parseSenderAliasRules } = loadTsModule('src/lib/depositMatcher.ts');
const pendingDepositQueue = loadTsModule('src/lib/pendingDepositQueue.ts');
const lectureClassifier = loadTsModule('src/lib/lectureClassifier.ts', {
  '@/lib/traffic': {
    isKoreanPredicateOrEnding: () => false,
  },
});

// 웹훅 POST 핸들러를 모의 Google Calendar 클라이언트와 함께 로드
function loadWebhookRouteWithMockCalendar(calendarStore) {
  const mockNextServer = {
    NextResponse: {
      json(body, init = {}) {
        return {
          status: init.status || 200,
          body,
          async json() {
            return body;
          },
        };
      },
    },
  };

  const mockGoogleapis = {
    google: {
      auth: {
        OAuth2: class MockOAuth2 {
          setCredentials() {}
        },
      },
      calendar: () => ({
        events: {
          async list() {
            return { data: { items: calendarStore.events } };
          },
          async get({ eventId }) {
            const found = calendarStore.events.find((ev) => ev.id === eventId);
            if (!found) throw new Error('Event not found');
            return { data: found };
          },
          async patch({ eventId, requestBody }) {
            calendarStore.patched.push({ eventId, requestBody });
            return { data: { id: eventId } };
          },
          async insert({ calendarId, requestBody }) {
            const created = {
              id: `pending-evt-${calendarStore.inserted.length + 1}`,
              ...requestBody,
            };
            calendarStore.inserted.push({ calendarId, requestBody, id: created.id });
            calendarStore.events.push(created);
            return { data: created };
          },
        },
      }),
    },
  };

  const mockGoogleCalendar = {
    mapEventToLectureItem(ev) {
      const privateJson = ev.extendedProperties && ev.extendedProperties.private && ev.extendedProperties.private.lectureData;
      if (privateJson) {
        const parsed = JSON.parse(privateJson);
        return {
          id: ev.id,
          summary: ev.summary || parsed.summary || '',
          startDateTime: (ev.start && (ev.start.dateTime || ev.start.date)) || '',
          endDateTime: (ev.end && (ev.end.dateTime || ev.end.date)) || '',
          rawDescription: ev.description || '',
          isLecture: Boolean(parsed.isLecture),
          organization: parsed.organization || '',
          contactPerson: parsed.contactPerson || '',
          fee: Number(parsed.fee) || 0,
          isPaid: Boolean(parsed.isPaid),
          paidDate: parsed.paidDate || '',
        };
      }
      const isLec = lectureClassifier.checkIfLectureEvent(ev.summary || '', ev.description || '', 0, '');
      return {
        id: ev.id,
        summary: ev.summary || '',
        startDateTime: (ev.start && (ev.start.dateTime || ev.start.date)) || '',
        endDateTime: (ev.end && (ev.end.dateTime || ev.end.date)) || '',
        rawDescription: ev.description || '',
        isLecture: isLec,
        organization: '',
        contactPerson: '',
        fee: 0,
        isPaid: false,
        paidDate: '',
      };
    },
    formatLectureToPrivateProps(item) {
      return {
        isLecture: item.isLecture,
        isPaid: item.isPaid,
        paidDate: item.paidDate,
        fee: item.fee,
        summary: item.summary,
        organization: item.organization,
        contactPerson: item.contactPerson,
      };
    },
    formatLectureDescription(item) {
      return `${item.summary || ''}\n7. 강사료: ${item.fee}원`;
    },
  };

  return loadTsModule('src/app/api/deposits/webhook/route.ts', {
    'next/server': mockNextServer,
    googleapis: mockGoogleapis,
    '@/types/deposit': { DEPOSIT_WEBHOOK_HEADER: 'x-deposit-secret' },
    '@/lib/googleCalendar': mockGoogleCalendar,
    '@/lib/wooriPushParser': { parseWooriPushDeposit },
    '@/lib/depositMatcher': { matchDepositToLectures, parseSenderAliasRules },
    '@/lib/pendingDepositQueue': pendingDepositQueue,
  });
}

function makeWebhookRequest(payload, secret = 'test-secret') {
  const raw = JSON.stringify(payload);
  const headers = new Map([
    ['x-deposit-secret', secret],
  ]);
  return {
    headers: {
      get(name) {
        return headers.get(String(name).toLowerCase()) || null;
      },
    },
    async text() {
      return raw;
    },
  };
}

function withWebhookEnv(fn) {
  const keys = [
    'DEPOSIT_WEBHOOK_SECRET',
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'GOOGLE_REFRESH_TOKEN',
    'GOOGLE_CALENDAR_ID',
    'DEPOSIT_SENDER_ALIASES_JSON',
  ];
  const backup = {};
  for (const key of keys) backup[key] = process.env[key];
  process.env.DEPOSIT_WEBHOOK_SECRET = 'test-secret';
  process.env.GOOGLE_CLIENT_ID = 'dummy-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'dummy-client-secret';
  process.env.GOOGLE_REFRESH_TOKEN = 'dummy-refresh-token';
  process.env.GOOGLE_CALENDAR_ID = 'primary';
  delete process.env.DEPOSIT_SENDER_ALIASES_JSON;

  const restore = () => {
    for (const key of keys) {
      if (backup[key] === undefined) delete process.env[key];
      else process.env[key] = backup[key];
    }
  };

  return Promise.resolve()
    .then(fn)
    .finally(restore);
}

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
  const parsed = parseWooriPushDeposit({ text: '입금 250,000원 박가상' });
  const result = matchDepositToLectures(parsed, [createLecture({ fee: 250000 })]);

  assert.equal(result.status, 'not_found');
  assert.equal(result.matched, undefined);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].nameMatched, false);
});

test('15. aliasRules 기본 매칭 (matchAll + senders)', () => {
  const aliasRules = parseSenderAliasRules(
    JSON.stringify([
      {
        matchAll: ['알파강의'],
        senders: ['예시기관A', '가상협력단'],
      },
    ]),
  );
  const parsed = parseWooriPushDeposit({ text: '입금 250,000원 예시기관A' });
  const result = matchDepositToLectures(
    parsed,
    [createLecture({ id: 'evt-alpha', organization: '알파센터', summary: '알파강의 특강' })],
    aliasRules,
  );

  assert.equal(result.status, 'matched');
  assert.equal(result.matched.eventId, 'evt-alpha');
  assert.equal(result.matched.nameMatched, true);
});

test('16. exclusive: true 구체 규칙 우선 및 배타 차단 (exclude 동작 포함)', () => {
  const aliasRules = parseSenderAliasRules(
    JSON.stringify([
      {
        matchAll: ['알파센터', '가상슈퍼비전'],
        senders: ['가상정보원'],
        exclusive: true,
      },
      {
        matchAll: ['알파센터'],
        exclude: ['가상슈퍼비전'],
        senders: ['알파운영단'],
      },
    ]),
  );

  const supervisionLecture = createLecture({
    id: 'evt-supervision',
    organization: '알파센터',
    summary: '알파센터 가상슈퍼비전',
  });
  const ok = matchDepositToLectures(
    parseWooriPushDeposit({ text: '입금 250,000원 가상정보원' }),
    [supervisionLecture],
    aliasRules,
  );
  assert.equal(ok.status, 'matched');
  assert.equal(ok.matched.eventId, 'evt-supervision');

  // 배타 규칙에 걸려 다른 별칭 규칙·폴백으로 내려가지 않고 차단됨
  const blocked = matchDepositToLectures(
    parseWooriPushDeposit({ text: '입금 250,000원 알파운영단' }),
    [supervisionLecture],
    aliasRules,
  );
  assert.equal(blocked.status, 'not_found');
  assert.equal(blocked.candidates.length, 1);
  assert.equal(blocked.candidates[0].nameMatched, false);

  // exclude 대상이 없는 일반 강의는 두 번째 규칙으로 매칭됨
  const normalLecture = createLecture({
    id: 'evt-alpha-normal',
    organization: '일반기관',
    summary: '알파센터 기초강의',
  });
  const normalMatched = matchDepositToLectures(
    parseWooriPushDeposit({ text: '입금 250,000원 알파운영단' }),
    [normalLecture],
    aliasRules,
  );
  assert.equal(normalMatched.status, 'matched');
  assert.equal(normalMatched.matched.eventId, 'evt-alpha-normal');
});

test('17. 잘못된 DEPOSIT_SENDER_ALIASES_JSON 입력 시 throw 없이 [] 반환', () => {
  const invalidInputs = [
    undefined,
    '',
    '   ',
    '{not-json',
    '{}',
    '"string"',
    '123',
    JSON.stringify([
      null,
      'invalid',
      { matchAll: [], senders: ['예시기관A'] },
      { matchAll: ['알파강의'], senders: ['   '] },
      { matchAll: [123], senders: ['예시기관A'] },
    ]),
  ];

  for (const input of invalidInputs) {
    const rules = parseSenderAliasRules(input);
    assert.equal(Array.isArray(rules), true);
    assert.equal(rules.length, 0);
  }
});

test('18. 범용 (교) 규칙: 가상시(교)+가상교육지원청 matched vs 가상시(교)+타지역교육지원청 not_found', () => {
  const lecture = createLecture({ id: 'evt-region', organization: '교육기관', summary: '가상시(교) 연수' });

  const matched = matchDepositToLectures(
    parseWooriPushDeposit({ text: '입금 250,000원 가상교육지원청' }),
    [lecture],
  );
  assert.equal(matched.status, 'matched');
  assert.equal(matched.matched.eventId, 'evt-region');

  const mismatched = matchDepositToLectures(
    parseWooriPushDeposit({ text: '입금 250,000원 타지역교육지원청' }),
    [lecture],
  );
  assert.equal(mismatched.status, 'not_found');
  assert.equal(mismatched.candidates.length, 1);
  assert.equal(mismatched.candidates[0].nameMatched, false);
});

test('19. 범용 축약 매칭: 가상대학교 ↔ 가상대재무팀 → matched', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 250,000원 가상대재무팀' });
  const result = matchDepositToLectures(parsed, [
    createLecture({ id: 'evt-univ', organization: '가상대학교', summary: '특강' }),
  ]);

  assert.equal(result.status, 'matched');
  assert.equal(result.matched.eventId, 'evt-univ');
});

test('20. 범용 접두/접미어 유연 매칭: 예시센터문화의집 ↔ 급여테스트시예시센터 → matched', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 250,000원 급여테스트시예시센터' });
  const result = matchDepositToLectures(parsed, [
    createLecture({ id: 'evt-culture', organization: '예시센터문화의집', summary: '특강' }),
  ]);

  assert.equal(result.status, 'matched');
  assert.equal(result.matched.eventId, 'evt-culture');
});

test('21. 금액 앞 입금자명 파싱 폴백 및 기존 금액 뒤 형식 회귀 없음', () => {
  const prefixSender = parseWooriPushDeposit({
    text: '[입금] 가나다경찰서경무 191,520원(2026-12-28 14:34:42)',
  });
  assert.equal(prefixSender.isDeposit, true);
  assert.equal(prefixSender.amount, 191520);
  assert.equal(prefixSender.sender, '가나다경찰서경무');

  const prefixCorp = parseWooriPushDeposit({
    text: '[입금] (주)가나다교육 210,000원(2026-12-28 14:34:42)',
  });
  assert.equal(prefixCorp.isDeposit, true);
  assert.equal(prefixCorp.amount, 210000);
  assert.equal(prefixCorp.sender, '(주)가나다교육');

  // 금액 뒤에 유효한 입금자명이 있으면 기존 동작 그대로 유지
  const suffixSender = parseWooriPushDeposit({
    text: '우리WON뱅킹 입금 250,000원 세종중학교 12/28 14:34',
  });
  assert.equal(suffixSender.isDeposit, true);
  assert.equal(suffixSender.amount, 250000);
  assert.equal(suffixSender.sender, '세종중학교');
});

test('22. 부서 접미어(경무 등) 제거 핵심 토큰으로 본문 참고사항 매칭 및 8.8% 원천징수 확정', () => {
  const parsed = parseWooriPushDeposit({
    text: '[입금] 가나다경찰서경무 191,520원(2026-12-28 14:34:42)',
  });
  const result = matchDepositToLectures(parsed, [
    createLecture({
      id: 'evt-police-memo',
      summary: '[유료강의] OO중학교 진로 특강',
      organization: 'OO중학교',
      contactPerson: '',
      fee: 210000,
      rawDescription: '1. 기관명: OO중학교\n7. 강사료: 210,000원\n8. 참고사항: 가나다경찰서, 강사료는 경찰서에서 지급',
    }),
    createLecture({
      id: 'evt-other',
      summary: '[유료강의] 라마중학교 특강',
      organization: '라마중학교',
      contactPerson: '김가상',
      fee: 210000,
      rawDescription: '1. 기관명: 라마중학교\n7. 강사료: 210,000원\n8. 참고사항: 일반 메모',
    }),
  ]);

  assert.equal(result.status, 'matched');
  assert.ok(result.matched);
  assert.equal(result.matched.eventId, 'evt-police-memo');
  assert.equal(result.matched.matchKind, 'net_8_8');
  assert.equal(result.matched.nameMatched, true);
});

test('23. 접미어(경무과·총무팀) 제거 후에도 무관한 기관은 미일치 유지', () => {
  const parsed = parseWooriPushDeposit({
    text: '[입금] 가나다경찰서경무과 191,520원(2026-12-28 14:34:42)',
  });
  const matched = matchDepositToLectures(parsed, [
    createLecture({
      id: 'evt-unrelated',
      summary: '[유료강의] 별개중학교 특강',
      organization: '별개중학교',
      fee: 210000,
      rawDescription: '8. 참고사항: 다라마기관 협조',
    }),
  ]);

  assert.equal(matched.status, 'not_found');
  assert.equal(matched.candidates.length, 1);
  assert.equal(matched.candidates[0].nameMatched, false);
});

test('24. 웹훅 matched → [입금확인필요] 대기 이벤트 생성 안 함', async () => {
  await withWebhookEnv(async () => {
    const calendarStore = {
      events: [
        {
          id: 'evt-match-1',
          summary: '[강의] 가나초등학교 특강',
          start: { dateTime: '2026-12-20T10:00:00+09:00' },
          end: { dateTime: '2026-12-20T12:00:00+09:00' },
          extendedProperties: {
            private: {
              lectureData: JSON.stringify({
                isLecture: true,
                organization: '가나초등학교',
                contactPerson: '김가상',
                fee: 250000,
                isPaid: false,
              }),
            },
          },
        },
      ],
      patched: [],
      inserted: [],
    };
    const { POST } = loadWebhookRouteWithMockCalendar(calendarStore);
    const res = await POST(
      makeWebhookRequest({
        text: '[가상은행] 입금 250,000원 가나초등학교 잔액 1,000,000원',
        timestamp: '2026-12-28T10:00:00+09:00',
      })
    );

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'matched');
    assert.equal(calendarStore.patched.length, 1);
    assert.equal(calendarStore.inserted.length, 0);
  });
});

test('25. 웹훅 not_found → [입금확인필요] 이벤트 생성 + 계좌번호 마스킹 확인', async () => {
  await withWebhookEnv(async () => {
    const calendarStore = {
      events: [],
      patched: [],
      inserted: [],
    };
    const { POST } = loadWebhookRouteWithMockCalendar(calendarStore);
    const res = await POST(
      makeWebhookRequest({
        text: '[가상은행] 계좌 1002-123-456789 입금 330,000원 미상기관A 1002987654321 잔액 2,000,000원',
        timestamp: '2026-12-28T11:30:00+09:00',
      })
    );

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'not_found');
    assert.equal(res.body.pendingQueued, true);
    assert.equal(res.body.pendingSkippedDuplicate, false);
    assert.ok(res.body.pendingEventId);
    assert.equal(calendarStore.inserted.length, 1);
    assert.equal(calendarStore.inserted[0].calendarId, 'primary');

    const created = calendarStore.inserted[0].requestBody;
    assert.equal(created.start.date, '2026-12-28');
    assert.equal(created.end.date, '2026-12-29');
    assert.ok(created.summary.startsWith('[입금확인필요] 330,000원 - '));
    assert.ok(!created.summary.includes('1002987654321'));
    assert.ok(created.description.includes('상태: 미매칭 (not_found)'));
    assert.ok(created.description.includes('입금일: 2026-12-28'));
    assert.ok(created.description.includes('입금금액: 330,000원'));
    assert.ok(!created.description.includes('1002-123-456789'));
    assert.ok(!created.description.includes('1002987654321'));
    assert.ok(created.description.includes('***'));
    assert.match(created.description, /dedupeKey: deposit-pending:[0-9a-f]{16}/);
  });
});

test('26. 웹훅 ambiguous → [입금확인필요] 이벤트 생성 + 후보 요약 포함 확인', async () => {
  await withWebhookEnv(async () => {
    const calendarStore = {
      events: [
        {
          id: 'evt-amb-1',
          summary: '[강의] 예시중학교 오전 특강',
          start: { dateTime: '2026-12-18T10:00:00+09:00' },
          end: { dateTime: '2026-12-18T12:00:00+09:00' },
          extendedProperties: {
            private: {
              lectureData: JSON.stringify({
                isLecture: true,
                organization: '예시중학교',
                contactPerson: '김가상',
                fee: 250000,
                isPaid: false,
              }),
            },
          },
        },
        {
          id: 'evt-amb-2',
          summary: '[강의] 예시중학교 오후 특강',
          start: { dateTime: '2026-12-19T14:00:00+09:00' },
          end: { dateTime: '2026-12-19T16:00:00+09:00' },
          extendedProperties: {
            private: {
              lectureData: JSON.stringify({
                isLecture: true,
                organization: '예시중학교',
                contactPerson: '이가상',
                fee: 250000,
                isPaid: false,
              }),
            },
          },
        },
      ],
      patched: [],
      inserted: [],
    };
    const { POST } = loadWebhookRouteWithMockCalendar(calendarStore);
    const res = await POST(
      makeWebhookRequest({
        text: '[가상은행] 입금 250,000원 예시중학교',
        timestamp: '2026-12-28T13:00:00+09:00',
      })
    );

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ambiguous');
    assert.equal(res.body.pendingQueued, true);
    assert.equal(res.body.pendingSkippedDuplicate, false);
    assert.equal(calendarStore.inserted.length, 1);

    const created = calendarStore.inserted[0].requestBody;
    assert.ok(created.summary.startsWith('[입금확인필요] 250,000원 - 예시중학교'));
    assert.ok(created.description.includes('상태: 모호함 (ambiguous)'));
    assert.ok(created.description.includes('후보 요약:'));
    assert.ok(created.description.includes('예시중학교 오전 특강'));
    assert.ok(created.description.includes('예시중학교 오후 특강'));
    assert.ok(created.description.includes('2026-12-18'));
    assert.ok(created.description.includes('250,000원'));
  });
});

test('27. 동일 입금 재전송 → dedupeKey 중복 생성 방지 확인', async () => {
  await withWebhookEnv(async () => {
    const calendarStore = {
      events: [],
      patched: [],
      inserted: [],
    };
    const { POST } = loadWebhookRouteWithMockCalendar(calendarStore);
    const payload = {
      text: '[가상은행] 입금 180,000원 알수없는기관',
      timestamp: '2026-12-28T15:00:00+09:00',
    };

    const first = await POST(makeWebhookRequest(payload));
    const second = await POST(makeWebhookRequest(payload));

    assert.equal(first.status, 200);
    assert.equal(first.body.pendingQueued, true);
    assert.equal(first.body.pendingSkippedDuplicate, false);

    assert.equal(second.status, 200);
    assert.equal(second.body.pendingQueued, false);
    assert.equal(second.body.pendingSkippedDuplicate, true);
    assert.equal(second.body.pendingEventId, first.body.pendingEventId);
    assert.equal(calendarStore.inserted.length, 1);
  });
});

test('28. 웹훅 비입금(ignored_non_deposit) → 대기 이벤트 생성 안 함', async () => {
  await withWebhookEnv(async () => {
    const calendarStore = {
      events: [],
      patched: [],
      inserted: [],
    };
    const { POST } = loadWebhookRouteWithMockCalendar(calendarStore);
    const res = await POST(
      makeWebhookRequest({
        text: '[가상은행] 출금 50,000원 편의점',
        timestamp: '2026-12-28T16:00:00+09:00',
      })
    );

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ignored_non_deposit');
    assert.equal(calendarStore.inserted.length, 0);
    assert.equal(calendarStore.patched.length, 0);
  });
});

test('29. [입금확인필요] 이벤트는 강의 분류 및 강의 매칭 후보에서 제외됨', () => {
  const pendingTitle = '[입금확인필요] 250,000원 - 세종중학교';
  const pendingDesc = '상태: 미매칭 (not_found)\n입금일: 2026-12-28\n입금금액: 250,000원\n후보 요약:\n- 세종중학교 특강 010-1234-5678';

  assert.equal(lectureClassifier.checkIfExcludedNonLectureEvent(pendingTitle, pendingDesc), true);
  assert.equal(
    lectureClassifier.checkIfLectureEvent(pendingTitle, pendingDesc, 250000, '세종중학교'),
    false
  );

  // isLecture가 실수로 true로 넘어와도 matchDepositToLectures가 방어적으로 제외
  const parsed = parseWooriPushDeposit({ text: '입금 250,000원 세종중학교' });
  const matchResult = matchDepositToLectures(parsed, [
    createLecture({
      id: 'pending-fake',
      summary: pendingTitle,
      organization: '세종중학교',
      fee: 250000,
      isLecture: true,
    }),
  ]);
  assert.equal(matchResult.status, 'not_found');
  assert.equal(matchResult.candidates.length, 0);
});

test('30. 대기 큐 필터: 소액(20,000원)·후보 0건 → 미저장(pendingSkippedFilter: true)', async () => {
  await withWebhookEnv(async () => {
    const calendarStore = { events: [], patched: [], inserted: [] };
    const { POST } = loadWebhookRouteWithMockCalendar(calendarStore);
    const res = await POST(
      makeWebhookRequest({
        text: '[가상은행] 입금 20,000원 홍길동',
        timestamp: '2026-12-28T10:00:00+09:00',
      })
    );

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'not_found');
    assert.equal(res.body.pendingQueued, false);
    assert.equal(res.body.pendingSkippedFilter, true);
    assert.equal(calendarStore.inserted.length, 0);
  });
});

test('31. 대기 큐 필터: 1원·이자·환급·보험 → 미저장(pendingSkippedFilter: true)', async () => {
  await withWebhookEnv(async () => {
    const cases = [
      '[가상은행] 입금 1원 가상인증',
      '[가상은행] 입금 120,000원 결산이자',
      '[가상은행] 입금 80,000원 카드환급',
      '[가상은행] 입금 95,000원 가상보험지급',
    ];

    for (const text of cases) {
      const calendarStore = { events: [], patched: [], inserted: [] };
      const { POST } = loadWebhookRouteWithMockCalendar(calendarStore);
      const res = await POST(
        makeWebhookRequest({
          text,
          timestamp: '2026-12-28T11:00:00+09:00',
        })
      );

      assert.equal(res.status, 200);
      assert.equal(res.body.pendingQueued, false);
      assert.equal(res.body.pendingSkippedFilter, true);
      assert.equal(calendarStore.inserted.length, 0);
    }
  });
});

test('32. 대기 큐 필터: 30,000원·후보 1건(조건 A) → 저장', async () => {
  await withWebhookEnv(async () => {
    const calendarStore = {
      events: [
        {
          id: 'evt-small-fee',
          summary: '[강의] 가나센터 미니특강',
          start: { dateTime: '2026-12-20T10:00:00+09:00' },
          end: { dateTime: '2026-12-20T11:00:00+09:00' },
          extendedProperties: {
            private: {
              lectureData: JSON.stringify({
                isLecture: true,
                organization: '가나센터',
                contactPerson: '김가상',
                fee: 30000,
                isPaid: false,
              }),
            },
          },
        },
      ],
      patched: [],
      inserted: [],
    };
    const { POST } = loadWebhookRouteWithMockCalendar(calendarStore);
    const res = await POST(
      makeWebhookRequest({
        text: '[가상은행] 입금 30,000원 알수없는입금자',
        timestamp: '2026-12-28T12:00:00+09:00',
      })
    );

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'not_found');
    assert.equal(res.body.pendingQueued, true);
    assert.equal(res.body.pendingSkippedFilter, undefined);
    assert.equal(calendarStore.inserted.length, 1);
  });
});

test('33. 대기 큐 필터: 100,000원·후보 0건(조건 B) → 저장', async () => {
  await withWebhookEnv(async () => {
    const calendarStore = { events: [], patched: [], inserted: [] };
    const { POST } = loadWebhookRouteWithMockCalendar(calendarStore);
    const res = await POST(
      makeWebhookRequest({
        text: '[가상은행] 입금 100,000원 미상기관B',
        timestamp: '2026-12-28T13:00:00+09:00',
      })
    );

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'not_found');
    assert.equal(res.body.pendingQueued, true);
    assert.equal(res.body.pendingSkippedFilter, undefined);
    assert.equal(calendarStore.inserted.length, 1);
  });
});

test('34. 대기 큐 필터: 30,000원·후보 0건·예외 키워드 포함 → 무조건 저장', async () => {
  await withWebhookEnv(async () => {
    const prevKeywords = process.env.DEPOSIT_ALWAYS_QUEUE_KEYWORDS;
    process.env.DEPOSIT_ALWAYS_QUEUE_KEYWORDS = 'DummyVendor, 예시외업체';
    try {
      const calendarStore = { events: [], patched: [], inserted: [] };
      const { POST } = loadWebhookRouteWithMockCalendar(calendarStore);
      const res = await POST(
        makeWebhookRequest({
          text: '[가상은행] 입금 30,000원 dummyvendor',
          timestamp: '2026-12-28T14:00:00+09:00',
        })
      );

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'not_found');
      assert.equal(res.body.pendingQueued, true);
      assert.equal(res.body.pendingSkippedFilter, undefined);
      assert.equal(calendarStore.inserted.length, 1);
    } finally {
      if (prevKeywords === undefined) delete process.env.DEPOSIT_ALWAYS_QUEUE_KEYWORDS;
      else process.env.DEPOSIT_ALWAYS_QUEUE_KEYWORDS = prevKeywords;
    }
  });
});

test('35. buildPendingDepositEvent depositDate 누락/형식오류 시 KST 오늘 날짜와 +1일 end.date 사용', () => {
  const kstToday = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [y, m, d] = kstToday.split('-').map(Number);
  const nextUtc = new Date(Date.UTC(y, m - 1, d + 1));
  const kstTomorrow = `${nextUtc.getUTCFullYear()}-${String(nextUtc.getUTCMonth() + 1).padStart(2, '0')}-${String(nextUtc.getUTCDate()).padStart(2, '0')}`;

  for (const badDate of ['', '   ', '2026/12/28', 'invalid-date']) {
    const eventBody = pendingDepositQueue.buildPendingDepositEvent('not_found', {
      isDeposit: true,
      amount: 150000,
      sender: '가상기관',
      depositDate: badDate,
      rawText: '[가상은행] 입금 150,000원 가상기관',
    });

    assert.equal(eventBody.start.date, kstToday);
    assert.equal(eventBody.end.date, kstTomorrow);
    assert.ok(eventBody.description.includes(`입금일: ${kstToday}`));
  }
});

test('36. 반올림 오차(±3,000원): 이름 일치 + 29,000원 vs 26,000원(차액 3,000원) → matched', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 26,000원 가상교육센터' });
  const result = matchDepositToLectures(parsed, [
    createLecture({
      id: 'evt-rounding-ok',
      summary: '[강의] 가상교육센터 특강',
      organization: '가상교육센터',
      fee: 29000,
    }),
  ]);

  assert.equal(result.status, 'matched');
  assert.ok(result.matched);
  assert.equal(result.matched.eventId, 'evt-rounding-ok');
  assert.equal(result.matched.nameMatched, true);
  assert.equal(result.matched.matchKind, 'exact');
  assert.equal(result.matched.score, 130);
});

test('37. 반올림 오차(±3,000원): 이름 불일치 + 29,000원 vs 28,020원 → not_found(차단)', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 28,020원 타기관입금자' });
  const result = matchDepositToLectures(parsed, [
    createLecture({
      id: 'evt-rounding-block',
      summary: '[강의] 가상교육센터 특강',
      organization: '가상교육센터',
      fee: 29000,
    }),
  ]);

  assert.equal(result.status, 'not_found');
  assert.equal(result.matched, undefined);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].nameMatched, false);
});

test('38. 반올림 오차(±3,000원): 이름 일치 + 29,000원 vs 25,999원(차액 3,001원 > 3,000원) → not_found', () => {
  const parsed = parseWooriPushDeposit({ text: '입금 25,999원 가상교육센터' });
  const result = matchDepositToLectures(parsed, [
    createLecture({
      id: 'evt-rounding-over',
      summary: '[강의] 가상교육센터 특강',
      organization: '가상교육센터',
      fee: 29000,
    }),
  ]);

  assert.equal(result.status, 'not_found');
  assert.equal(result.matched, undefined);
  assert.equal(result.candidates.length, 0);
});

test('39. 실제 우리WON뱅킹 입출금알림 입금(금액 앞 입금자명·계좌 줄바꿈·날짜 본문 추출) 파싱', () => {
  const parsed = parseWooriPushDeposit(
    {
      title: '우리WON뱅킹 입출금알림',
      text: '[입금] (주)가상업체 1,160,400원 123-\n456789-01-***계좌 잔액 9,999,999원\n12/28 18:24:48',
    },
    '2026-12-28'
  );

  assert.equal(parsed.isDeposit, true);
  assert.equal(parsed.amount, 1160400);
  assert.equal(parsed.sender, '(주)가상업체');
  assert.equal(parsed.depositDate, '2026-12-28');
});

test('40. 실제 우리WON뱅킹 입출금알림 출금 차단', () => {
  const parsed = parseWooriPushDeposit({
    title: '우리WON뱅킹 입출금알림',
    text: '[출금] 1,000원 테스트 12/28 08:18:00',
  });

  assert.equal(parsed.isDeposit, false);
  assert.equal(parsed.amount, 0);
});

test('41. 기존 [입금] 금액 뒤 입금자명 형식 호환 유지', () => {
  const parsed = parseWooriPushDeposit(
    {
      title: '우리WON뱅킹 입출금알림',
      text: '[입금] 200,000원 홍길동',
    },
    '2026-12-28'
  );

  assert.equal(parsed.isDeposit, true);
  assert.equal(parsed.amount, 200000);
  assert.equal(parsed.sender, '홍길동');
  assert.equal(parsed.depositDate, '2026-12-28');
});

test('42. 월별 합산 일괄 입금 매칭: 2026-11 미수납 더미 강의 6건(각 200,000원) + 1,160,400원(3.3% 공제) → 일괄 matched', async () => {
  const aliasRules = parseSenderAliasRules(
    JSON.stringify([
      {
        matchAll: ['알파캠프'],
        senders: ['(주)가상업체'],
      },
    ])
  );
  const parsed = parseWooriPushDeposit(
    {
      title: '우리WON뱅킹 입출금알림',
      text: '[입금] (주)가상업체 1,160,400원 123-\n456789-01-***계좌 잔액 9,999,999원\n12/28 18:24:48',
    },
    '2026-12-28'
  );
  const batchLectures = [1, 2, 3, 4, 5, 6].map((idx) =>
    createLecture({
      id: `evt-batch-${idx}`,
      summary: `[강의] 알파캠프 ${idx}회차`,
      organization: '더미기관',
      startDateTime: `2026-11-0${idx}T10:00:00+09:00`,
      endDateTime: `2026-11-0${idx}T12:00:00+09:00`,
      fee: 200000,
    })
  );

  const matchResult = matchDepositToLectures(parsed, batchLectures, aliasRules);
  assert.equal(matchResult.status, 'matched');
  assert.ok(Array.isArray(matchResult.matchedLectures));
  assert.equal(matchResult.matchedLectures.length, 6);
  assert.equal(matchResult.matched.matchKind, 'net_3_3');

  // 웹훅 엔드포인트에서 6건 전체가 patch되는지도 검증
  await withWebhookEnv(async () => {
    const prevAliases = process.env.DEPOSIT_SENDER_ALIASES_JSON;
    process.env.DEPOSIT_SENDER_ALIASES_JSON = JSON.stringify([
      { matchAll: ['알파캠프'], senders: ['(주)가상업체'] },
    ]);
    try {
      const calendarStore = {
        events: batchLectures.map((l) => ({
          id: l.id,
          summary: l.summary,
          start: { dateTime: l.startDateTime },
          end: { dateTime: l.endDateTime },
          extendedProperties: {
            private: {
              lectureData: JSON.stringify({
                isLecture: true,
                organization: l.organization,
                fee: l.fee,
                isPaid: false,
              }),
            },
          },
        })),
        patched: [],
        inserted: [],
      };
      const { POST } = loadWebhookRouteWithMockCalendar(calendarStore);
      const res = await POST(
        makeWebhookRequest({
          title: '우리WON뱅킹 입출금알림',
          text: '[입금] (주)가상업체 1,160,400원 123-\n456789-01-***계좌 잔액 9,999,999원\n12/28 18:24:48',
        })
      );

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'matched');
      assert.equal(calendarStore.patched.length, 6);
      assert.equal(calendarStore.inserted.length, 0);
      assert.equal(res.body.updatedEventIds.length, 6);
    } finally {
      if (prevAliases === undefined) delete process.env.DEPOSIT_SENDER_ALIASES_JSON;
      else process.env.DEPOSIT_SENDER_ALIASES_JSON = prevAliases;
    }
  });
});

test('43. 별칭 규칙(matchAll)이 본문(rawDescription) 내 기관/직급 키워드에도 매칭 성공', () => {
  const aliasRules = parseSenderAliasRules(
    JSON.stringify([
      {
        matchAll: ['더미지원단', '전문강사'],
        senders: ['가상위탁기관'],
      },
    ])
  );
  const parsed = parseWooriPushDeposit({
    text: '입금 28,020원 가상위탁기관',
  });
  const result = matchDepositToLectures(
    parsed,
    [
      createLecture({
        id: 'evt-alias-body',
        summary: '[강의] 가나초등학교 일반특강',
        organization: '가나초등학교',
        contactPerson: '김담당',
        rawDescription: '8. 참고사항: 더미지원단 전문강사 파견 강의',
        fee: 29000,
      }),
    ],
    aliasRules
  );

  assert.equal(result.status, 'matched');
  assert.ok(result.matched);
  assert.equal(result.matched.eventId, 'evt-alias-body');
  assert.equal(result.matched.nameMatched, true);
});
