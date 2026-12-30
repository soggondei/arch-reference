import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
registerHooks({resolve(specifier, context, next){
  if(specifier==='./cad-union')return next('./cad-union.ts',context);
  return next(specifier,context);
}});
const {classify,geometrySchedule}=await import('../lib/cad-metrics.ts');
const rectangle=(layer,x=0,w=10,h=10)=>({
  layer,type:'polyline',area:w*h,ring:[[x,0],[x+w,0],[x+w,h],[x,h]],bounds:[x,0,x+w,h],
});
function inspect(shapes,texts=[],factor=1) {
  const rows=classify({texts},shapes.map((s,i)=>({...s,handle:String(i+1)})));
  const result=geometrySchedule(rows,factor);
  return {rows,result,values:[result.footprint,result.gross,result.far]};
}

test('one projection, repeated but different floors, partial basement and accessory garage',()=>{
  const {values}=inspect([
    rectangle('A-건축면적'),rectangle('A-건축면적',5),rectangle('A-바닥면적-지상1층'),
    rectangle('2F-GFA'),rectangle('바닥면적-2F-부속주차',0,3),
    rectangle('지하1층-바닥면적',0,5),rectangle('A-기둥'),rectangle('조경면적'),rectangle('표제'),
  ]);
  assert.deepEqual(values,[150,250,170]);
});

test('same floor union removes intersections, copies and vertex direction do not affect output',()=>{
  const {values}=inspect([rectangle('AREA-1F'),rectangle('바닥면적-1층',5),rectangle('1F-GFA'),
    rectangle('바닥면적-1층-용적률제외',0,3),rectangle('바닥면적-1층-부속주차',2,2)]);
  assert.deepEqual(values,[undefined,150,110]);
});

test('single below-ground floor is a real zero for FAR, not missing data',()=>{
  const {values}=inspect([rectangle('B1F-GFA',0,10000,8000)],[],1e-6);
  assert.deepEqual(values,[undefined,80,0]);
});

test('unknown parking use, conflicting floor titles, amendments and non-area objects are not included',()=>{
  const {values,rows}=inspect([rectangle('1F-바닥면적-주차장'),rectangle('면적표'),rectangle('A-AREA-1F-2F'),
    rectangle('건축면적-변경전'),rectangle('발코니-1F-바닥면적'),rectangle('구적'),rectangle('2F-피난안전구역-바닥면적')]);
  assert.deepEqual(values,[undefined,undefined,undefined]);
  assert.equal(rows.filter(r=>r.role==='review').length,6);
});

test('read on-plan floor tag only within the closed boundary',()=>{
  const {values}=inspect([rectangle('구적')],[{position:[2,2],text:'지상 1층 바닥면적',handle:'A'},{position:[12,3],text:'지하1층',handle:'B'}]);
  assert.deepEqual(values,[undefined,100,100]);
});

test('a separate FAR layer is never added to the floor sum; conflicting results are held',()=>{
  assert.deepEqual(inspect([rectangle('바닥면적-1층'),rectangle('용적률산정용면적')]).values,[undefined,100,100]);
  assert.deepEqual(inspect([rectangle('바닥면적-1층'),rectangle('용적률산정용면적',0,3)]).values,[undefined,100,undefined]);
});

test('unresolved hatches and missing scale cannot silently double count',()=>{
  const hatch={...rectangle('건축면적'),type:'hatch',ring:undefined};
  assert.equal(inspect([hatch,rectangle('건축면적')]).result.footprint,undefined);
  assert.equal(inspect([hatch],[],0).result.footprint,undefined);
});
