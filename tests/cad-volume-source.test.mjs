import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFrame} from '../lib/cad-volume-source.ts';

// Synthetic grid and detached section. The plan is in metres and the scan in mm.
function sample({x=-8100,y=2400,delta=360}={}){
  const columns=[],shapes=[];
  function rect(handle,layer,u,v,w,h,rise=0){
    shapes.push({handle,layer,type:'polyline',area:w*h,bounds:[u,v,u+w,v+h+rise],
      ring:[[u,v],[u+w,v+rise],[u+w,v+h+rise],[u,v+h]]});
  }
  for(const dx of [0,2800,5600,8400])for(const dy of [0,4800]){
    const u=x+dx-75,v=y+dy-75;
    rect('post'+columns.length,columns.length===3?'기존기둥안':'기타기둥',u,v,150,150);
    columns.push({x0:u/1000,y0:v/1000,x1:(u+150)/1000,y1:(v+150)/1000});
  }
  rect('candidate','신설기둥',x+2800-75,y+2300-75,150,150);
  rect('unrelated','신설기둥',x+100,y+100,270,270);
  rect('plate','기존RC',20100,820,4010,180);
  rect('roof','신설경사보',20300,4400-delta,4800,300,delta);
  const texts=['+12.550 기존옥상 rc 상단','+16.250 R1 고측 상단','+15.950 R1 고측 하면',
    '종전 중심 X 2,800 / Y 4,800','이동 중심 X 2800 / Y 2300','2축 R1 □ 300 x 160',
    '+16.520 마감 높이'].map((text,i)=>({text,handle:'t'+i,layer:'test',position:[0,0]}));
  return {src:{columns},scan:{name:'sample.dwg',units:4,scope:'model',failed:0,omitted:0,shapes,texts}};
}
const shape=(d,id)=>d.scan.shapes.find(s=>s.handle===id);
const run=d=>readFrame(d.scan,d.src);
function reject(mutations){
  for(const mutate of mutations){
    const d=sample();
    mutate(d);
    assert.throws(()=>run(d),/기둥|경사보|단면/,String(mutate));
  }
}

test('collects section levels, beam rise and post position on an independent signed grid',()=>{
  const d=sample(),copy=structuredClone(d);
  const {refs,...data}=run(d);
  assert.deepEqual(d,copy);
  assert.deepEqual(data,{name:'sample.dwg',datum:12.55,top:3.7,depth:.3,beamWidth:.16,span:4.8,
    thickness:.18,slope:.075,post:{x0:-5.375,x1:-5.225,y0:4.625,y1:4.775}});
  const evidence=copy.scan.shapes.concat(copy.scan.texts).map(i=>i.handle)
    .filter(id=>!['unrelated','t6'].includes(id));
  assert.deepEqual(refs.toSorted(),evidence.toSorted());
});

test('uses coordinates and section profile independently of file name, vertex winding and entity order',()=>{
  const d=sample({x:13250,y:-11750,delta:600});
  d.scan.name='other.dwg';
  d.scan.shapes.reverse();
  d.scan.texts.reverse();
  for(const s of d.scan.shapes)s.ring.reverse();
  d.scan.texts.find(t=>t.handle==='t5').text='2축 R1 □300×160';
  const frame=run(d);
  assert.equal(frame.slope,.125);
  assert.equal(frame.name,'other.dwg');
  assert.deepEqual(frame.post,{x0:15.975,x1:16.125,y0:-9.525,y1:-9.375});
  assert.throws(()=>run(sample({delta:1201})),/경사보/);
});

test('rejects incomplete, duplicated or mismatched support evidence',()=>{
  reject([
    d=>d.scan.units=6,d=>d.scan.scope='selection',d=>d.scan.failed=1,d=>d.scan.omitted=1,
    d=>d.src.columns.pop(),d=>d.src.columns[0].x0-=.01,d=>d.scan.shapes.splice(2,1),
    d=>shape(d,'post3').layer='기타기둥',d=>shape(d,'post0').area--,
    d=>shape(d,'candidate').type='circle',d=>shape(d,'candidate').ring.pop(),
    d=>d.scan.shapes.push({...shape(d,'candidate'),handle:'duplicate'}),
    d=>d.scan.texts[3].text='종전 중심 X 2800 / Y 4900',
    d=>d.scan.texts[4].text='이동 중심 X 2775 / Y 2300',
    d=>d.scan.texts[4].text='이동 중심 X 2800 / Y 2250',
    d=>d.scan.texts[4].text='이동 중심 X 2800 / Y 4800',
  ]);
});

test('requires unique elevations and agreement between slope, depth, support and section geometry',()=>{
  reject([
    d=>d.scan.texts.shift(),d=>d.scan.texts.push({...d.scan.texts[1],handle:'duplicate'}),
    d=>d.scan.texts[0].text='+12.540 기존 옥상 RC 상단',
    d=>d.scan.texts[2].text='+15.975 R1 고측 하면',
    d=>d.scan.texts[5].text='2축 R1 □300×700',
    d=>shape(d,'roof').ring[0][1]+=1,d=>shape(d,'roof').area-=500,
    d=>shape(d,'roof').bounds[2]+=1,d=>shape(d,'plate').layer='other',
    d=>shape(d,'plate').area++,d=>shape(d,'plate').bounds[3]+=1,
    d=>d.scan.shapes.push({...shape(d,'plate'),handle:'duplicate'}),
  ]);
});
