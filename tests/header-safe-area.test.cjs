const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/lib/headerSafeArea.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText;

function setup(userAgent, installed) {
  const attributes = new Map();
  const windowEvents = new EventTarget();
  const documentEvents = new EventTarget();
  const media = Object.assign(new EventTarget(), { matches: installed });
  const context = {
    exports: {}, navigator: { userAgent },
    window: {
      matchMedia: () => media,
      addEventListener: windowEvents.addEventListener.bind(windowEvents),
      removeEventListener: windowEvents.removeEventListener.bind(windowEvents),
    },
    document: {
      documentElement: {
        setAttribute: (name, value) => attributes.set(name, value),
        removeAttribute: (name) => attributes.delete(name),
      },
      addEventListener: documentEvents.addEventListener.bind(documentEvents),
      removeEventListener: documentEvents.removeEventListener.bind(documentEvents),
    },
  };
  vm.runInNewContext(compiled, context);
  const cleanup = context.exports.installHeaderSafeAreaFallback();
  return { attributes, media, windowEvents, documentEvents, cleanup };
}

test('Android installed app enables fallback, ordinary browser and iOS do not', () => {
  for (const [ua, installed, expected] of [
    ['Mozilla/5.0 (Linux; Android 15; SM-G991N)', true, true],
    ['Mozilla/5.0 (Linux; Android 15; SM-G991N)', false, false],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', true, false],
    ['Mozilla/5.0 (Windows NT 10.0)', true, false],
  ]) {
    const env = setup(ua, installed);
    assert.equal(env.attributes.has('data-android-pwa'), expected);
    env.cleanup();
  }
});

test('display-mode changes and restored pages update fallback; cleanup removes listeners', () => {
  const env = setup('Android 15', false);
  env.media.matches = true;
  env.media.dispatchEvent(new Event('change'));
  assert.equal(env.attributes.has('data-android-pwa'), true);
  env.attributes.clear();
  env.windowEvents.dispatchEvent(new Event('pageshow'));
  assert.equal(env.attributes.has('data-android-pwa'), true);
  env.media.matches = false;
  env.documentEvents.dispatchEvent(new Event('visibilitychange'));
  assert.equal(env.attributes.has('data-android-pwa'), false);
  env.cleanup();
  env.media.matches = true;
  env.windowEvents.dispatchEvent(new Event('pageshow'));
  env.media.dispatchEvent(new Event('change'));
  assert.equal(env.attributes.has('data-android-pwa'), false);
});
