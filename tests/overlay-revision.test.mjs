import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewOverlay,ringArea} from '../lib/overlay-geometry.ts';
import {fixed,planRevision} from '../lib/overlay-revision.ts';

// Invented rectangular plot. Select the first matching corner explicitly to
// remove the 180-degree ambiguity. Each recheck runs the real overlay engine.
const rect=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
const shape=(handle,points,layer='WALL',kind='벽체선')=>({handle,layer,kind,points});
const vertical=(name,x,layer='WALL',a=2,b=8)=>shape(name,[[x,a],[x,b]],layer);
function box(name,x,y,w,h,layer='STEEL',kind='기둥'){
  const points=rect(x,y,w,h);
  return shape(name,[...points,points[0]],layer,kind);
}
function sample(){
  return [
    vertical('W',.42),vertical('I',.62),vertical('M',3.8),vertical('N',6),
    vertical('E',9.15),vertical('J',8.95),box('R',8.7,3,.2,.3),
    box('L',.58,4,.3,.3),box('B',1.1,8,1.1,.5,'EQUIP','벽체선'),
    shape('T',[[.42,8],[9.15,8]]),
  ];
}
function setup(source=sample(),angle=0,offset=1.5){
  const ring=rect(0,0,10,12);
  const map={ring,near:[
    {label:'1도',ring:rect(0,-2,10,2)},
    {label:'2도',ring:rect(10,0,2,12)},
    {label:'3대',ring:rect(0,12,10,2)},
    {label:'4대',ring:rect(-2,0,2,12)},
  ].map((p,i)=>({...p,pnu:String(i)})),limits:[{id:'LINE',points:[[10-offset,0],[10-offset,12]]}]};
  const c=Math.cos(angle),s=Math.sin(angle);
  const project=([x,y])=>[123+x*c-y*s,-44+x*s+y*c];
  const items=source.map(e=>({...e,points:e.points.map(project)}));
  const site={ring:ring.map(project),area:ringArea(ring)};
  const recheck=xs=>reviewOverlay(map,site,xs,0).output;
  const before=recheck(items);
  assert.ok(before);
  return {items,before,recheck};
}
const run=({before,items,recheck},mode='buffer')=>planRevision(before,items,mode,recheck);
function success(ctx,mode){
  const {reason,result}=run(ctx,mode);
  assert.ok(result,reason);
  return result;
}
function rejected(ctx,re){
  const {reason,result}=run(ctx);
  assert.equal(result,undefined,reason);
  assert.match(reason,re);
}
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' vs '+b);
const points=(items,h)=>items.find(e=>e.handle===h).points;
const xAt=(result,h)=>points(result.after.mapped,h)[0][0];

test('both alternatives respect the signed line and the adjacent plot, without changing their source',()=>{
  const ctx=setup();
  const original=structuredClone(ctx.items);
  const baseline=JSON.stringify(ctx.before);
  const a=success(ctx,'compact'),b=success(ctx,'buffer');
  assert.equal(a.margin,.05);
  assert.equal(b.margin,.10);
  close(a.before.rows[1].clear.value,-.65);
  for(const r of [a,b]){
    assert.equal(r.adjustments.length,2);
    assert.equal(r.hasCore,false);
    close(r.after.rows[1].clear.value,r.margin);
    close(r.after.rows[3].actual.value,.5+r.margin);
    close(r.after.rows[3].drawing.value,.5+r.margin);
    close(r.width-r.nextWidth,r.adjustments.reduce((sum,g)=>sum+g.move,0));
    assert.equal(r.after.boundaryAlert,false);
    assert.ok(r.changes.some(e=>e.handle==='E'&&e.max<0));
    assert.ok(r.changes.some(e=>e.handle==='W'&&e.min>0));
    assert.ok(r.changes.some(e=>e.handle==='B'&&e.min>0&&e.max===e.min));
    assert.equal(r.items.length,original.length);
  }
  assert.ok(a.nextWidth>b.nextWidth);
  assert.deepEqual(ctx.items,original);
  assert.equal(JSON.stringify(ctx.before),baseline);
  rejected(setup(b.after.mapped),/조정할 부분/);
});

test('a larger registration residual controls the buffer, and a clear opposite side remains fixed',()=>{
  const ctx=setup([vertical('W',1),vertical('M',3.8),vertical('N',6),vertical('E',9.15)]);
  const adjust=review=>({...review,fit:{...review.fit,max:.16}});
  const r=success({...ctx,before:adjust(ctx.before),recheck:xs=>adjust(ctx.recheck(xs))});
  assert.equal(r.adjustments.length,1);
  assert.equal(r.margin,.16);
  close(xAt(r,'W'),1);
  close(r.after.rows[1].clear.value,.2);
  assert.equal(r.adjustments[0].cuts.length,2);
});

