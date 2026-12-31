import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const providers = new URL('../lib/site-providers.ts',import.meta.url);
const hook = registerHooks({
  resolve(id,context,next){
    if(context.parentURL===providers.href && (id==='./hub-ledger'||id==='./seoul-lot'))
      return next(id+'.ts',context);
    return next(id,context);
  },
});
const { hubPage, hubBuildings, parseEum, lookupSite } = await import(providers.href);
hook.deregister();

// All addresses, identifiers and records in this file are synthetic.
const outside = {
  address:'가상도 가상시 예시동 17-2', pnu:'4199919999100170002',
  sigunguCd:'41999',bjdongCd:'19999',platGbCd:'0',bun:'0017',ji:'0002',
};
const seoul = {...outside,address:'서울특별시 가상구 예시동 17-2',sigunguCd:'11999',pnu:'1199919999100170002'};
const fields = {sigunguCd:41999,bjdongCd:'19999',platGbCd:0,bun:17,ji:2};
const key = 'fake%2Btoken%3D';
const title = {
  ...fields,mgmBldrgstPk:'TEST-A',bldNm:'예시',dongNm:'가동',mainPurpsCdNm:'업무시설',
  platArea:'420',archArea:'150.1',totArea:390,vlRatEstmTotArea:'310',grndFlrCnt:'3',
  ugrndFlrCnt:1,useAprDay:'20250504',indrMechUtcnt:0,oudrMechUtcnt:'0',indrAutoUtcnt:3,oudrAutoUtcnt:1,
  owner:'PRIVATE',contact:'PRIVATE',
};
const floor = {...fields,mgmBldrgstPk:'TEST-A',flrGbCdNm:'지상',flrNo:1,area:'100.2',
  mainPurpsCdNm:'업무시설',areaExctYn:'0',owner:'PRIVATE'};
const page = (item,totalCount=Array.isArray(item)?item.length:1)=>({
  response:{header:{resultCode:'00'},body:{items:{item},totalCount}},
});
const html = (lot,area='1,250.75 ㎡')=>'<input id="pnu" value="'+lot.pnu+'">'+
  '<table><tr><td><span id="present_addr">'+lot.address+'</span></td></tr></table>'+
  '<input id="present_class_val" value="대"><span id="present_area">'+area+'</span>'+
  '<div id="present_mark1"><a>도시지역</a><a>예시지역</a></div>'+
  '<div id="present_mark2"><a>예시지구</a></div><div id="present_mark3"> 추가  조건 </div>'+
  '<div id="owner">PRIVATE</div>';
// ASCII character references are also valid in the EUC-KR transport.
const eumResponse = (lot,area)=>new Response(html(lot,area)
  .replace(/[^\x00-\x7f]/gu,ch=>'&#'+ch.codePointAt(0)+';'));
function localData(){
  const ids={ADM_SECT_CD:'11999',LAND_LOC_CD:'19999',LEDG_GBN:'1',BOBN:'0017',BUBN:'0002'};
  return {
    kras000002:{...ids,JIMOK_NM:'대',PAREA:'420',OWNER_NM:'PRIVATE'},
    kras000030_uselaw:{land_use:[{USELAW_A:'예시지역'}]},
    kras000030_total:[[{...ids,BLDG_NM:'예시'},{
      land_base:[{UNQ_NO:seoul.pnu}],bldg_info:[{LAREA:'420',GAREA:'390',BAREA:'150.1'}],
      dfhs:[{DONG_FLR_HO:'1층',GAREA:'100.2'}],land_own:[{OWNER_NM:'PRIVATE'}],
    }]],
  };
}
function mockSources(t,respond){
  const requests=[];
  t.mock.method(globalThis,'fetch',async (input,options)=>{
    const url=new URL(input);
    requests.push({url,options});
    return respond(url);
  });
  return requests;
}
const lookup = (lot,serviceKey=key)=>lookupSite(lot,serviceKey,new AbortController().signal);
const noLeaks=result=>assert.doesNotMatch(JSON.stringify(result),/PRIVATE|fake%2Btoken|fake\+token|TEST-A|serviceKey|mgmBldrgstPk/i);

