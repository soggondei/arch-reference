import test from 'node:test';
import assert from 'node:assert/strict';
import type { CadScan } from '../lib/cad-client';
const { cadDuplicates }:typeof import('../lib/cad-duplicates') = await import('../lib/cad-duplicates'+'.ts');

type Shape = CadScan['shapes'][number];
function sample(shapes:Shape[], texts:CadScan['texts']=[]):CadScan {
  return {name:'example.dwg',scope:'model',total:shapes.length+texts.length,units:4,
    shapes,texts,skippedOpen:0,failed:0,omitted:0,readAt:'2026-01-01T00:00:00Z'};
}
function column(handle:string,x:number,y:number):Shape {
  return {handle,type:'polyline',layer:'구조',area:60000,bounds:[x,y,x+200,y+300],
    ring:[[x,y],[x,y+300],[x+200,y+300],[x+200,y]]};
}
function pairs(scan:CadScan) {
  return cadDuplicates(scan).map(({handle,kept})=>[handle,kept]);
}

test('only a full coplanar hatch is redundant with its matching verified rectangle',()=>{
  const box=column('A',0,10);
  const hatch:Shape={...box,type:'hatch',handle:'B',flat:true,ring:undefined};
  assert.deepEqual(pairs(sample([hatch,box])),[['B','A']]);
  for(const change of [{area:59999},{flat:undefined},{layer:'다른층'}]){
    assert.deepEqual(pairs(sample([box,{...hatch,...change}])),[]);
  }
});

test('same closed path regardless of start vertex, closing point and traversal direction',()=>{
  const first=column('A',-200,50);
  const second={...column('B',-200,50),ring:[[0,350],[-200,350],[-200,50],[0,50],[0,350]]} as Shape;
  const copy={...second,handle:'C',layer:'지하'};
  assert.deepEqual(pairs(sample([first,second,copy,column('D',-199.999,50)])),[['B','A']]);
});

test('matching area or bounding box is insufficient, including unverified legacy geometry',()=>{
  const a:Shape={handle:'1',type:'polyline',layer:'면적',area:2,bounds:[0,0,2,2],ring:[[0,0],[0,2],[2,0]]};
  assert.deepEqual(pairs(sample([a,{...a,handle:'2',ring:[[0,0],[2,2],[2,0]]},
    {...a,handle:'3',ring:undefined},{...a,handle:'4',ring:undefined},
    {...a,handle:'5',type:'hatch',ring:undefined} ])),[]);
});

test('only coincident circles on one layer match',()=>{
  const circle:Shape={handle:'1',type:'circle',layer:'외곽',area:Math.PI,circle:[5,6,1]};
  assert.deepEqual(pairs(sample([circle,{...circle,handle:'2'},{...circle,handle:'3',circle:[6,6,1]},
    {...circle,handle:'4',circle:[5,6,2],area:4*Math.PI},{...circle,handle:'5',layer:'다른 층'}])),[['2','1']]);
});

function views() {
  return sample([column('3',10000,0),column('2',1600,640),column('1',0,0),column('4',11600,640)],[
    {handle:'C',layer:'구조',text:'신설 200 × 300 기둥 위치 2곳 / 상세 참고'},
    {handle:'D',layer:'제목',text:'3층 평면',position:[200,3600]},
    {handle:'E',layer:'제목',text:'3층 평면',position:[10200,3600]},
  ]);
}
test('identical floor title displacement, layer count, dimensions and full array are required',()=>{
  assert.deepEqual(pairs(views()),[['3','1'],['4','2']]);
  const base=views();
  for(const scan of [
    {...base,texts:base.texts.slice(1)}, {...base,scope:'selection' as const},
    {...base,omitted:1}, {...base,failed:1}, {...base,units:5},
    {...base,shapes:[...base.shapes.slice(0,3),column('4',11600,641)]},
  ]) assert.deepEqual(pairs(scan),[]);
  for (const [index,field] of [
    [0,{layer:'다른 레이어'}], [0,{text:'200×300 기둥 4개'}], [0,{text:'100×300 기둥 2개'}],
    [0,{text:'각 층 200×300 기둥 2개'}], [2,{position:[10300,3600]}], [2,{text:'4층 평면'}],
  ] as const) {
    const scan=views();
    Object.assign(scan.texts[index],field);
    assert.deepEqual(pairs(scan),[]);
  }
});

test('overlap on second view points to surviving object and never mutates input',()=>{
  const scan=views();
  scan.shapes.push(column('5',10000,0));
  scan.total++;
  const before=structuredClone(scan);
  assert.deepEqual(pairs(scan),[['5','1'],['3','1'],['4','2']]);
  assert.deepEqual(before,scan);
});
