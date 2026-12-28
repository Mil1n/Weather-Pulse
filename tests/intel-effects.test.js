import test from 'node:test';
import assert from 'node:assert/strict';
import { effectForWeather, motionFor, particlePlan, normalizeEffects, readEffects, writeEffects, EFFECTS_KEY } from '../modules/intel-effects.js';

const weather=(weather_code,is_day=1)=>({current:{weather_code,is_day}});
test('weather code selects actual clear day/night, cloud, mist, rain, snow, thunderstorm, or unknown',()=>{
  assert.equal(effectForWeather(weather(0,1)).kind,'sun');
  assert.equal(effectForWeather(weather(1,0)).kind,'moon');
  assert.equal(effectForWeather({current:{weather_code:0}}).kind,'clear');
  assert.equal(effectForWeather(weather(2)).kind,'clouds');
  assert.equal(effectForWeather(weather(45)).kind,'mist');
  assert.equal(effectForWeather(weather(61)).kind,'rain');
  assert.equal(effectForWeather(weather(66)).kind,'rain');
  assert.equal(effectForWeather(weather(71)).kind,'snow');
  assert.equal(effectForWeather(weather(86)).intensity,'heavy');
  assert.equal(effectForWeather(weather(95)).kind,'storm');
  assert.equal(effectForWeather(weather(99)).kind,'storm');
  assert.equal(effectForWeather(weather(999)).kind,'none');
  assert.equal(effectForWeather(null).kind,'none');
  assert.equal(effectForWeather(weather('0')).kind,'none');
});
test('reduced motion and stale data force static rendering; manual and hidden-tab pause are honored',()=>{
  const on={enabled:true,paused:false};
  assert.equal(motionFor(on),'running');
  assert.equal(motionFor({...on,paused:true}),'paused');
  assert.equal(motionFor(on,{hidden:true}),'paused');
  assert.equal(motionFor(on,{reduced:true}),'static');
  assert.equal(motionFor(on,{stale:true}),'static');
  assert.equal(motionFor({...on,paused:true},{stale:true,hidden:true}),'static');
  assert.equal(motionFor({enabled:false,paused:true},{reduced:true}),'off');
});
test('particle count is bounded and deterministic; storm contains no flash or lightning particle',()=>{
  const rain=particlePlan(effectForWeather(weather(65)));
  assert.equal(rain.length,24);
  assert.deepEqual(rain,particlePlan(effectForWeather(weather(65))));
  assert.ok(particlePlan(effectForWeather(weather(51))).length<rain.length);
  assert.ok(particlePlan(effectForWeather(weather(75))).length<=24);
  const storm=particlePlan(effectForWeather(weather(99)));
  assert.equal(storm.length,26);
  assert.ok(storm.every(p=>['rain','cloud'].includes(p.type)));
  assert.deepEqual(particlePlan(effectForWeather(null)),[]);
  assert.equal(particlePlan(effectForWeather(weather(0,0))).filter(p=>p.type==='moon').length,1);
});
test('only independent boolean preferences persist; malformed and blocked storage recover safely',()=>{
  assert.deepEqual(normalizeEffects({enabled:'no',paused:1}),{enabled:true,paused:false});
  assert.deepEqual(readEffects({getItem:()=>'{broken'}),{enabled:true,paused:false});
  const data=new Map([['other','untouched']]);
  const storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
  assert.equal(writeEffects(storage,{enabled:false,paused:true,lat:53,lon:44,city:'example'}),true);
  assert.deepEqual(JSON.parse(data.get(EFFECTS_KEY)),{enabled:false,paused:true});
  assert.equal(data.size,2);assert.equal(data.get('other'),'untouched');
  assert.deepEqual(readEffects(storage),{enabled:false,paused:true});
  const blocked={getItem(){throw Error('blocked')},setItem(){throw Error('blocked')}};
  assert.equal(writeEffects(blocked,{enabled:true,paused:false}),false);
  assert.deepEqual(readEffects(blocked),{enabled:true,paused:false});
});
