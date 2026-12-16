import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('background checks skip calm weather and alert at most once per local day', async () => {
  const events = {};
  const messages = [];
  let saved = JSON.stringify({ name: 'Берлин', latitude: 52, longitude: 13 });
  const store = {
    match: () => new Response(saved),
    put: async (_, response) => { saved = await response.text(); }
  };
  const hourly = { time: ['2026-01-01T13:00'], precipitation_probability: [10], wind_speed_10m: [15] };
  runInNewContext(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), {
    Response, URLSearchParams, Notification: { permission: 'granted' },
    self: {
      addEventListener: (type, cb) => { events[type] = cb; },
      registration: { showNotification: (_, message) => messages.push(message.body) }
    },
    caches: { open: () => store },
    fetch: () => Response.json({ hourly })
  });
  async function check() {
    let task;
    events.periodicsync({ tag: 'weather-alerts', waitUntil: promise => { task = promise; } });
    await task;
  }
  await check();
  assert.equal(messages.length, 0);
  hourly.precipitation_probability = [70];
  await check();
  await check();
  assert.equal(messages.length, 1);
  assert.match(messages[0], /70%/);
  hourly.time = ['2026-01-02T00:00'];
  hourly.precipitation_probability = [null];
  hourly.wind_speed_10m = [40];
  await check();
  assert.equal(messages.length, 2);
  assert.match(messages[1], /40 км/);
  assert.doesNotMatch(messages[1], /осадков/);
});

test('tab fallback respects permission, the hourly limit and disabling during a fetch', async () => {
  const events = {};
  const permission = { permission: 'denied' };
  let saved = { latitude: 52.52, longitude: 13.41, checked: Date.now() };
  let requests = 0;
  runInNewContext(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), {
    Response, URLSearchParams, Notification: permission,
    self: {
      addEventListener: (type, cb) => { events[type] = cb; },
      registration: { showNotification: () => assert.fail('Unexpected alert') }
    },
    caches: { open: () => ({
      match: () => saved && Response.json(saved),
      put: () => assert.fail('Unexpected subscription write')
    }) },
    fetch: () => {
      requests++;
      saved = null;
      return Response.json({ hourly: {
        time: ['2026-03-02T09:00'], precipitation_probability: [90], wind_speed_10m: [50]
      } });
    }
  });
  async function check() {
    let task;
    events.message({ data: 'weather-alerts', waitUntil: promise => { task = promise; } });
    await task;
  }
  await check();
  permission.permission = 'granted';
  await check();
  assert.equal(requests, 0);
  saved.checked = 0;
  await check();
  await check();
  assert.equal(requests, 1);
});
