import assert from 'node:assert/strict';
import test from 'node:test';
import { readCadastralMap } from '../lib/overlay-provider.ts';

// Fictional lots and invented layer numbers. No live map requests in tests.
const pnu='1199919999100170002';
const pnuRoad='1199919999100180001';
const polygon='esriGeometryPolygon',line='esriGeometryPolyline';
const rectangle=(x,y,w=10,h=20)=>[[x,y],[x,y+h],[x+w,y+h],[x+w,y],[x,y]];
const subject=rectangle(200000,550000);
const road=rectangle(200010,550000);
const lot=(PNU,JIBUN,...rings)=>({geometry:{rings},attributes:{PNU,JIBUN}});
const response=(geometryType,...features)=>({
  geometryType,spatialReference:{wkid:102082,latestWkid:5186},features,
});
const fixture=()=>({
  catalog:{layers:[
    {id:16,name:'LP_PA_CBND',type:'Feature Layer',geometryType:polygon},
    {id:31,name:'UPIS_C_UQ166_LM',type:'Feature Layer',geometryType:line},
    {id:48,name:'UPIS_C_UQ163_LM',type:'Feature Layer',geometryType:line},
  ]},
  parcel:response(polygon,lot(pnu,'17-2대',subject)),
  near:response(polygon,lot(pnu,'17-2대',subject),lot(pnuRoad,'18-1도',rectangle(199000,549000),road)),
  lines:response(line,{attributes:{OBJECTID:23,DGM_LT:999},geometry:{paths:[[[200009,550000],[200009,550020]]]}}),
});
const read=(signal=new AbortController().signal)=>readCadastralMap(pnu,signal);
function setup(t,rows){
  const calls=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls.push({url,options});
    const key=url.includes('/MapServer?')?'catalog':url.includes('where=')?'parcel':
      url.includes('outFields=OBJECTID')?'lines':'near';
    if(rows[key] instanceof Response)return rows[key];
    if(rows[key] instanceof Error)throw rows[key];
    return new Response(JSON.stringify(rows[key]));
  });
  return calls;
}

test('resolves official layers by name and keeps map data minimal, projected and bounded',async t=>{
  const rows=fixture();
  rows.parcel.features[0].attributes.extra='UNEXPECTED';
  const calls=setup(t,rows);
  const result=await read();
  assert.deepEqual(result.ring,subject.slice(0,-1));
  assert.deepEqual(result.near,[{pnu:pnuRoad,label:'18-1도',ring:road.slice(0,-1)}]);
  assert.deepEqual(result.limits,[{id:'23',points:rows.lines.features[0].geometry.paths[0]}]);
  assert.ok(Number.isFinite(Date.parse(result.checkedAt)));
  assert.deepEqual(result.warnings,[]);
  assert.doesNotMatch(JSON.stringify(result),/UNEXPECTED|DGM_LT/);
  assert.equal(calls.length,4);
  for(const {url,options} of calls){
    assert.equal(new URL(url).origin,'https://urban.seoul.go.kr');
    assert.equal(options.method,'POST');
    assert.equal(options.cache,'no-store');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
  }
  assert.match(calls[1].url,/\/16\/query\?where=PNU%3D%27\d{19}%27&outFields=PNU&returnGeometry=true&outSR=5186&f=json$/);
  assert.ok(calls.some(c=>c.url.includes('/48/query?outFields=OBJECTID&geometry=199997,549997,200013,550023')));
  assert.ok(calls.every(c=>!c.url.includes('/31/query')));
});

test('rejects non-Seoul, invalid PNU and aborted work before network access',async t=>{
  const calls=setup(t,fixture());
  for(const input of ['41'+pnu.slice(2),pnu+' ',pnu+'%27',pnu.slice(0,10)+'000010000',
    pnu.slice(0,11)+'00000000',null,{pnu}])
    await assert.rejects(readCadastralMap(input,new AbortController().signal));
  await assert.rejects(read(AbortSignal.abort()),{name:'AbortError'});
  assert.equal(calls.length,0);
});

test('rejects impossible, ambiguous or unbounded target rings before requesting surroundings',async t=>{
  const rows=fixture();
  const calls=setup(t,rows);
  for(const rings of [
    [subject,road],[subject.slice(0,-1)],[[...subject.slice(0,2),subject[3],subject[2],subject[0]]],
    [rectangle(200000,550000,241)],[rectangle(200000,550000,0)],[rectangle(127,37)],
    [[...subject.slice(0,-1),[0,0]]],[Array(300).fill(subject[0])],
  ]){
    rows.parcel=response(polygon,lot(pnu,'17-2대',...rings));
    await assert.rejects(read(),/필지/);
  }
  assert.ok(calls.every(c=>!c.url.includes('geometry=')));
});

test('rejects unmatched PNU, wrong CRS, truncated results, oversize bodies and mismatched service type',async t=>{
  const rows=fixture();
  const calls=setup(t,rows);
  for(const data of [
    response(polygon),response(polygon,lot(pnuRoad,'18-1도',road)),
    response(polygon,lot(pnu,'17-2대',subject),lot(pnu,'17-2대',road)),
    {...rows.parcel,spatialReference:{wkid:5186,latestWkid:5174}},
    {...rows.parcel,spatialReference:{wkid:4326}},
    {...rows.parcel,exceededTransferLimit:true},
    new Response('X'.repeat(140000)),new Response('data',{headers:{'Content-Length':'500000'}}),
    new Error('PRIVATE_PROVIDER_DETAILS'),
  ]){
    rows.parcel=data;
    await assert.rejects(read(),e=>/필지/.test(e.message)&&!e.message.includes('PRIVATE'));
  }
  rows.catalog.layers[0].geometryType=line;
  await assert.rejects(read(),/필지/);
  assert.ok(calls.every(c=>!c.url.includes('geometry=')));
});

test('preserves usable data and reports unavailable, empty or malformed overlays',async t=>{
  const rows=fixture();
  setup(t,rows);
  rows.near.features.push(lot(pnuRoad,'<invalid>',road));
  rows.lines.features.push({attributes:{OBJECTID:'bad'},geometry:{paths:[road]}});
  const first=await read();
  assert.equal(first.limits.length,1);
  assert.equal(first.near.length,1);
  assert.equal(first.warnings.length,2);
  assert.match(first.warnings.join(' '),/일부/);
  rows.near=response(polygon);
  rows.lines=new Error('PRIVATE');
  const next=await read();
  assert.deepEqual(next.ring,subject.slice(0,-1));
  assert.deepEqual(next.near,[]);
  assert.deepEqual(next.limits,[]);
  assert.match(next.warnings.join(' '),/건축한계선/);
  assert.match(next.warnings.join(' '),/주변 필지/);
  assert.doesNotMatch(next.warnings.join(' '),/PRIVATE/);
});

test('never substitutes a vehicle restriction for a missing building limit line',async t=>{
  const rows=fixture();
  rows.catalog.layers.pop();
  const calls=setup(t,rows);
  const x=await read();
  assert.equal(x.near.length,1);
  assert.deepEqual(x.limits,[]);
  assert.match(x.warnings.join(' '),/건축한계선/);
  assert.equal(calls.length,3);
});
