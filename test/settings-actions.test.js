const assert = require('node:assert/strict');
const test = require('node:test');
const { runSettingsPull } = require('../settings-actions.js');

test('startup settings pull loads without saving empty modal fields', async () => {
  const calls = [];

  await runSettingsPull({
    silent: true,
    saveLocal: async () => calls.push('save'),
    load: async () => calls.push('load')
  });

  assert.deepEqual(calls, ['load']);
});

test('manual settings pull saves current fields before loading', async () => {
  const calls = [];

  await runSettingsPull({
    silent: false,
    saveLocal: async () => calls.push('save'),
    load: async () => calls.push('load')
  });

  assert.deepEqual(calls, ['save', 'load']);
});
