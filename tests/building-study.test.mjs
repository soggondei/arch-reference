import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

const hook=registerHooks({resolve:(id,context,next)=>next(
  /^\.\/(building-plans|building-levels|overlay-cad|cad-union|cad-plan-source|cad-coordinate-source)$/.test(id)?id+'.ts':id,context)});
const {makeBuildingStudy}=await import('../lib/building-study.ts');
hook.deregister();

const rectangle=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
const tag=(handle,text,x,y,layer='TEX')=>({handle,text,position:[x,y],layer});
const box=(handle,layer,x,y,w,h)=>({handle,layer,type:'polyline',area:w*h,
  bounds:[x,y,x+w,y+h],ring:rectangle(x,y,w,h)});
const closed=ring=>[...ring,ring[0]];

// The synthetic plan sheet lives 30 m north of the actual reference lot.
// Elevation, outside wall and scheduled area must come from separate sources.
function source(){
  const shapes=[box('00','A-SITE',0,0,14,9),box('01','ETC',0,30,14,9)];
  for(const [i,[x,y]] of rectangle(2,2,8,5).entries())
    shapes.push(box('A'+i,'COL',x-.1,y-.1,.2,.2));
  for(const [i,[x,y]] of [[2,43],[10,43],[-5,32],[-5,37]].entries())
    shapes.push({...box('B'+i,'WAL',x-.3,y-.3,.6,.6),type:'circle',area:Math.PI*.09,ring:undefined});
  const scan={units:6,shapes,texts:[
    tag('C0','1층~2층 평면도',5,26,'SYM'),tag('C1','지상1층',30,0),
    tag('C2','지상2층',30,3.6),tag('C3','GL+3600',30,3.2),
    tag('C4','옥탑층',30,6.8),tag('C5','GL+6800',30,6.4),
    tag('C6','옥탑지붕',30,9.2),tag('C7','GL+9200',30,8.8),
  ],openPaths:[{handle:'D1',layer:'FIN',points:closed(rectangle(1.8,31.8,8.4,5.4))}]};
  const detail={units:6,shapes:[],texts:[tag('E0','계단실',4.5,4),
    tag('E1','2,800',4.5,5.8,'치수'),tag('E2','1,800',2,4,'치수')],
    openPaths:[rectangle(3,3,3,2),rectangle(3.2,3.2,2.6,1.6)].map((ring,i)=>
      ({handle:'F'+i,layer:'기존RC',points:closed(ring)}))};
  const context={ctx:{building:{above:2,height:6.8,footprint:40,gross:80},
    plan:{floor:3,before:{height:6.8},after:{height:10}}}};
  const study=(w,area)=>({outer:rectangle(2.5,2.5,w,4),handles:['D2'],floor:{area},
    review:{scenario:{gross:80+area,above:3,height:10}}});
  return {scan,detail,context,scale:1,studies:{buffer:study(6,21),compact:study(7,25)}};
}

test('before and both proposals share the measured storeys and enclose the original stair only once',()=>{
  const input=source(),copy=structuredClone(input);
  const {models,refs}=makeBuildingStudy(input);
  assert.deepEqual(models.map(m=>[m.id,m.add,m.gross]),[['Before',0,80],['A',21,101],['B',25,105]]);
  for(const m of models){
    assert.deepEqual(m.floors.slice(0,2),models[0].floors.slice(0,2));
    assert.deepEqual(m.floors.map(f=>[f.role,f.bottom,f.top]),[
      ['existing',0,3.6],['existing',3.6,6.8],m.id==='Before'?['stair',6.8,9.2]:['addition',6.8,10],
    ]);
  }
  assert.deepEqual(models[1].floors[2].ring,input.studies.buffer.outer);
  assert.deepEqual(models[2].floors[2].ring,input.studies.compact.outer);
  assert.ok(refs.includes('C5'));
  assert.deepEqual(input,copy);
});

test('misaligned additions and a displaced stair are rejected before rendering',()=>{
  const shifted=source();
  shifted.studies.compact.outer=rectangle(2.5,32.5,7,4);
  assert.throws(()=>makeBuildingStudy(shifted),/B안.*위치/);
  const misses=source();
  misses.studies.buffer.outer=rectangle(4,2.5,6,4);
  assert.throws(()=>makeBuildingStudy(misses),/A안.*옥탑/);
});

test('missing reviews, section labels, plan lines and inconsistent schedules block comparison',()=>{
  const check=(edit,pattern)=>{
    const input=source();
    edit(input);
    assert.throws(()=>makeBuildingStudy(input),pattern);
  };
  check(s=>delete s.studies.compact.review,/A·B/);
  check(s=>s.scan.texts.splice(3,1),/GL/);
  check(s=>s.scan.openPaths=[],/외벽/);
  check(s=>s.studies.buffer.floor.area++,/A안.*면적/);
  check(s=>s.studies.compact.review.scenario.height++,/B안.*높이/);
});
