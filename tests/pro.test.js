import test from 'node:test';
import assert from 'node:assert/strict';
import { makeChart, precipitationTimeline, planWindows, cityTimeToUtc, calendarEvent } from '../modules/pro.js';
import { getForecastCache, setForecastCache, MAX_STALE_MS } from '../modules/storage.js';

function fixture(){
 const time=Array.from({length:336},(_,i)=>new Date(Date.UTC(2026,11,28,i)).toISOString().slice(0,16));
 const daily=Array.from({length:14},(_,i)=>time[i*24].slice(0,10));
 return {timezone:'Europe/Moscow',current:{time:'2026-12-28T07:30'},hourly:{
  time,temperature_2m:time.map(()=>18),apparent_temperature:time.map(()=>17),wind_speed_10m:time.map(()=>8),wind_gusts_10m:time.map(()=>14),surface_pressure:time.map(()=>1012),
  precipitation_probability:time.map(()=>5),weather_code:time.map(()=>1),uv_index:time.map(()=>1),is_day:time.map(t=>Number(t.slice(11,13))>=8&&Number(t.slice(11,13))<=17?1:0),
  precipitation:time.map(()=>.2),rain:time.map(()=>.2),snowfall:time.map(()=>0)},daily:{
   time:daily,temperature_2m_max:daily.map(()=>20),temperature_2m_min:daily.map(()=>12),wind_gusts_10m_max:daily.map(()=>20),wind_speed_10m_max:daily.map(()=>10),precipitation_probability_max:daily.map(()=>15),uv_index_max:daily.map(()=>3)
 }};
}
test('forecast charts handle 14 days, 48 hours, actual units and missing values',()=>{
 const w=fixture();assert.equal(makeChart(w,'14d','temperature').times.length,14);
 assert.equal(makeChart(w,'48h','temperature').times.length,48);
 assert.equal(makeChart(w,'14d','pressure').series[0].values[0],1012);
 assert.equal(makeChart(w,'14d','temperature','imperial').series[0].values[0],68);
 w.hourly.surface_pressure.fill(null);assert.equal(makeChart(w,'14d','pressure').series[0].values[0],null);
 assert.equal(makeChart(w,'14d','wind').series[0].label,'Порывы');
});
test('precipitation uses model 15-minute data only when available and falls back to hours',()=>{
 const w=fixture();assert.equal(precipitationTimeline(w).step,60);assert.equal(precipitationTimeline(w).rows.length,6);
 w.minutely_15={time:['2026-12-28T07:15','2026-12-28T07:45','2026-12-28T08:00'],precipitation:[0,.3,.2],rain:[0,.2,0],showers:[0,.1,0],snowfall:[0,0,.4]};
 const p=precipitationTimeline(w);assert.equal(p.step,15);assert.equal(p.rows.length,2);assert.equal(p.rows[1].snow,.4);assert.ok(Math.abs(p.rows[0].rain-.3)<.001);
 w.minutely_15.precipitation.fill(null);w.minutely_15.rain.fill(null);w.minutely_15.snowfall.fill(null);
 assert.equal(precipitationTimeline(w).step,60);
});
test('planner chooses complete non-overlapping future periods and treats storms as unfavorable',()=>{
 const w=fixture();w.hourly.weather_code[8]=95;
 const windows=planWindows(w,'2026-12-28','walk',2);
 const restricted=planWindows(w,'2026-12-28','walk',1,{from:'09:00',to:'12:00',maxRain:100,daylightOnly:true});
 assert.ok(restricted.every(x=>x.start.slice(11,16)>='09:00'&&x.end.slice(11,16)<='12:00'&&x.daylight));
 assert.deepEqual(planWindows(w,'2026-12-28','walk',1,{from:'12:00',to:'09:00'}),[]);
 assert.equal(windows.length,3);assert.ok(windows.every(x=>x.start>='2026-12-28T08:00'&&!x.storm&&x.daylight));
 assert.ok(windows.every((x,i)=>windows.every((y,j)=>i===j||x.end<=y.start||x.start>=y.end)));
 w.hourly.precipitation_probability.fill(null);assert.deepEqual(planWindows(w,'2026-12-28','walk',1),[]);
 assert.deepEqual(planWindows(w,'2026-12-28','walk',7),[]);
});
test('calendar uses city timezone and rejects DST ambiguity/nonexistence, escapes text',()=>{
 assert.equal(cityTimeToUtc('2026-12-28T09:00','Europe/Moscow').toISOString(),'2026-12-28T06:00:00.000Z');
 assert.throws(()=>cityTimeToUtc('2026-03-29T02:30','Europe/Berlin'));
 assert.throws(()=>cityTimeToUtc('2026-10-25T02:30','Europe/Berlin'));
 const w={start:'2026-12-28T09:00',end:'2026-12-28T10:00',rain:5,wind:8};
 const result=calendarEvent({place:'Berlin, X\nAnother',timezone:'Europe/Berlin',activity:'walk',window:w});
 assert.match(result,/DTSTART:20261228T080000Z/);assert.match(result,/DTEND:20261228T090000Z/);
 assert.match(result,/LOCATION:Berlin\\, X\\nAnother/);
});
test('cached forecasts remain available up to 72 hours with explicit stale state',()=>{
 const data=new Map();
 global.localStorage={get length(){return data.size},key(i){return [...data.keys()][i]},getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
 const city={name:'Berlin',latitude:52.52,longitude:13.41};const saved=setForecastCache(city,fixture(),null);
 assert.equal(getForecastCache(city,{now:saved+1000}).stale,false);
 assert.equal(getForecastCache(city,{now:saved+3600000}),null);
 assert.equal(getForecastCache(city,{allowStale:true,now:saved+3600000}).stale,true);
 assert.equal(getForecastCache(city,{allowStale:true,now:saved+MAX_STALE_MS+1}),null);
 delete global.localStorage;
});
