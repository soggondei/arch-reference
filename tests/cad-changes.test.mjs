import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const hook=registerHooks({resolve:(s,c,n)=>n(s.startsWith('./')&&!s.endsWith('.ts')&&c.parentURL?.includes('/lib/')?s+'.ts':s,c)});
const {compareChange,windowChanges,changeReport,readChanges}=await import('../lib/cad-changes.ts');
hook.deregister();

const frame=(x,width=1)=>({x0:x,x1:x+width,y0:0,y1:.2});
const list=(...windows)=>({windows,windowHandles:windows.map((_,i)=>'H'+i)});
const initial={...list(),usable:[[0,0],[10,0],[10,6],[4,6],[4,4],[0,4]],stair:{x0:-.1,y0:4.2,x1:3.8,y1:6.1},
  door:{x:8.5,width:.9},entry:{x:1,width:.9},room:{x0:8,y0:0,x1:10,y1:2},
  storageArea:47,roomArea:4,wallArea:.82,thresholdArea:.18,usableArea:52,handles:['1D']};
const revised={...initial,plan:'A',floor:3,stage:'06-8',inner:[[0,.5],[9,.5],[9,6],[0,6]],
  ...list(frame(4)),storageArea:38,usableArea:46,roomArea:7,
  room:{x0:7.5,y0:.5,x1:10,y1:3.3},door:{x:8.25,width:.9},duplicates:0};

test('compares the same stair RC boundary, retains finish values and distinguishes missing windows in CSV',()=>{
  const diff=compareChange(initial,revised);
  assert.deepEqual(diff.areas[0],{name:'창고',before:48.16,after:38,delta:-10.16});
  assert.equal(diff.areas.at(-1).before,53.16);
  assert.equal(diff.features[1].delta,0);
  assert.deepEqual(diff.moves.slice(0,2).map(m=>m.delta),[-250,1300]);
  const rows=changeReport({source:'original.dwg',original:initial,items:[{name:'A.dwg',v:revised,compatible:true,...diff}]});
  assert.deepEqual(rows[3].slice(1),[47,'RC 기준 ㎡',48.16]);
  assert.deepEqual(rows.find(r=>r[0]==='외창 식별 수').slice(1,4),['미검출',1,'보류']);
  assert.deepEqual(rows.find(r=>r[0]==='외창 폭 합계').slice(1,4),['미검출',1000,'보류']);
  const known=compareChange({...initial,...list(frame(4),frame(7))},revised);
  assert.equal(known.features[0].delta,-1);
  assert.equal(known.features[2].delta,-1000);
  assert.throws(()=>compareChange(initial,{...revised,entry:{x:1.2,width:.9}}),/계단실/);
});

test('uses unique window correspondences and leaves ambiguous pairs unassigned',()=>{
  const rows=windowChanges(list(frame(1),frame(4),frame(8)),list(frame(1.5),frame(4),frame(7.5,2)));
  assert.deepEqual(rows.map(r=>[r.status,r.dx]),[['유지',0],['폭 변경',0],['위치 이동',500]]);
  assert.deepEqual(windowChanges(list(frame(1),frame(4)),list(frame(2.5))).map(r=>r.status),
    ['원본만 식별','원본만 식별','수정안만 식별']);
});
test('rejects stale or incomplete scans and file aliases before reading geometry',async()=>{
  const names=['base.dwg','mod.dwg'];
  const scan=async name=>({name,scope:'model',units:4,stamp:'same',failed:0,omitted:0});
  const run=(files,fn=scan,previous)=>readChanges(names[0],'same',{},files,[{}],fn,new AbortController().signal,()=>{},previous);
  await assert.rejects(run(['BASE.dwg']),/서로 다른/);
  await assert.rejects(run(names.slice(1),async name=>({...await scan(name),omitted:1})),/모형/);
  await assert.rejects(run(names.slice(1),async name=>({...await scan(name),stamp:'other'})),/저장 상태/);
  await assert.rejects(run(names.slice(1),scan,'different'),/다시 비교/);
});
