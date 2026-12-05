const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../src/lib/geminiModelResolver.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
test('details mode prefers a fast vision model even when discovery is cached', async () => {
  const exports = {};
  let calls = 0;
  vm.runInNewContext(compiled, {
    exports, console, AbortSignal,
    fetch: async (_url, options) => {
      calls++;
      assert.ok(options.signal, 'model discovery must have a timeout');
      return { ok: true, json: async () => ({ models: ['gemini-4-hydrogen', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'].map(name => ({ name, supportedGenerationMethods: ['generateContent'] })) }) };
    },
  });
  const resolve = exports.resolveAvailableGeminiModels;
  assert.equal((await resolve('test-key')).models[0], 'gemini-4-hydrogen');
  assert.equal((await resolve('test-key', { fastVision: true, preferLite: true })).models[0], 'gemini-2.5-flash-lite');
  assert.equal(calls, 1);
});
