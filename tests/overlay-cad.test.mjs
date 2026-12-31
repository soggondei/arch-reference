import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const url=new URL('../lib/overlay-cad.ts',import.meta.url);
const hook=registerHooks({
  resolve(id,context,next){
    return next(context.parentURL===url.href&&id==='./cad-union'?id+'.ts':id,context);
  },
});
const {overlayCandidates}=await import(url.href);
hook.deregister();

const lot=(handle,layer,x=0,y=0,w=20000,h=10000)=>({
  handle,layer,type:'polyline',area:w*h,
  ring:[[x,y],[x+w,y],[x+w,y+h],[x,y+h]],
});
const line=(handle,layer,points)=>({handle,layer,points});
const data=(shapes,extra={})=>({shapes,units:4,texts:[],openPaths:[],failed:0,omitted:0,...extra});
const one=lot('1','A-SITE');

test('detail views require three non-collinear posts in the same model coordinates',()=>{
  const posts=[lot('2','COL',500,500,100,100),lot('3','COL',4500,500,100,100),
    lot('4','COL',8500,500,100,100),lot('5','COL',8500,6500,100,100)];
  const base=overlayCandidates(data([one,...posts]),200).sites[0];
  const compare=parts=>overlayCandidates(data(parts),200,undefined,base);
  assert.equal(compare(posts).sites[0].supports.length,4);
  assert.equal(compare(posts.slice(0,3)).sites.length,0);
  assert.equal(compare([]).sites.length,0);
  assert.equal(compare(posts.map(s=>({...s,ring:s.ring.map(([x,y])=>[x+15,y])}))).sites.length,0);
});

test('uses the model vertices in order and preserves metre offsets even when the registered area differs',()=>{
  const {sites,scale}=overlayCandidates(data([one]),203);
  assert.equal(scale,.001);
  assert.equal(sites.length,1);
  assert.deepEqual(sites[0].ring,[[0,0],[20,0],[20,10],[0,10]]);
  assert.equal(sites[0].area,200);
  assert.ok(sites[0].warnings.some(w=>w.includes('확대·축소')));
  assert.equal(one.ring[1][0],20000);
});

test('does not infer a site or a building from size, boxes, setbacks, title blocks, or a symbol',()=>{
  const result=overlayCandidates(data([
    lot('0','ETC'),lot('1','WAL'),lot('2','A-SITE-SETBACK'),lot('3','인접대지경계선'),
    lot('4','대지경계-치수'),lot('5','A-SITE-도로경계'),lot('6','A-SITE-한계선'),
    {...one,handle:'7',ring:undefined,bounds:[0,0,20000,10000]},
    {...one,handle:'8',type:'hatch'},lot('9','COL',500,500,100,100),
  ]),200);
  assert.deepEqual(result.sites,[]);
  assert.ok(result.warnings.some(w=>w.includes('찾지 못')));
});

test('orders comparable plans by structural evidence without combining their boundaries or inferring an outline',()=>{
  const input=data([
    one,lot('B','대지경계선',40000),lot('C','S-STL-GIR',43000,2000,120,120),
    lot('D','S-STL-GIR',43005,2005,110,110),lot('E','신설-기둥',54000,2000,150,150),
  ]);
  const {sites,warnings}=overlayCandidates(input,200);
  assert.deepEqual(sites.map(x=>x.handle),['B','1']);
  assert.deepEqual(sites[0].supports.map(p=>p.handle).sort(),['C','E']);
  assert.deepEqual(sites[1].supports,[]);
  assert.deepEqual(sites[0].outlines,[]);
  assert.ok(warnings.some(w=>w.includes('여러')));
});

test('preserves explicit projections and complete CAD paths crossing an edge, ignoring another sheet and annotations',()=>{
  const d=data([one,lot('A','건물외곽',500,600,8400,6400),lot('B','FOOTPRINT',40000),lot('C','WAL',200,400,100,3600)],{
    openPaths:[
      line('D','WAL',[[-1200,1100],[3500,1100],[3500,1800]]),line('E','원도-벽체',[[1000,0],[1000,4000]]),
      line('F','A-WALL-DIM',[[10,10],[20,20]]),line('7','WALL',[[31000,0],[38000,0]]),
      line('8','A-SITE',[[0,1],[1,1]]),line('9','WALL',[[1,1],[1,1]]),
    ],
  });
  const site=overlayCandidates(d).sites[0];
  assert.deepEqual(site.outlines.map(p=>p.handle),['A']);
  assert.deepEqual(site.walls.map(p=>p.handle),['C','D','E']);
  assert.deepEqual(site.walls[1].points,[[-1.2,1.1],[3.5,1.1],[3.5,1.8]]);
  assert.equal(site.walls[0].points.length,5);
  assert.deepEqual(site.walls[0].points[0],site.walls[0].points[4]);
});

test('does not silently choose a scale or derive it from the ledger',()=>{
  for(const u of [null,0,99]){
    const d=data([one],{units:u});
    const result=overlayCandidates(d,200);
    assert.equal(result.scale,null);
    assert.deepEqual(result.sites,[]);
    assert.equal(overlayCandidates(d,200,.001).sites[0].area,200);
  }
  for(const v of [Infinity,NaN,-1,0])assert.equal(overlayCandidates(data([one]),200,v).scale,null);
});

test('rejects self-intersecting, invalid and area-inconsistent rings and reports an incomplete scan',()=>{
  const result=overlayCandidates(data([
    {...one,area:1000},
    {...one,handle:'2',ring:[[0,0],[1000,1000],[0,1000],[2000,0]],area:500000},
    {...one,handle:'3',ring:[[0,0],[3000,0],[NaN,500]]},
  ],{openPaths:undefined,failed:1,omitted:2}));
  assert.equal(result.sites.length,0);
  assert.ok(result.warnings.some(w=>w.includes('읽기 실패')));
  assert.ok(result.warnings.some(w=>w.includes('제외된 객체')));
  assert.ok(result.warnings.some(w=>w.includes('열린 선분')));
});

test('a dense drawing never produces an unlabelled partial shortlist',()=>{
  const d=data(Array.from({length:65},(_,i)=>lot(String(i),'A-SITE',i*40000)));
  const result=overlayCandidates(d);
  assert.deepEqual(result.sites,[]);
  assert.ok(result.warnings.some(w=>w.includes('너무 많')));
});
