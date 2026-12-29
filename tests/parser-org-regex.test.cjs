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

const { parseLectureText } = loadTsModule('src/lib/parser.ts');

test('parseLectureText: 제목에 정규식 메타문자(+2 등)가 포함되어도 SyntaxError 없이 파싱된다', () => {
  const trickyTitles = [
    '+2 가상중학교',
    '테스트 +2 수납완료',
    'A*B ?C^D$E {1,2}',
    '미닫힘 [긴급 (특강',
    '역슬래시\\파이프|테스트',
  ];

  for (const title of trickyTitles) {
    assert.doesNotThrow(() => {
      const parsed = parseLectureText({
        title,
        description: '일반 메모입니다. 강사료: 100,000원',
      });
      assert.equal(parsed.fee, 100000);
    }, `제목 "${title}" 파싱 시 정규식 오류가 발생하면 안 됩니다.`);
  }
});

test('parseLectureText: 메타문자를 포함한 제목 토큰으로도 본문 기관명 연계 매칭이 동작한다', () => {
  const parsed = parseLectureText({
    title: '특강 A+테스트',
    description: '대상: A+테스트센터 임직원',
  });
  assert.equal(parsed.organization, 'A+테스트센터');
});

test('parseLectureText: 일반 제목 키워드와 본문 기관명 연계 매칭이 기존처럼 동작한다', () => {
  const parsed = parseLectureText({
    title: '보안 예시',
    description: '이번 일정은 예시홀딩스 대상입니다.',
  });
  assert.equal(parsed.organization, '예시홀딩스');
});