test('HUB normalizes numeric parcel components, handles singleton and empty result pages',()=>{
  assert.deepEqual(hubPage(page(title,'1'),outside),{items:[title],total:1});
  assert.deepEqual(hubPage({response:{header:{resultCode:0},body:{items:'',totalCount:0}}},outside),
    {items:[],total:0});
  assert.deepEqual(hubPage(page([floor],120),outside),{items:[floor],total:120});
});

test('HUB rejects a whole mixed parcel page, bad headers and inconsistent counts',()=>{
  for(const mismatch of [{sigunguCd:'41998'},{bjdongCd:'19998'},{platGbCd:'1'},{bun:18},{ji:0},{ji:null}]){
    assert.throws(()=>hubPage(page([title,{...title,...mismatch}]),outside));
  }
  for(const invalid of [null,{},page([],1),page([title],0),page([title],1.5),page(Array(101).fill(title)),
    {response:{header:{resultCode:'30'},body:{totalCount:0}}}]){
    assert.throws(()=>hubPage(invalid,outside));
  }
});

test('HUB joins floors by unique building ID only, excluding unrelated and ambiguous records',()=>{
  const notes=[];
  const duplicate={...title,mgmBldrgstPk:'TEST-B',dongNm:'나동',indrAutoUtcnt:null};
  const rows=hubBuildings([title,duplicate,duplicate],[
    {...floor,mgmBldrgstPk:'TEST-B'},floor,{...floor,flrNoNm:'옥탑',areaExctYn:'Y'},
    {...floor,mgmBldrgstPk:'UNKNOWN'},{...floor,mgmBldrgstPk:''},
  ],notes);
  assert.deepEqual(rows.map(r=>r.floors.length),[2,0,0]);
  assert.deepEqual(rows[0].floors.map(f=>[f.label,f.area,!!f.excluded]),[['지상 1층',100.2,false],['지상 옥탑',100.2,true]]);
  assert.equal(rows[0].approved,'2025.05.04');
  assert.deepEqual([rows[0].footprint,rows[0].gross,rows[0].farArea,rows[0].parking],[150.1,390,310,4]);
  assert.equal(rows[1].parking,undefined);
  assert.ok(notes.length);
  noLeaks({rows,notes});
});

test('land parser requires an exact unique PNU, matching lot label, area and category',()=>{
  const source=html(outside);
  assert.deepEqual(parseEum(source,outside),{
    area:1250.75,category:'대',zones:'도시지역, 예시지역',restrictions:'예시지구',other:'추가 조건',
  });
  for(const invalid of [source.replace(outside.pnu,seoul.pnu),source.replace('17-2','17-3'),
    source+source,source.replace('value="대"','value=""'),html(outside,'0 ㎡'),html(outside,'1,,2 ㎡'),html(outside,'200 평')]){
    assert.equal(parseEum(invalid,outside),undefined);
  }
});

test('outside Seoul, queries the land service and both HUB endpoints with parcel data only',async t=>{
  const requests=mockSources(t,url=>url.hostname==='www.eum.go.kr'?eumResponse(outside):
    Response.json(url.pathname.endsWith('/getBrTitleInfo')?page(title):page(floor,101)));
  const result=await lookup(outside);
  assert.deepEqual(result.sources,['토지이음','건축HUB']);
  assert.equal(result.ledgerAvailable,true);
  assert.equal(result.land.area,1250.75);
  assert.equal(result.buildings[0].floors[0].area,100.2);
  assert.match(result.notes.join(' '),/100/);
  assert.ok(Number.isFinite(Date.parse(result.checkedAt)));
  assert.deepEqual(requests.map(r=>r.url.pathname.split('/').at(-1)).sort(),['getBrFlrOulnInfo','getBrTitleInfo','luLandDet.jsp']);
  for(const {url,options} of requests){
    assert.equal(url.protocol,'https:');
    assert.equal(options.redirect,'error');
    assert.equal(options.cache,'no-store');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.body,undefined);
    assert.doesNotMatch(decodeURIComponent(url.href),/가상도|예시동/);
    if(url.hostname==='apis.data.go.kr'){
      assert.equal(url.searchParams.get('serviceKey'),'fake+token=');
      assert.equal(url.searchParams.get('bun'),'0017');
      assert.equal(url.searchParams.get('ji'),'0002');
    }else{
      assert.equal(url.searchParams.get('pnu'),outside.pnu);
      assert.equal(url.searchParams.has('serviceKey'),false);
    }
  }
  noLeaks(result);
});

