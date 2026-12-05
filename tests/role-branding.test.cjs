const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');
const compiled = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/roleBranding.ts'), 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2021}}).outputText;
const exportsObject = {};
vm.runInNewContext(compiled, { exports: exportsObject });
const { localizeRoleText, roleBranding } = exportsObject;
test('social worker replaces all lecture words including names and menus', () => {
  const source = '강의캘린더 / 강의 캘린더 / 새 강의 등록 / 강의 일정만 보기 / 강의명 / 강의ON / 강의 배정표';
  const result = localizeRoleText(source, 'socialWorker');
  assert.equal(result, '복지캘린더 / 복지캘린더 / 새 복지 등록 / 복지 일정만 보기 / 복지명 / 복지ON / 복지 배정표');
  assert.equal(result.includes('강의'), false);
});
test('lecturer mode preserves original text and switching is reversible', () => {
  const source = '강의 캘린더 - 강의일정/수납체크';
  assert.equal(localizeRoleText(source, 'lecturer'), source);
  assert.equal(localizeRoleText(source, 'socialWorker').includes('강의'), false);
  assert.equal(localizeRoleText(source, 'lecturer'), source);
});
test('role branding matches install manifest names without changing app identity', () => {
  const lecturer = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/manifest.json'), 'utf8'));
  const welfare = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/manifest-welfare.json'), 'utf8'));
  assert.equal(welfare.name, roleBranding('socialWorker').name);
  assert.equal(welfare.short_name, '복지캘린더');
  assert.equal(welfare.id, lecturer.id);
  assert.equal(welfare.start_url, lecturer.start_url);
  assert.equal(roleBranding('lecturer').name, lecturer.name);
  assert.equal(roleBranding('socialWorker').title.includes('강의'), false);
});
