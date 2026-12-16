import test from 'node:test';
import assert from 'node:assert/strict';
import { answerQuestion, buildDayPlan, formatBestTimeText, queryCity, remainingRain, getCurrentHourIndex, summary, buildAdvice, buildAlerts, buildBestTime, parseNaturalQuery } from '../modules/rules.js';

const weather = {
  current: {
    time: '2026-07-18T10:00', temperature_2m: 31, relative_humidity_2m: 50,
    precipitation: 0, weather_code: 0, wind_speed_10m: 12,
  },
  hourly: {
    time: ['2026-07-18T10:00', '2026-07-18T11:00', '2026-07-18T12:00'],
    temperature_2m: [31, 23, 20], precipitation_probability: [10, 5, 60], uv_index: [7, 4, 2], wind_speed_10m: [12, 8, 20],
  },
  daily: { precipitation_probability_max: [65] },
};

test('buildAdvice includes context-specific outdoor guidance', () => {
  const advice = buildAdvice(weather.current, 7, weather.daily, 'run');
  assert.match(advice, /SPF/);
  assert.match(advice, /пробеж/);
});

test('buildAlerts flags heat, rain and UV risks', () => {
  const alerts = buildAlerts(weather.current, 7, weather.daily, null).map(([, text]) => text).join(' ');
  assert.match(alerts, /Жара/);
  assert.match(alerts, /осадков/);
  assert.match(alerts, /UV/);
});

test('buildBestTime prefers lower rain and comfortable temperature', () => {
  const best = buildBestTime(weather);
  assert.equal(best.time, '2026-07-18T11:00');
});

test('parseNaturalQuery extracts city and intent from a natural phrase', () => {
  assert.deepEqual(parseNaturalQuery('Будет ли дождь завтра в Сочи'), { city: 'Сочи', intent: 'rain' });
});

const afternoon = {
  current: { time: '2026-03-01T14:15' },
  hourly: {
    time: ['13:00', '14:00', '15:00', '16:00', '17:00'].map(h => '2026-03-01T' + h),
    precipitation_probability: [90, 10, 45, 70, 20]
  },
  daily: { temperature_2m_min: [0], temperature_2m_max: [20] }
};

test('current hour stays at 14:00 until 15:00 in city time', () => {
  assert.equal(getCurrentHourIndex(afternoon), 1);
});

test('summary excludes past rain and groups consecutive wet hours', () => {
  assert.match(summary(afternoon, 'imperial'), /32°F.*68°F.*15:00 до 17:00.*70%/);
});

test('rain advice ignores earlier peaks and tomorrow', () => {
  const snapshot = structuredClone(afternoon);
  snapshot.hourly.time.push('2026-03-02T00:00');
  snapshot.hourly.precipitation_probability = [90, 10, 5, 0, 0, 80];
  assert.equal(remainingRain(snapshot), 10);
  assert.match(summary(snapshot), /ниже 45%/);
  assert.match(answerQuestion('Нужен ли зонт?', { weather: snapshot }), /без зонта/);
});

test('an active rain window ends at midnight even when the next day is wet', () => {
  const snapshot = structuredClone(afternoon);
  snapshot.current.time = '2026-03-01T23:30';
  snapshot.hourly.time = ['2026-03-01T23:00', '2026-03-02T00:00'];
  snapshot.hourly.precipitation_probability = [65, 95];
  assert.match(summary(snapshot), /23:30 до 00:00.*65%/);
});

test('the day plan separates late evenings and prefers daylight tomorrow', () => {
  const forecast = {
    current: { time: '2026-03-01T21:15' },
    hourly: {
      time: ['2026-03-01T21:00', '2026-03-02T08:00', '2026-03-02T18:00'],
      temperature_2m: [21, 18, 12], precipitation_probability: [0, 10, 95],
      uv_index: [0, 2, 0], is_day: [0, 1, 0],
    },
  };
  const plan = buildDayPlan(forecast);
  assert.deepEqual(plan.map(item => item.label), ['Вечер', 'Завтра · утро']);
  assert.doesNotMatch(plan[0].text, /95%/);
  const best = buildBestTime(forecast);
  assert.match(formatBestTimeText(best, '18°C'), /Завтра около 08:00/);
});

test('an ongoing hour is never recommended in the past', () => {
  const forecast = structuredClone(weather);
  forecast.current.time = '2026-07-18T11:45';
  assert.equal(buildBestTime(forecast).time, forecast.current.time);
});

test('a question about tomorrow uses the second forecast day and chosen units', () => {
  assert.equal(queryCity('Будет ли дождь в Сочи завтра?'), 'Сочи');
  assert.equal(queryCity('Что надеть в дождь?'), '');
  const daily = {
    time: ['2026-07-18', '2026-07-19'], temperature_2m_min: [27, 0],
    temperature_2m_max: [29, 10], precipitation_probability_max: [0, 80],
  };
  const answer = answerQuestion('Будет ли дождь завтра в Сочи?', { weather: { daily }, units: 'imperial' });
  assert.match(answer, /19.*32°F.*50°F.*80%.*зонт/);
  assert.doesNotMatch(answer, /18 июл/);
});
