import test from 'node:test';
import assert from 'node:assert/strict';
import {archiveCutoff,dateMs,makeHistoryPlan,archiveUrl,parseArchive,archiveExtrema,loadArchive} from '../modules/intel-history.js';
const now=new Date('2026-03-10T12:00:00Z');
const place={name:'Fixture',latitude:50,longitude:10};
function dataset(dates,values={}){
 return {daily:{time:dates,temperature_2m_min:values.min??dates.map(()=>-2),temperature_2m_max:values.max??dates.map(()=>5),
   precipitation_sum:values.precipitation??dates.map(()=>0),wind_speed_10m_max:values.wind??dates.map(()=>12),wind_gusts_10m_max:values.gusts??dates.map(()=>20)}};
}
test('UTC calendar dates, cutoff and leap-year comparisons skip missing calendar days and pre-1940',()=>{
 assert.equal(archiveCutoff(now),'2026-03-04');
 assert.equal(dateMs('2025-02-29'),null);assert.equal(dateMs('2024-02-29'),Date.UTC(2024,1,29));
 const p=makeHistoryPlan('2024-02-29',30,5,now);
 assert.equal(p.start,'2024-01-31');assert.equal(p.days,30);
 assert.deepEqual(p.comparables.map(r=>[r.year,r.date,r.unavailable]),[[2023,null,'leap'],[2022,null,'leap'],[2021,null,'leap'],[2020,'2020-02-29',null],[2019,null,'leap']]);
 const old=makeHistoryPlan('1940-01-02',365,3,now);assert.equal(old.start,'1940-01-01');assert.equal(old.days,2);assert.ok(old.comparables.every(r=>r.unavailable==='outside'));
 for(const date of ['1939-12-31','2026-03-05','2024-02-30','bad'])assert.throws(()=>makeHistoryPlan(date,30,3,now));
 assert.throws(()=>makeHistoryPlan('2024-01-01',367,3,now));assert.throws(()=>makeHistoryPlan('2024-01-01',30,6,now));
});
test('archive request uses exact ERA5 daily variables, explicit units and timezone; scope bounded',()=>{
 const url=new URL(archiveUrl(place,'2024-01-01','2024-02-01'));
 assert.equal(url.origin,'https://archive-api.open-meteo.com');
 assert.equal(url.searchParams.get('models'),'era5');assert.equal(url.searchParams.get('timezone'),'auto');
 assert.equal(url.searchParams.get('temperature_unit'),'celsius');assert.equal(url.searchParams.get('wind_speed_unit'),'kmh');
 assert.match(url.searchParams.get('daily'),/precipitation_sum/);
 assert.throws(()=>archiveUrl({...place,latitude:NaN},'2024-01-01','2024-01-02'));
 assert.throws(()=>archiveUrl(place,'2024-01-01','2026-01-01'));
});
test('missing dates and null values remain absent; zero is meaningful; invalid negatives filtered',()=>{
 const rows=parseArchive(dataset(['2024-01-01','2024-01-03'],{min:[null,-8],max:[5,-2],precipitation:[0,-1],wind:[null,8],gusts:[15,30]}),'2024-01-01','2024-01-03');
 assert.deepEqual(rows[1],{date:'2024-01-02',min:null,max:null,precipitation:null,wind:null,gusts:null});
 assert.equal(rows[0].precipitation,0);assert.equal(rows[2].precipitation,null);assert.equal(rows[0].min,null);
 const extrema=archiveExtrema(rows);
 assert.equal(extrema.availableDays,2);assert.equal(extrema.days,3);
 assert.deepEqual(extrema.metrics.min,{date:'2024-01-03',value:-8,count:1});
 assert.deepEqual(extrema.metrics.precipitation,{date:'2024-01-01',value:0,count:1});
 assert.deepEqual(extrema.metrics.gusts,{date:'2024-01-03',value:30,count:2});
});
test('malformed dates, duplicates, array lengths and units fail instead of inventing records',()=>{
 const d=dataset(['2024-01-01','2024-01-01']);assert.throws(()=>parseArchive(d,'2024-01-01','2024-01-02'));
 assert.throws(()=>parseArchive(dataset(['2024-02-01']),'2024-01-01','2024-01-02'));
 assert.throws(()=>parseArchive({...dataset(['2024-01-01']),daily_units:{temperature_2m_max:'°F'}},'2024-01-01','2024-01-02'));
 const invalid=dataset(['2024-01-01']);invalid.daily.temperature_2m_min=[];assert.throws(()=>parseArchive(invalid,'2024-01-01','2024-01-02'));
 assert.deepEqual(archiveExtrema(parseArchive(dataset([]),'2024-01-01','2024-01-03')).metrics.min,{count:0});
});
test('bounded sequential range + comparison requests; failed years explicit and no fetch for impossible dates',async()=>{
 const plan=makeHistoryPlan('2024-02-29',1,5,now),calls=[];
 const result=await loadArchive(place,plan,undefined,{fetcher:async url=>{
   const start=new URL(url).searchParams.get('start_date');calls.push(start);
   if(start==='2020-02-29')throw new Error('offline');
   return dataset([start]);
 }});
 assert.deepEqual(calls,['2024-02-29','2020-02-29']);
 assert.equal(result.comparison[0].row.max,5);
 assert.equal(result.comparison.find(r=>r.year===2020).unavailable,'request');
 assert.equal(result.comparison.find(r=>r.year===2023).unavailable,'leap');
});
test('abort stops archive comparison requests; progress counts actual requests only',async()=>{
 const controller=new AbortController(),calls=[],progress=[];
 const plan=makeHistoryPlan('2024-01-01',1,5,now);
 await assert.rejects(loadArchive(place,plan,controller.signal,{fetcher:async url=>{
   calls.push(url);return dataset(['2024-01-01']);
 },onProgress:(done,total)=>{progress.push([done,total]);controller.abort();}}),{name:'AbortError'});
 assert.equal(calls.length,1);assert.deepEqual(progress,[[1,6]]);
});