test('no key still returns land and explains the missing ledger without trying HUB',async t=>{
  const requests=mockSources(t,()=>eumResponse(outside));
  const result=await lookup(outside,'');
  assert.deepEqual(requests.map(r=>r.url.hostname),['www.eum.go.kr']);
  assert.equal(result.ledgerAvailable,false);
  assert.deepEqual(result.sources,['토지이음']);
  assert.deepEqual(result.buildings,[]);
  assert.match(result.notes.join(' '),/키/);
  noLeaks(result);
});

test('complete S-Map parcel avoids both fallback calls, even when a HUB key exists',async t=>{
  const requests=mockSources(t,()=>Response.json(localData()));
  const result=await lookup(seoul);
  assert.deepEqual(requests.map(r=>r.url.hostname),['virtual.seoul.go.kr']);
  assert.deepEqual([...requests[0].url.searchParams],[['pnu',seoul.pnu]]);
  assert.deepEqual(result.sources,['서울시 S-Map']);
  assert.equal(result.land.area,420);
  assert.equal(result.buildings[0].gross,390);
  noLeaks(result);
});

test('rejects conflicting land fallback without importing zoning from the other area',async t=>{
  const partial=localData();
  delete partial.kras000030_uselaw;
  mockSources(t,url=>url.hostname==='virtual.seoul.go.kr'?Response.json(partial):eumResponse(seoul,'999 ㎡'));
  const result=await lookup(seoul,'');
  assert.equal(result.land.area,420);
  assert.equal(result.land.zones,undefined);
  assert.ok(result.notes.some(s=>s.includes('면적')));
  noLeaks(result);
});

test('a mismatching S-Map record falls back to verified land and title; wrong floor lot is withheld',async t=>{
  const wrong=localData();
  wrong.kras000002.BUBN='0020';
  wrong.kras000030_total[0][1].land_base[0].UNQ_NO=outside.pnu;
  mockSources(t,url=>{
    if(url.hostname==='virtual.seoul.go.kr')return Response.json(wrong);
    if(url.hostname==='www.eum.go.kr')return eumResponse(seoul);
    return Response.json(url.pathname.endsWith('/getBrTitleInfo')?page({...title,sigunguCd:seoul.sigunguCd}):page(floor));
  });
  const result=await lookup(seoul);
  assert.deepEqual(result.sources,['토지이음','건축HUB']);
  assert.equal(result.buildings[0].name,'예시 가동');
  assert.deepEqual(result.buildings[0].floors,[]);
  assert.match(result.notes.join(' '),/층별/);
  noLeaks(result);
});

test('empty title is distinguishable from provider failure and skips floor requests',async t=>{
  const requests=mockSources(t,url=>url.hostname==='www.eum.go.kr'?eumResponse(outside):Response.json(page([])));
  const result=await lookup(outside);
  assert.equal(requests.length,2);
  assert.deepEqual(result.buildings,[]);
  assert.match(result.notes.join(' '),/결과가 없/);
  noLeaks(result);
});

test('oversize or failed responses do not disclose raw bodies, request URLs or credentials',async t=>{
  mockSources(t,url=>{
    if(url.hostname==='www.eum.go.kr'){
      const response=eumResponse(outside);
      response.headers.set('content-length','4000000');
      return response;
    }
    throw new Error('PRIVATE '+url.href);
  });
  const result=await lookup(outside);
  assert.deepEqual(result.sources,[]);
  assert.deepEqual(result.buildings,[]);
  assert.equal(result.land,undefined);
  assert.match(result.notes.join(' '),/건축HUB/);
  noLeaks(result);
});
