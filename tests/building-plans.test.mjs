import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

const hook=registerHooks({resolve:(id,context,next)=>
  next(id==='./overlay-cad'||id==='./cad-union'?id+'.ts':id,context)});
const {existingPlans}=await import('../lib/building-plans.ts');
hook.deregister();

function lot(handle,layer,x,y,w=14,h=9) {
  return {handle,layer,type:'polyline',bounds:[x,y,x+w,y+h],area:w*h,
    ring:[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]};
}

function drawing(){
  const scan={units:6,shapes:[lot('00','A-SITE',40,-20)],texts:[],openPaths:[]};
  for(const [i,[x,y]] of [[42,-18],[50,-18],[42,-13],[50,-13]].entries())
    scan.shapes.push(lot('A'+i,'COL',x-.1,y-.1,.2,.2));
  function sheet(id,x,title,end){
    scan.shapes.push(lot(id+'0','ETC',x,10));
    scan.texts.push({handle:id+'1',layer:'SYM',text:title,position:[x+5,6]});
    // A second title in the drawing's title block isn't another plan.
    scan.texts.push({handle:id+'2',layer:'0',text:title,position:[x+19,6]});
    for(const [i,[a,b]] of [[2,23],[10,23],[-5,12],[-5,17]].entries()){
      scan.shapes.push({...lot(id+(i+3),'WAL',x+a-.3,b-.3,.6,.6),
        type:'circle',area:Math.PI*.09,ring:undefined});
    }
    const l=x+1.8,r=x+end,b=11.8,t=17.2;
    scan.openPaths.push(
      {handle:id+'7',layer:'FIN',points:[[l,13],[l,b],[r,b],[r,t],[l,t],[l,15]]},
    );
    scan.shapes.push(lot(id+'8','WID',l,13,.13,.06),lot(id+'9','WID',l,14.94,.13,.06));
  }
  sheet('B',-60,'1층 평면도',9.2);
  sheet('C',-20,'2층~3층 평면도',10.2);
  return scan;
}

const read=(scan,count=3)=>existingPlans(scan,count,40,1);
const extrema=plan=>[0,1].flatMap(i=>{
  const values=plan.ring.map(p=>p[i]);
  return [Math.min(...values),Math.max(...values)].map(n=>Math.round(n*100)/100);
});

test('translates floor sheets without rescaling, follows actual walls and only repeats explicit ranges',()=>{
  const scan=drawing(),before=structuredClone(scan);
  const {plans}=read(scan,4);
  assert.deepEqual(plans.map(p=>p.floor),[1,2,3]);
  assert.deepEqual(extrema(plans[0]),[41.8,49.2,-18.2,-12.8]);
  assert.deepEqual(extrema(plans[1]),[41.8,50.2,-18.2,-12.8]);
  assert.deepEqual(plans[1].ring,plans[2].ring);
  assert.ok(plans[0].handles.includes('B7'));
  assert.deepEqual(before,scan);
});

test('a missing parcel vertex list requires matching extents, area and both sets of grid axes',()=>{
  const scan=drawing();
  const parcel=scan.shapes.find(s=>s.handle==='C0');
  parcel.ring=undefined;
  assert.equal(read(scan).plans.length,3);
  parcel.area+=.2;
  assert.equal(read(scan).plans.length,1);
  parcel.area-=.2;
  scan.shapes=scan.shapes.filter(s=>s.handle!=='C6');
  assert.equal(read(scan).plans.length,1);
});

test('a window frame supports a wall gap, an unsupported break stays closed',()=>{
  const scan=drawing();
  scan.shapes=scan.shapes.filter(s=>s.layer!=='WID'||s.handle.startsWith('B'));
  const {plans}=read(scan);
  const [opening]=plans[0].openings;
  assert.equal(plans[0].openings.length,1);
  assert.equal(opening.kind,'window');
  assert.equal(opening.a[0],opening.b[0]);
  assert.equal(opening.a[0],Math.min(...plans[0].ring.map(p=>p[0])));
  assert.ok(Math.abs(Math.abs(opening.a[1]-opening.b[1])-2)<.01);
  assert.equal(plans[1].openings.length,0);
});

test('two returns ending at the inner faces support a probable opening, a single return does not',()=>{
  const scan=drawing();
  scan.shapes=scan.shapes.filter(s=>s.layer!=='WID');
  const l=-58.2;
  scan.openPaths.push({handle:'F1',layer:'WAL',points:[[l,13],[l+.2,13],[l+.2,12]]});
  assert.equal(read(scan).plans[0].openings.length,0);
  scan.openPaths.push({handle:'F2',layer:'WAL',points:[[l,15],[l+.2,15],[l+.2,17]]});
  const [ground]=read(scan).plans;
  assert.equal(ground.openings.length,1);
  assert.ok(ground.handles.includes('F1')&&ground.handles.includes('F2'));
  assert.match(ground.basis,/추정 1곳/);
  scan.openPaths.push({handle:'F3',layer:'WAL',points:[[l+.2,13],[l+.2,15]]});
  assert.equal(read(scan).plans[0].openings.length,0);
});

test('one missing face requires matching outer and inner corners plus two jambs',()=>{
  const scan=drawing();
  const left=-58.2,right=-50.8;
  scan.openPaths[0].points=[[right,11.8],[left,11.8],[left,17.2],[right,17.2]];
  assert.deepEqual(read(scan).plans.map(p=>p.floor),[2,3]);
  const wall=(handle,x,y)=>({handle,layer:'WAL',points:[[x,y],[right-.2,y]]});
  scan.openPaths.push(wall('F1',right-1,12),wall('F2',right-1,17),
    wall('F3',right,13),wall('F4',right,14));
  const [ground]=read(scan).plans;
  assert.equal(ground.floor,1);
  assert.match(ground.basis,/보간/);
  assert.equal(ground.openings.length,1);
  assert.ok(ground.handles.includes('F3')&&ground.handles.includes('F4'));
  scan.openPaths.pop();
  assert.deepEqual(read(scan).plans.map(p=>p.floor),[2,3]);
});

test('stops on conflicting anchors, incorrect units, missing perimeter lines and duplicate titles',()=>{
  const scan=drawing();
  assert.deepEqual(read({...scan,openPaths:undefined}).plans,[]);
  assert.deepEqual(existingPlans(scan,3,40,.001).plans,[]);
  assert.deepEqual(existingPlans(scan,3,20,1).plans,[]);
  scan.shapes.push(lot('D0','A-SITE',40,-20));
  assert.deepEqual(read(scan).plans,[]);
  scan.shapes.pop();
  scan.texts.push({handle:'D1',layer:'SYM',text:'2층 평면도',position:[-16,6]});
  assert.deepEqual(read(scan).plans.map(p=>p.floor),[1]);
});
