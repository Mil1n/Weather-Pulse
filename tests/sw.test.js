import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function worker() {
  const events = {};
  const actions = [];
  const scope = 'https://example.test/weather/';
  runInNewContext(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), {
    URL,
    self: {
      addEventListener: (type, cb) => { events[type] = cb; },
      location: { origin: 'https://example.test' },
      registration: { scope, periodicSync: { unregister: async tag => actions.push(['unregister', tag]) } },
      clients: { claim: async () => actions.push(['claim']) }
    },
    caches: {
      keys: async () => ['weather-pulse:' + scope + ':v8', 'weather-pulse:' + scope + ':v9', 'pulse-settings', 'other-project'],
      delete: async key => actions.push(['delete', key]),
      match: () => assert.fail('Unexpected cache lookup')
    },
    fetch: () => assert.fail('Unexpected network request')
  });
  return { events, actions, scope };
}

test('migration removes the legacy location subscription and cancels periodic checks without reading its contents', async () => {
  const { events, actions, scope } = worker();
  let task;
  events.activate({ waitUntil: promise => { task = promise; } });
  await task;
  assert.deepEqual(actions, [
    ['delete', 'weather-pulse:' + scope + ':v8'],
    ['unregister', 'weather-alerts'],
    ['delete', 'pulse-settings'],
    ['claim']
  ]);
});

test('worker does not handle background weather events or intercept cross-origin requests', () => {
  const { events } = worker();
  for (const event of ['message', 'periodicsync', 'sync', 'push']) assert.equal(events[event], undefined);
  events.fetch({
    request: { method: 'GET', url: 'https://api.example.test/forecast' },
    respondWith: () => assert.fail('Cross-origin request intercepted')
  });
});
