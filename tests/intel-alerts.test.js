import test from 'node:test';
import assert from 'node:assert/strict';
import { ALERT_STORAGE_KEY,defaults,normalizeAlertSettings,readAlertSettings,saveAlertSettings,displayThreshold,canonicalThreshold,evaluateWeatherAlerts,forecastFreshness,mountAlerts } from '../modules/intel-alerts.js';

function forecast(start,count,timezone='UTC') {
  const base=Date.parse(start+'Z'), time=Array.from({length:count},(_,i)=>new Date(base+i*3600000).toISOString().slice(0,16));
  return {timezone,current:{time:start},hourly:{time,temperature_2m:Array(count).fill(10),precipitation_probability:Array(count).fill(20),wind_speed_10m:Array(count).fill(15),wind_gusts_10m:Array(count).fill(25)}};
}
const pick=(result,key)=>result.items.find(item=>item.key===key);

test('inclusive thresholds, city local midnight and excludes elapsed hours',()=>{
  const weather=forecast('2026-01-01T22:00',28,'Asia/Tokyo');
  // 23:30 Tokyo = 14:30 UTC, only next city dates/hours included.
  const now=Date.parse('2026-01-01T14:30:00Z');
  weather.hourly.precipitation_probability[0]=100; // old hour: excluded
  weather.hourly.precipitation_probability[2]=60;
  weather.hourly.temperature_2m[3]=0; weather.hourly.temperature_2m[4]=30;
  weather.hourly.wind_speed_10m[5]=35;weather.hourly.wind_gusts_10m[6]=50;
  const report=evaluateWeatherAlerts(weather,defaults(),{now});
  assert.equal(report.status,'ok');assert.equal(report.availableHours,24);
  assert.equal(report.firstHour,'2026-01-02T00:00');assert.equal(report.lastHour,'2026-01-02T23:00');
  for(const key of ['rain','frost','heat','wind','gust'])assert.equal(pick(report,key).count,1,key);
  assert.equal(pick(report,'rain').first,'2026-01-02T00:00');assert.equal(pick(report,'rain').peak,60);
});
test('stale forecast never replays old signal; unknown or partial values not treated as clear',()=>{
  const weather=forecast('2026-01-01T00:00',30,'UTC');
  weather.hourly.precipitation_probability.fill(null);
  weather.hourly.precipitation_probability[0]=80;
  weather.hourly.temperature_2m[25]=null;
  weather.hourly.wind_speed_10m=undefined;
  const report=evaluateWeatherAlerts(weather,defaults(),{now:Date.parse('2026-01-02T00:00:00Z')});
  assert.equal(report.availableHours,6);assert.equal(pick(report,'rain').status,'unknown');
  assert.equal(pick(report,'heat').available,5);assert.equal(pick(report,'heat').status,'clear');
  assert.equal(pick(report,'wind').status,'unknown');
  assert.equal(evaluateWeatherAlerts(weather,defaults(),{now:Date.parse('2026-01-03T00:00:00Z')}).status,'no-data');
});
test('DST gap and overlap rejected rather than invented, invalid time zone and duplicates fail closed',()=>{
  const gap=forecast('2026-03-08T00:00',30,'America/New_York');
  const spring=evaluateWeatherAlerts(gap,defaults(),{now:Date.parse('2026-03-08T05:00:00Z')});
  assert.ok(spring.skippedTimes>=1);assert.equal(spring.availableHours,24); // next real hour extends past local +24
  const fold=forecast('2026-11-01T00:00',30,'America/New_York');
  const autumn=evaluateWeatherAlerts(fold,defaults(),{now:Date.parse('2026-11-01T04:00:00Z')});
  assert.ok(autumn.skippedTimes>=1);assert.ok(autumn.availableHours<24);
  fold.timezone='Invalid/Zone';
  assert.equal(evaluateWeatherAlerts(fold,defaults(),{now:Date.parse('2026-11-01T04:00:00Z')}).status,'invalid-timezone');
  const dup=forecast('2026-01-01T00:00',26);
  dup.hourly.time[1]=dup.hourly.time[0];
  const repeated=evaluateWeatherAlerts(dup,defaults(),{now:Date.parse('2026-01-01T00:00:00Z')});
  assert.equal(repeated.availableHours,22);assert.equal(repeated.skippedTimes,1);
});
test('metric/imperial conversion preserves canonical values and validates corrupt settings',()=>{
  assert.equal(displayThreshold(0,'temperature','imperial'),32);
  assert.equal(canonicalThreshold(86,'temperature','imperial'),30);
  assert.equal(canonicalThreshold(10,'wind','imperial'),16.09344);
  assert.equal(canonicalThreshold(NaN,'rain','imperial'),null);
  const input={rain:{enabled:false,threshold:120},heat:{enabled:'yes',threshold:35},gust:{enabled:true,threshold:NaN},latitude:123};
  const clean=normalizeAlertSettings(input);
  assert.deepEqual(clean.rain,{enabled:false,threshold:60});
  assert.deepEqual(clean.heat,{enabled:true,threshold:35});
  assert.equal(clean.gust.threshold,50);assert.equal('latitude' in clean,false);
});
test('new storage key only, no coordinates; blocked storage safe',()=>{
  const data=new Map(),calls=[];
  const mem={getItem(k){calls.push(k);return data.get(k)??null;},setItem(k,v){calls.push(k);data.set(k,v);}};
  data.set('weatherPulseRecent','existing');
  assert.equal(saveAlertSettings({...defaults(),place:{name:'private',latitude:1}},mem),true);
  assert.ok(calls.every(key=>key===ALERT_STORAGE_KEY));
  assert.equal(data.get('weatherPulseRecent'),'existing');
  assert.equal(data.get(ALERT_STORAGE_KEY).includes('latitude'),false);
  assert.deepEqual(readAlertSettings(mem).settings,defaults());
  data.set(ALERT_STORAGE_KEY,'invalid');
  assert.equal(readAlertSettings(mem).invalid,true);
  const fail=()=>{throw Error('denied');};
  assert.equal(readAlertSettings({getItem:fail}).available,false);
  assert.equal(saveAlertSettings(defaults(),{setItem:fail}),false);
});
test('freshness timestamp distinguishes stale, unknown and future',()=>{
  const now=Date.parse('2026-01-01T12:00:00Z');
  assert.deepEqual(forecastFreshness(now-60000,false,now),{stale:false,savedAt:now-60000});
  assert.equal(forecastFreshness(now-16*60000,false,now).stale,true);
  assert.equal(forecastFreshness(now,true,now).stale,true);
  assert.deepEqual(forecastFreshness(now+1,false,now),{stale:true,savedAt:null});
});
test('mount updates loaded city, units and editable thresholds, missing/stale forecast safely',()=>{
  class Node {
    constructor(tag){this.tagName=tag;this.children=[];this.handlers={};this.textContent='';this.value='';this.dataset={};}
    append(...nodes){this.children.push(...nodes);}
    setAttribute(name,value){this[name]=value;}
    addEventListener(name,fn){this.handlers[name]=fn;}
  }
  const before=Object.getOwnPropertyDescriptor(globalThis,'localStorage');const mem=new Map();
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v)}});
  try {
    const root=new Node('root');root.ownerDocument={createElement:tag=>new Node(tag)};
    let place=null, weather=null, units='metric', stale=true,savedAt=null,summary;
    const mounted=mountAlerts(root,{getPlace:()=>place,getWeather:()=>weather,getUnits:()=>units,getStale:()=>stale,getSavedAt:()=>savedAt,onAlertSummary:value=>{summary=value;}});
    const flatten=node=>[node,...node.children.flatMap(flatten)];const all=()=>flatten(root);
    assert.ok(all().some(node=>node.textContent.includes('Прогноз не загружен')));
    assert.deepEqual(summary,{count:0,stale:true,available:false});
    const now=Date.now();
    const local=new Date(Math.floor(now/3600000)*3600000).toISOString().slice(0,16);
    place={name:'Fixture',latitude:1,longitude:2};weather=forecast(local,28);savedAt=now-20*60000;
    weather.hourly.temperature_2m.fill(30);
    units='imperial';mounted.update();
    assert.deepEqual(summary,{count:1,stale:true,available:true});
    assert.ok(all().some(node=>node.textContent.includes('Сохранённый прогноз может устареть')));
    const heat=all().find(node=>node['aria-label']==='Порог: Жара');
    assert.equal(heat.value,'86');
    heat.value='77';heat.handlers.change();
    assert.equal(JSON.parse(mem.get(ALERT_STORAGE_KEY)).heat.threshold,25);
    assert.ok(all().some(node=>node.textContent.includes('Порог достигнут')));
    assert.equal(mem.get(ALERT_STORAGE_KEY).includes('latitude'),false);
    const toggle=all().find(node=>node['aria-label']==='Включить: Жара');
    toggle.checked=false;toggle.handlers.change();
    assert.equal(JSON.parse(mem.get(ALERT_STORAGE_KEY)).heat.enabled,false);
    assert.equal(heat.disabled,true);
    assert.equal(summary.count,0);
  }finally{if(before)Object.defineProperty(globalThis,'localStorage',before);else delete globalThis.localStorage;}
});
