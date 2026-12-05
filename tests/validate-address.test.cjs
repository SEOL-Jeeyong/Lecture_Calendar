const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');

// Execute the actual route with only the external API and key resolver replaced.
const source = fs.readFileSync(path.join(__dirname, '../src/app/api/traffic/validate-address/route.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
async function validate(responses, key = { apiKey: 'test-key' }) {
  const exports = {};
  let calls = 0;
  vm.runInNewContext(compiled, {
    exports,
    require: name => {
      if (name === 'next/server') return { NextResponse: { json: body => body } };
      if (name === '@/lib/serverUserConfig') return { resolveEffectiveServerKey: async () => key };
      throw new Error(`Unexpected dependency: ${name}`);
    },
    fetch: async () => {
      const response = responses[calls++];
      if (response instanceof Error) throw response;
      assert.ok(response, 'Unexpected upstream request');
      if (response.raw !== undefined) return new Response(response.raw, { status: response.status ?? 200 });
      return new Response(JSON.stringify(response.body ?? {}), { status: response.status ?? 200 });
    },
  });
  const result = await exports.POST({ json: async () => ({ address: '***REDACTED_ORIGIN_ADDRESS***' }) });
  return { result, calls };
}

for (const [status, code] of [[401, 'TMAP_AUTH_ERROR'], [403, 'TMAP_PERMISSION_ERROR'], [429, 'TMAP_RATE_LIMIT']]) {
  test(`HTTP ${status} is reported instead of address not found`, async () => {
    const { result, calls } = await validate([{ status }]);
    assert.equal(result.valid, false);
    assert.equal(result.code, code);
    assert.match(result.message, new RegExp(String(status)));
    assert.equal(calls, 1);
  });
}
test('missing key preserves the resolver explanation without calling Tmap', async () => {
  const { result, calls } = await validate([], { apiKey: '', message: '기본 키 미설정' });
  assert.equal(result.code, 'TMAP_KEY_MISSING');
  assert.equal(result.message, '기본 키 미설정');
  assert.equal(calls, 0);
});
test('upstream service failure is preserved when fallback finds nothing', async () => {
  const { result } = await validate([{ status: 503 }, {}]);
  assert.equal(result.code, 'TMAP_UPSTREAM_ERROR');
  assert.equal(result.upstreamStatus, 503);
});
test('network and malformed responses do not become address errors', async () => {
  const { result } = await validate([new Error('network'), {}]);
  assert.equal(result.code, 'TMAP_CONNECTION_ERROR');
  assert.equal((await validate([{ raw: 'invalid json' }, {}])).result.code, 'TMAP_CONNECTION_ERROR');
});
test('empty search and rejected matches have different explanations', async () => {
  assert.equal((await validate([{}, {}])).result.code, 'ADDRESS_NOT_FOUND');
  const rejected = { body: { searchPoiInfo: { pois: { poi: [{ name: '다른 장소' }] } } } };
  assert.equal((await validate([{}, rejected])).result.code, 'ADDRESS_MATCH_REJECTED');
});
test('successful POI fallback still works after geocoding service failure', async () => {
  const poi = { name: '성호아파트', upperBizName: '건물/시설', middleAddrName: '화성시', frontLat: '37.2', frontLon: '127.0' };
  const { result } = await validate([{ status: 500 }, { body: { searchPoiInfo: { pois: { poi: [poi] } } } }]);
  assert.equal(result.valid, true);
  assert.equal(result.addressType, 'poi');
});
