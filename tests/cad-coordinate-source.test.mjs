import {test} from 'node:test';
import assert from 'node:assert/strict';
import {identifyServices} from '../lib/cad-coordinate-source.ts';

// Synthetic two-view drawing with an arbitrary two-axis displacement.
function example(){
  const shapes=[],texts=[],openPaths=[];
  const source={room:{x0:9,y0:0,x1:13,y1:3},t:.15,stair:{x0:1,x1:5,y0:6,y1:8},columns:[]};
  const fixture='협의-화장실',pipe='대조-M-배관',column='대조-기둥',mark='원도-구조기호';
  const rect=(handle,layer,x,y,w,h)=>shapes.push({handle,layer,type:'polyline',area:w*h,
    ring:[[x,y],[x+w,y],[x+w,y+h],[x,y+h]],bounds:[x,y,x+w,y+h]});
  const circle=(handle,layer,x,y,r)=>shapes.push({handle,layer,type:'circle',area:Math.PI*r*r,
    circle:[x,y,r],bounds:[x-r,y-r,x+r,y+r]});
  const note=(handle,text,layer='표기',x=0,y=0)=>texts.push({handle,layer,text,position:[x,y]});
  const dx=21,dy=-4;
  const posts=[[1,0],[12,0],[1,7],[12,7]];
  for(const [x,y] of posts)source.columns.push({x0:x,y0:y,x1:x+.2,y1:y+.2});
  for(const [i,[x,y]] of [[0,0],[dx,dy]].entries()){
    const line=(name,layer,a,b,c,d)=>openPaths.push({handle:name+i,layer,points:[[x+a,y+b],[x+c,y+d]]});
    line('cap','기존-RC',1,8,5,8);
    line('side','기존-RC',1,8,1,6);
    line('inside','칸막이',9,3,9,0);
    line('outside','칸막이',8.85,3.15,8.85,0);
    posts.forEach(([a,b],j)=>rect('col'+i+j,column,x+a,y+b,.2,.2));
  }
  note('new','신설 200 × 200 기둥 위치 4곳',column);
  note('symbols','원도에 □120 외곽 기호가 4곳 있다.');
  for(const [i,[x,y]] of [[1,0],[12.88,0],[1,7],[12.88,7]].entries()){
    rect('outer'+i,mark,x+dx,y+dy,.12,.12);
    rect('inset'+i,mark,x+dx+.01,y+dy+.01,.1,.1);
  }
  note('pipes','M1·M2 | 위생 입상관 투영');
  for(const [id,x,y] of [['M1',5,1],['M2',7,4]]){
    const xx=x+1.06+dx,yy=y+.06+dy;
    note('tag'+id,id,pipe,xx+.40,yy+.15);
    note('coord'+id,id+' X '+x+',000 / '+x+',200 · Y '+y+',000',pipe);
    circle('left'+id,pipe,xx,yy,.07);
    circle('right'+id,pipe,xx+.2,yy,.07);
  }
  rect('tank',fixture,9.4,.1,.5,.2);
  rect('stem',fixture,9.5,.3,.3,.4);
  circle('bowl',fixture,9.65,.66,.15);
  rect('basin',fixture,12.5,.3,.4,.5);
  circle('bowl2',fixture,12.7,.5,.1);
  return {d:{openPaths,shapes,texts,scope:'model',units:6,omitted:0,openPathSkipped:0,failed:0},source};
}

const get=(d,id)=>[...d.shapes,...d.texts,...d.openPaths].find(v=>v.handle===id);

