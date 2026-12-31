import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSeoulLot } from '../lib/seoul-lot.ts';

const pnu='1199900012100150000';
const identifier={ADM_SECT_CD:11999,LAND_LOC_CD:'00012',LEDG_GBN:1,BOBN:15,BUBN:'0000'};
function example(){
  return {
    kras000002:{...identifier,JIMOK_NM:'대',PAREA:'1,200.50',PANN_JIGA:101000,JIGA_BASE_MON:'2025-01',
      OWNER_NM:'PRIVATE',OWNER_ADDR:'PRIVATE',DREGNO:'PRIVATE'},
    kras000030_uselaw:{land_use:[{
      USELAW_A:'도시지역, 준주거지역(별도 협의)',USELAW_B:'예시구역<예시법>',
      USELAW_C:'[해당없음]',USELAW_D:'예시 규제(조건 확인)',unknown:'PRIVATE',
    }]},
    kras000030_total:[[
      {...identifier,BLDG_NM:'가상 건축물',BLDG_GBN_NO:'PRIVATE'},
      { land_base:[{UNQ_NO:'1199900012-1-0015-0000',DONG_NM:'A동',unknown:'PRIVATE'}],
        bldg_info:[{LAREA:1100,BAREA:72.5,GAREA:'202.4',FSI_CALC_GAREA:180.3,BLR:7,FSI:'16.39',
          MAIN_USE_NM:'주택',FLR:'3/0',HGT:11.2,TOT_PARK_CNT:0,USE_APRV_YMD:'2020.05.02',unknown:'PRIVATE'}],
        dfhs:[
          {DONG_FLR_HO:'지하1층',GAREA:'22.1',MAIN_USE_NM:'창고',unknown:'PRIVATE'},
          {DONG_FLR_HO:'옥탑층',GAREA:6,MAIN_USE_NM:'설비실'},
          {DONG_FLR_HO:'옥탑층',GAREA:4,MAIN_USE_NM:'계단실 (연면적 제외)'},
          {DONG_FLR_HO:'1층',GAREA:5,MAIN_USE_NM:'주차장(용적률산정용연면적제외)'},
        ]},
    ]],
  };
}

test('explicit allowlist, parcel and building areas stay separate, real zero survives',()=>{
  const site=parseSeoulLot(example(),pnu);
  assert.doesNotMatch(JSON.stringify(site),/PRIVATE|OWNER|DREGNO|BLDG_GBN_NO/);
  assert.deepEqual(site.land,{category:'대',area:1200.5,zones:'도시지역, 준주거지역(별도 협의)',
    restrictions:'예시구역<예시법>',other:'예시 규제(조건 확인)',unitPrice:101000,priceDate:'2025-01'});
  const [b]=site.buildings;
  assert.equal(b.name,'가상 건축물 A동');
  assert.deepEqual([b.lotArea,b.footprint,b.gross,b.farArea,b.coverage,b.far],[1100,72.5,202.4,180.3,7,16.39]);
  assert.deepEqual([b.above,b.below,b.height,b.parking,b.approved],[3,0,11.2,0,'2020.05.02']);
  assert.deepEqual(b.floors.map(f=>f.excluded),[undefined,undefined,true,undefined]);
  assert.deepEqual(site.notes,[]);
});

test('all five PNU components are checked on each side, including zero lot suffix',()=>{
  for(const [key,value] of Object.entries({ADM_SECT_CD:11888,LAND_LOC_CD:11,LEDG_GBN:2,BOBN:17,BUBN:1})){
    const raw=example();
    raw.kras000002[key]=value;
    const partial=parseSeoulLot(raw,pnu);
    assert.equal(partial.land,undefined);
    assert.equal(partial.buildings.length,1);
    assert.ok(partial.notes.length);
    raw.kras000030_total[0][0][key]=value;
    assert.equal(parseSeoulLot(raw,pnu),undefined);
  }
  const raw=example();
  delete raw.kras000030_total[0][0].BUBN;
  assert.deepEqual(parseSeoulLot(raw,pnu).buildings,[]);
});

test('building header, building PNU and selected plot must all agree',()=>{
  const raw=example();
  raw.kras000030_total[0][1].land_base[0].UNQ_NO='1199900012-1-0015-0001';
  const result=parseSeoulLot(raw,pnu);
  assert.equal(result.land.area,1200.5);
  assert.deepEqual(result.buildings,[]);
  assert.ok(result.notes.length);
  const sibling=example().kras000030_total[0];
  sibling[1].land_base[0].UNQ_NO=pnu;
  sibling[1].land_base[0].DONG_NM='B동';
  raw.kras000030_total.push(sibling);
  assert.deepEqual(parseSeoulLot(raw,pnu).buildings.map(b=>b.name),['가상 건축물 B동']);
});

test('missing values, malformed numbers and provider failures are not converted to zero',()=>{
  const raw=example();
  Object.assign(raw.kras000030_total[0][1].bldg_info[0],{GAREA:' ',FLR:'A/B',TOT_PARK_CNT:null,FSI:-1,LAREA:'2,2',HGT:'1e8'});
  const b=parseSeoulLot(raw,pnu).buildings[0];
  for(const key of ['gross','above','below','parking','far','lotArea','height'])assert.equal(b[key],undefined);
  for(const value of [undefined,null,{},[],{kras000002:{CODE:'ERROR'}}])
    assert.equal(parseSeoulLot(value,pnu),undefined);
  for(const invalid of [pnu+'0',pnu.replace('-','')+' ',pnu.replace('11','28'),pnu.replace('0015','0000')])
    assert.equal(parseSeoulLot(raw,invalid),undefined);
});

test('lot-only response with a mountain designation and a separately dated price',()=>{
  const source={kras000002:{...identifier,LEDG_GBN:'2',JIMOK_NM:'임야',PAREA:80},
    koreps00011:[{BASE_YEAR:2024,BASE_MON:7,PANN_JIGA:8200}]};
  const result=parseSeoulLot(source,'1199900012200150000');
  assert.equal(result.land.priceDate,'2024-07');
  assert.equal(result.land.unitPrice,8200);
  assert.equal(result.land.category,'임야');
  assert.deepEqual(result.buildings,[]);
  assert.ok(result.notes.length);
});
