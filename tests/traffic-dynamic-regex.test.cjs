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
  extractRegionHint,
  resolveShortLocationName,
  extractDestinationQuery,
} = loadTsModule('src/lib/traffic.ts');

test('traffic: 정규식 메타문자(+2, 괄호, 대괄호 등)가 포함된 가상 입력에서도 오류 없이 처리된다', () => {
  const trickyInputs = [
    '+2 가상중학교',
    '테스트교육청 +2 [긴급] (특강)',
    'A*B ?C^D$E {1,2} 쉼센터',
    '미닫힘 (가상고교',
  ];

  for (const input of trickyInputs) {
    assert.doesNotThrow(() => {
      extractRegionHint(input);
      resolveShortLocationName(input);
      extractDestinationQuery({ summary: input, organization: input });
    }, `입력 "${input}" 처리 시 정규식 오류가 발생하면 안 됩니다.`);
  }
});

test('traffic: extractRegionHint 및 extractDestinationQuery의 기존 동작이 유지된다', () => {
  assert.equal(extractRegionHint('테스트교육청 테스트고'), '테스트');
  assert.equal(extractRegionHint('테스트 지역 없음'), '');
  assert.equal(resolveShortLocationName('가상센터'), '가상센터');
  assert.equal(
    extractDestinationQuery({ summary: '특강 테스트센터' }),
    '테스트센터'
  );
});

test('traffic: src/lib/traffic.ts 내 모든 동적 new RegExp 인자가 escapeRegExp를 사용한다', () => {
  const source = fs.readFileSync(path.join(rootDir, 'src/lib/traffic.ts'), 'utf8');
  const lines = source.split(/\r?\n/);
  const dynamicRegExpLines = lines.filter((line) => line.includes('new RegExp('));

  assert.equal(dynamicRegExpLines.length, 3, '동적 new RegExp 호출 수가 예상과 다릅니다.');
  for (const line of dynamicRegExpLines) {
    assert.ok(
      line.includes('escapeRegExp('),
      `이스케이프 누락 의심: ${line.trim()}`
    );
  }
});
