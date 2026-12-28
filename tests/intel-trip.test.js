import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTripPlace,normalizeSearchResults,wallTimeAt,departureCandidates,legMinutes,buildTrip,forecastUrl,geocodeUrl,hourlyAt } from '../modules/intel-trip.js';
const place=(name,timezone,latitude=50,longitude=20)=>({name,timezone,latitude,longitude});
const utc=v=>new Date(v).toISOString();
test('DST skipped and repeated local departure times, half-hour changes',()=>{
  assert.equal(utc(departureCandidates('2026-12-28T15:00','Europe/Moscow')[0]),'2026-12-28T12:00:00.000Z');
  assert.deepEqual(departureCandidates('2026-03-08T02:30','America/New_York'),[]);
  assert.deepEqual(departureCandidates('2026-11-01T01:30','America/New_York').map(utc),['2026-11-01T05:30:00.000Z','2026-11-01T06:30:00.000Z']);
  assert.deepEqual(departureCandidates('2026-04-05T01:45','Australia/Lord_Howe').map(utc),['2026-04-04T14:45:00.000Z','2026-04-04T15:15:00.000Z']);
  assert.throws(()=>departureCandidates('2026-02-30T12:00','UTC'));
  assert.throws(()=>departureCandidates('2026-02-10T12:00','Not/Real'));
});
test('ordered manual ETA across midnight and local timezone boundaries',()=>{
  const dep=Date.parse('2026-12-28T22:30Z');
  const route=buildTrip([
    {place:place('London','Europe/London')},
    {place:place('Paris','Europe/Paris'),minutes:legMinutes('2','30')},
    {place:place('Delhi','Asia/Kolkata'),minutes:legMinutes('5','15')}
  ],dep);
  assert.equal(route[1].elapsed,150);
  assert.equal(utc(route[1].at),'2026-12-29T01:00:00.000Z');
  assert.equal(wallTimeAt(route[1].at,'Europe/Paris'),'2026-12-29T02:00');
  assert.equal(wallTimeAt(route[2].at,'Asia/Kolkata'),'2026-12-29T11:45');
});
test('bounded route/duration and city validation, query encoded safely',()=>{
  assert.throws(()=>normalizeTripPlace(place('Invalid','UTC',100,20)));
  assert.throws(()=>normalizeTripPlace(place('Invalid','Foo/Bar')));
  assert.equal(normalizeSearchResults([place('A','UTC'),place('A duplicate','UTC'),place('B','Asia/Tokyo',40,10)]).length,2);
  assert.equal(legMinutes(168,0),10080);
  for(const [h,m] of [[0,0],[1,60],[-1,0],[168,1],['1e2',0],[1.5,0]])assert.throws(()=>legMinutes(h,m));
  assert.throws(()=>buildTrip(Array(6).fill({place:place('X','UTC')}),Date.now()));
  assert.throws(()=>buildTrip([{place:place('X','UTC')},{place:place('X','UTC'),minutes:10080},{place:place('X','UTC'),minutes:10080},{place:place('X','UTC'),minutes:1}],Date.now()));
  const search=new URL(geocodeUrl('Пенза & область'));
  assert.equal(search.searchParams.get('name'),'Пенза & область');assert.equal(search.searchParams.get('count'),'6');
  assert.throws(()=>geocodeUrl('X'));assert.throws(()=>geocodeUrl('x'.repeat(101)));
  const forecast=new URL(forecastUrl(place('Test','UTC')));
  assert.equal(forecast.searchParams.get('timeformat'),'unixtime');assert.equal(forecast.searchParams.get('timezone'),'auto');assert.equal(forecast.searchParams.get('forecast_days'),'14');
});
test('hourly selection uses absolute UTC epoch, not utc_offset_seconds, and missing values stay null',()=>{
  const start=Date.parse('2026-12-28T10:00Z')/1000;
  const data={timezone:'Asia/Kolkata',utc_offset_seconds:19800,hourly:{
    time:[start,start+3600,start+7200],
    temperature_2m:[10,null,12],
    precipitation_probability:[20,40,60],
    precipitation:[0,.5,1],
    wind_speed_10m:[4,8,12]
  }};
  const picked=hourlyAt(data,(start+3600+600)*1000);
  assert.equal(picked.at,(start+3600)*1000);
  assert.equal(wallTimeAt(picked.at,picked.timezone),'2026-12-28T16:30');
  assert.equal(picked.temperature,null);assert.equal(picked.gust,null);assert.equal(picked.precipitation,.5);
  assert.equal(hourlyAt(data,(start+7200+1801)*1000),null);
  assert.throws(()=>hourlyAt({...data,hourly:{time:[start,start]}},start*1000));
  assert.throws(()=>hourlyAt({...data,timezone:'Not/Real'},start*1000));
});