test('aligns views and matches fixture footprints and projected risers to the original axes',()=>{
  const {d,source}=example(),copy=structuredClone(d);
  const r=identifyServices(d,1,source);
  assert.deepEqual(copy,d);
  assert.deepEqual(r.offset,[-21,4]);
  assert.deepEqual(r.fixtures,[{x0:9.4,y0:.1,x1:9.9,y1:.81},{x0:12.5,y0:.3,x1:12.9,y1:.8}]);
  assert.deepEqual(r.risers,[[6.06,1.06],[6.26,1.06],[8.06,4.06],[8.26,4.06]]);
  assert.equal(r.proposed,true);
  assert.equal(r.symbols.length,4);
  assert.deepEqual(r.symbols[0],{x0:1,x1:1.12,y0:0,y1:.12});
  for(const id of ['tank','bowl2','tagM1','leftM2','new','cap0','inside1','col00','col13','outer0'])
    assert.ok(r.handles.includes(id));
  assert.ok(!r.handles.includes('inset0'));
});

test('reads mm model with reversed paths and unordered entities independently of handles',()=>{
  const {d,source}=example(),r=identifyServices(d,1,source);
  const mm=x=>x*1000;
  for(const t of d.texts)t.position=t.position.map(mm);
  for(const p of d.openPaths)p.points=p.points.reverse().map(point=>point.map(mm));
  for(const s of d.shapes){
    s.area*=1e6;
    s.bounds=s.bounds.map(mm);
    if(s.circle)s.circle=s.circle.map(mm);
    if(s.ring)s.ring=s.ring.map(pt=>pt.map(mm)).reverse();
  }
  for(const [i,v] of [...d.shapes.reverse(),...d.texts,...d.openPaths].entries())v.handle='other'+i;
  d.units=4;
  const result=identifyServices(d,.001,source);
  assert.equal(result.proposed,true);
  assert.deepEqual(result.fixtures,r.fixtures);
  assert.deepEqual(result.risers,r.risers);
  assert.deepEqual(result.offset,r.offset);
  assert.ok(result.handles.every(h=>h.startsWith('other')));
  assert.throws(()=>identifyServices(d,1,source));
});

test('keeps candidate posts immovable unless both views and an explicit proposal agree',()=>{
  for(const change of [
    d=>{get(d,'new').text='기존 200×200 기둥 위치 4곳';},
    d=>{get(d,'new').text='신설 200×200 기둥 위치 5곳';},
    d=>{get(d,'new').text='신설 250×250 기둥 위치 4곳';},
    d=>{get(d,'new').text='신설 200×200 기둥 위치 4곳 취소';},
    d=>d.texts.push({...get(d,'new'),handle:'rev'}),
    d=>{get(d,'col10').layer='기타';},
    d=>{Object.assign(get(d,'col10'),get(d,'col11'));},
    (d,s)=>{s.columns.length=0;}
  ]){
    const {d,source}=example();change(d,source);
    assert.equal(identifyServices(d,1,source).proposed,false);
  }
});

test('rejects missing or ambiguous equipment, axis, coordinate and drawing evidence',()=>{
  for(const change of [
    d=>d.shapes.pop(), d=>{get(d,'stem').area*=.9;},
    d=>d.shapes.push({...get(d,'bowl'),handle:'extra'}),
    d=>{get(d,'bowl2').circle[0]+=.1;},
    d=>{get(d,'leftM1').layer='기타';},
    d=>{get(d,'rightM2').circle[1]-=.2;},
    d=>{get(d,'symbols').text='원도에 □120 외곽 기호가 6곳';},
    d=>{get(d,'coordM2').text='M2 X 7,150 / 7,200 Y 4,000';},
    d=>{get(d,'coordM2').text='M2 X 70,00 / 7,200 Y 4,000';},
    d=>{get(d,'tagM2').position=get(d,'tagM1').position;},
    d=>d.openPaths.push({...get(d,'cap1'),handle:'extra'}),
    d=>{get(d,'inside1').points[0][1]+=.1;},d=>{d.openPaths=[];},
    d=>{d.scope='selection';},d=>{d.omitted=1;},d=>{d.failed=1;},d=>{d.openPathSkipped=1;}
  ]){
    const {d,source}=example();change(d);
    assert.throws(()=>identifyServices(d,1,source));
  }
});
