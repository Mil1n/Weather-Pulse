import test from 'node:test';
import assert from 'node:assert/strict';
import { samplePoints } from '../modules/map.js';
import { formatDay, formatHour } from '../modules/formatters.js';

test('sampling grid keeps north above center and wraps the international date line', () => {
  const points = samplePoints({ latitude: 60, longitude: 179.99 });
  assert.equal(points.length, 9);
  assert.deepEqual(points[4], { lat: '60.0000', lon: '179.9900' });
  assert.ok(Number(points[1].lat) > 60 && Number(points[7].lat) < 60);
  assert.ok(Number(points[5].lon) < -179);
  assert.ok(Math.abs((179.99 - Number(points[3].lon)) * 111 * 0.5 - 15) < 0.01);
});

test('city calendar dates and local times do not move with the viewer timezone', () => {
  assert.match(formatDay('2026-03-08'), /8 мар/);
  assert.equal(formatHour('2026-03-08T02:30'), '02:30');
});