test('model-axis changes survive quarter turns and translate columns, closed equipment and wall pairs rigidly',()=>{
  for(const [angle,axis] of [[0,0],[Math.PI/2,1],[Math.PI,0],[-Math.PI/2,1]]){
    const ctx=setup(sample(),angle);
    const r=success(ctx);
    assert.equal(r.axis,axis);
    close(xAt(r,'E')-xAt(r,'J'),.2);
    close(xAt(r,'I')-xAt(r,'W'),.2);
    for(const h of ['R','L','B']){
      const p=points(ctx.items,h),q=points(r.items,h);
      const shift=q[0][axis]-p[0][axis];
      if(h!=='B')assert.ok(Math.abs(shift)>.1);
      p.forEach((v,i)=>{
        close(q[i][axis]-v[axis],shift);
        close(q[i][1-axis],v[1-axis]);
      });
    }
    close(xAt(r,'E'),8.4);
    close(xAt(r,'W'),.6);
  }
  rejected(setup(sample(),Math.PI/4),/각도/);
});

test('fixed structure and its overlapping supports stay put, finish tapers to zero movement at the core',()=>{
  for(const layer of ['기존 콘크리트','존치벽','보존','A-FIXED','keep','EXISTING_WALL']){
    assert.ok(fixed({layer}));
  }
  assert.equal(fixed({layer:'UNFIXED'}),false);
  const core=[vertical('C',.72,'RC-EXIST',1,4),vertical('D',2,'RC-EXIST',1,4),
    shape('F',[[.42,1],[.57,1],[.72,1]],'A-FIN'),box('P',.8,2,.2,.2)];
  const ctx=setup([...sample().filter(e=>e.handle!=='L'),...core]);
  const r=success(ctx);
  assert.equal(r.hasCore,true);
  for(const h of ['C','D','P'])assert.deepEqual(points(ctx.items,h),points(r.items,h));
  const f=points(r.after.mapped,'F');
  [.6,.66,.72].forEach((x,i)=>close(f[i][0],x));
  const change=r.adjustments.find(a=>a.depth!==undefined);
  close(change.depth,.3);
  close(change.finishMove,.18);
  rejected(setup([...sample(),vertical('C',.58,'기존'),vertical('F',.42,'마감')]),/마감 공간/);
  rejected(setup([...sample(),vertical('C',.72,'기존')]),/고정 구조체/);
});

test('input guards reject stale or partial evidence, unsupported geometry, excessive size and unconfirmed sides',()=>{
  const ctx=setup();
  const {items,before}=ctx;
  rejected({...ctx,items:items.slice(1)},/전체 도면/);
  rejected(setup([box('X',2,1,.3,.3)]),/전체 도면/);
  rejected({...ctx,items:Array(651).fill(items[0])},/범위를 줄이/);
  rejected({...ctx,items:[shape('X',Array(4001).fill([0,0]))]},/범위를 줄이/);
  for(const item of [{...items[0],handle:'OTHER'},vertical('W',2),vertical('W',NaN)]){
    rejected({...ctx,items:[item,...items.slice(1)]},/다시 읽어/);
  }
  rejected(setup([...sample(),vertical('X',0)]),/경계 이탈/);
  for(const patch of [{neighbor:undefined},{clear:undefined},{actual:undefined},{drawing:undefined}]){
    const rows=before.rows.map((r,i)=>i===1?{...r,...patch}:r);
    rejected({...ctx,before:{...before,rows}},/먼저 확인/);
  }
  rejected(setup([...sample(),shape('X',[[4,11.85],[6,11.85]])]),/여러 방향/);
  rejected(setup(sample(),0,4.2),/폭이 부족/);
});

test('a changed alignment, parcel, limit, measured gap or failed final check blocks delivery',()=>{
  const ctx=setup();
  const invalid=[
    ()=>undefined,
    r=>({...r,boundaryAlert:true}),
    r=>({...r,fit:{...r.fit,shift:1}}),
    r=>({...r,rows:r.rows.slice(1)}),
    ...[{neighbor:'other'},{limit:{id:'other'}},{clear:{value:-1}},{clear:undefined},
      {actual:{value:.001}},{drawing:{value:.001}},{clear:{value:NaN}},{drawing:{value:NaN}}].map(patch=>r=>({
      ...r,rows:r.rows.map((row,i)=>i===1?{...row,...patch}:row),
    })),
  ];
  for(const corrupt of invalid){
    rejected({...ctx,recheck:xs=>corrupt(ctx.recheck(xs))},/재검토|정렬/);
  }
});

test('one simple envelope can move inward at both opposing faces',()=>{
  const r=success(setup([box('Ring',.42,2,8.73,6,'BLDG','외곽')]));
  close(r.nextWidth,7.8);
  close(r.after.rows[1].clear.value,.1);
  close(r.after.rows[3].actual.value,.6);
});
