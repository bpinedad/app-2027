const assert = require('node:assert/strict');
const test = require('node:test');
const { createDataCache } = require('../data-cache.js');

test('reuses loaded data until explicitly refreshed', async () => {
  let calls = 0;
  const cache = createDataCache(async () => ({ version: ++calls }));

  assert.deepEqual(await cache.load(), { version: 1 });
  assert.deepEqual(await cache.load(), { version: 1 });
  assert.deepEqual(await cache.load(true), { version: 2 });
  assert.equal(calls, 2);
});

test('shares an in-flight request between concurrent consumers', async () => {
  let calls = 0;
  let resolveLoad;
  const cache = createDataCache(() => {
    calls++;
    return new Promise(resolve => { resolveLoad = resolve; });
  });

  const first = cache.load();
  const second = cache.load();
  await Promise.resolve();
  assert.equal(calls, 1);
  resolveLoad('ready');
  assert.deepEqual(await Promise.all([first, second]), ['ready', 'ready']);
});

test('does not cache failed loads', async () => {
  let calls = 0;
  const cache = createDataCache(async () => {
    if (++calls === 1) throw new Error('offline');
    return 'ready';
  });

  await assert.rejects(cache.load(), /offline/);
  assert.equal(await cache.load(), 'ready');
  assert.equal(calls, 2);
});
