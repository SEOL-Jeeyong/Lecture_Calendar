const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const rootDir = path.join(__dirname, '..');
const moduleCache = new Map();

// TypeScript 소스(@/ 별칭 포함)를 외부 도구 없이 CommonJS로 트랜스파일해 로드
function loadTsModule(relativeOrAbsPath) {
  const fullPath = path.isAbsolute(relativeOrAbsPath)
    ? relativeOrAbsPath
    : path.join(rootDir, relativeOrAbsPath);

  if (moduleCache.has(fullPath)) {
    return moduleCache.get(fullPath);
  }

  const source = fs.readFileSync(fullPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  moduleCache.set(fullPath, mod.exports);

  const localRequire = (specifier) => {
    if (specifier.startsWith('@/')) {
      const targetBase = path.join(rootDir, 'src', specifier.slice(2));
      for (const candidate of [`${targetBase}.ts`, `${targetBase}.tsx`, path.join(targetBase, 'index.ts')]) {
        if (fs.existsSync(candidate)) {
          return loadTsModule(candidate);
        }
      }
    }
    if (specifier.startsWith('.')) {
      const targetBase = path.resolve(path.dirname(fullPath), specifier);
      for (const candidate of [`${targetBase}.ts`, `${targetBase}.tsx`, path.join(targetBase, 'index.ts')]) {
        if (fs.existsSync(candidate)) {
          return loadTsModule(candidate);
        }
      }
    }
    return require(specifier);
  };

  vm.runInNewContext(
    `(function(exports, require, module, __filename, __dirname) {\n${compiled}\n})`,
    {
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
      Set,
      Map,
      JSON,
      parseInt,
      parseFloat,
      isNaN,
    },
    { filename: fullPath }
  )(mod.exports, localRequire, mod, fullPath, path.dirname(fullPath));

  moduleCache.set(fullPath, mod.exports);
  return mod.exports;
}

const {
  MAX_LECTURE_FEE,
  MIN_LECTURE_FEE,
  sanitizeLectureFee,
  parseStructuredLectureSections,
  formatStructuredLectureText,
  parseLectureText,
} = loadTsModule('src/lib/parser.ts');

test('1. sanitizeLectureFee: 2,020,000 / 2,000,000 / 2,026,000 / 일반 금액 유지 및 비정상 번호 차단', () => {
  assert.equal(MAX_LECTURE_FEE, 10_000_000);
  assert.equal(sanitizeLectureFee(2020000), 2020000);
  assert.equal(sanitizeLectureFee(2000000), 2000000);
  assert.equal(sanitizeLectureFee(2026000), 2026000);
  assert.equal(sanitizeLectureFee(250000), 250000);
  assert.equal(sanitizeLectureFee(300000), 300000);
  assert.equal(sanitizeLectureFee('2,020,000원'), 2020000);
  assert.equal(sanitizeLectureFee('2,000,000원'), 2000000);
  assert.equal(sanitizeLectureFee('2,026,000원'), 2026000);
  assert.equal(sanitizeLectureFee('250,000원'), 250000);

  // 하한선 보정 및 0/음수/NaN/상한 초과 차단
  assert.equal(sanitizeLectureFee(10000), MIN_LECTURE_FEE);
  assert.equal(sanitizeLectureFee(0), 0);
  assert.equal(sanitizeLectureFee(-50000), 0);
  assert.equal(sanitizeLectureFee(Number.NaN), 0);
  assert.equal(sanitizeLectureFee(MAX_LECTURE_FEE), MAX_LECTURE_FEE);
  assert.equal(sanitizeLectureFee(MAX_LECTURE_FEE + 1), 0);
  assert.equal(sanitizeLectureFee(1219367090), 0); // 사업자등록번호 오인식 차단
});

test('2. parseStructuredLectureSections: 7. 강사료 섹션의 2020000/2000000/2026000/일반 금액 및 입금일 파싱', () => {
  const cases = [
    {
      label: '2020000 (수납완료 - 입금일)',
      line: '2,020,000원 (수납완료 - 입금일: 2026-04-22)',
      expectedFee: 2020000,
      expectedPaid: true,
      expectedDate: '2026-04-22',
    },
    {
      label: '2000000 (수납완료 - 입금일)',
      line: '2,000,000원 (수납완료 - 입금일: 2026-01-15)',
      expectedFee: 2000000,
      expectedPaid: true,
      expectedDate: '2026-01-15',
    },
    {
      label: '2026000 (수납완료 - 입금일)',
      line: '2,026,000원 (수납완료 - 입금일: 2026-05-22)',
      expectedFee: 2026000,
      expectedPaid: true,
      expectedDate: '2026-05-22',
    },
    {
      label: '일반 금액 250000',
      line: '250,000원',
      expectedFee: 250000,
      expectedPaid: undefined,
      expectedDate: '',
    },
    {
      label: '쉼표 없는 2020000',
      line: '2020000',
      expectedFee: 2020000,
      expectedPaid: undefined,
      expectedDate: '',
    },
    {
      label: '쉼표 없는 2026000원',
      line: '2026000원',
      expectedFee: 2026000,
      expectedPaid: undefined,
      expectedDate: '',
    },
    {
      label: '사업자등록번호 제외',
      line: '121-93-67090',
      expectedFee: 0,
      expectedPaid: undefined,
      expectedDate: '',
    },
  ];

  for (const tc of cases) {
    const text = `1. 기관명\n테스트기관\n\n7. 강사료\n${tc.line}\n\n8. 참고사항\n뇌파교육`;
    const parsed = parseStructuredLectureSections(text);
    assert.ok(parsed, `${tc.label}: 구조화 파싱 결과 필요`);
    assert.equal(parsed.fee, tc.expectedFee, `${tc.label}: fee 불일치`);
    assert.equal(parsed.isPaid, tc.expectedPaid, `${tc.label}: isPaid 불일치`);
    assert.equal(parsed.paidDate, tc.expectedDate, `${tc.label}: paidDate 불일치`);
  }
});

test('3. formatStructuredLectureText <-> parseStructuredLectureSections 왕복 유지', () => {
  for (const fee of [2020000, 2000000, 2026000, 350000]) {
    const formatted = formatStructuredLectureText({
      organization: '테스트기관',
      orgAddress: '세종시 테스트로 1',
      contactPerson: '담당자',
      contactPhone1: '010-0000-0000',
      contactPhone2: '',
      visitLocation: '',
      lectureLocation: '강당',
      notes: '뇌파교육',
      fee,
      isPaid: true,
      paidDate: '2026-04-22',
    });
    const reparsed = parseStructuredLectureSections(formatted);
    assert.ok(reparsed);
    assert.equal(reparsed.fee, fee, `왕복 후 fee(${fee}) 유지 실패`);
    assert.equal(reparsed.isPaid, true);
    assert.equal(reparsed.paidDate, '2026-04-22');
  }
});

test('4. parseLectureText: 자유 텍스트 강사료 추출', () => {
  const cases = [
    ['뇌파교육 강사료: 2,020,000원', 2020000],
    ['뇌파교육 강사료: 2,000,000원', 2000000],
    ['뇌파교육 강사료: 2,026,000원', 2026000],
    ['특강 강사료: 250,000원', 250000],
  ];

  for (const [text, expectedFee] of cases) {
    const parsed = parseLectureText({ title: '뇌파교육', description: text });
    assert.equal(parsed.fee, expectedFee, `${text}: 추출 금액 불일치`);
  }
});
