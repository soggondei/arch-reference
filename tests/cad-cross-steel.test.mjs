import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';

const hook=registerHooks({resolve:(s,c,n)=>n(/^\.\/cad-cross-/.test(s)?s+'.ts':s,c)});
const {crossSteel}=await import('../lib/cad-cross-steel.ts');
const {labelsOf}=await import('../lib/cad-cross-multilevel.ts');
const {compareFacts}=await import('../lib/cad-cross-engine.ts');
hook.deregister();

function frame(sheet,title,{dx=0,dy=0,origin=true}={}){
  const scan={name:sheet+'.dwg',units:4,texts:[],shapes:[]};
  let index=0;
  const handle=()=>(++index).toString(16).toUpperCase();
  function text(x,y,text){
    scan.texts.push({layer:'설명',position:[x+dx,y+dy],text,handle:handle()});
  }
  function grid(x,y,id){
    text(x,y,id);
    x+=dx;y+=dy;
    scan.shapes.push({handle:handle(),layer:'GRID',type:'circle',bounds:[x-140,y-140,x+140,y+140]});
  }
  function rect(x,y,w,h,layer){
    const a=x+dx-w/2,b=y+dy-h/2;
    scan.shapes.push({type:'polyline',layer,area:w*h,bounds:[a,b,a+w,b+h],handle:handle(),
      ring:[[a,b],[a+w,b],[a+w,b+h],[a,b+h]]});
  }
  text(20000,10900,'지상 8층 증축');
  text(20000,10000,sheet);
  text(0,10000,title);
  if(origin)text(200,9600,'좌표 원점은 A축 · 1축 교점');
  return {text,grid,rect,read:()=>crossSteel(scan,labelsOf(scan))};
}
function plan({offset=0,ambiguous=false,...opts}={}){
  const {text,grid,rect,read}=frame('S-810','8층 평면 | 철골 배치',opts);
  grid(2000,8500,'1');grid(6400,8500,'2');
  if(ambiguous)text(6410,8500,'3');
  grid(1000,1000,'A');grid(1000,6500,'B');
  rect(6400+offset,3600,240,180,'신설기둥');
  text(6600+offset,3600,"C4' 이동");
  rect(6400,6500,240,180,'기존기둥안');
  text(6600,6500,'C4');
  rect(7800,2200,220,240,'기둥');
  text(7900,2200,'C5 종전');
  text(7000,7700,'2축 G7 □320×320×10 / H320×320×12×18');
  return read();
}
function section(reverse=false){
  const {text,grid,rect,read}=frame('S-820','종단면 | 골조 절단');
  grid(3000,8300,reverse?'B':'A');grid(8500,8300,reverse?'A':'B');
  text(100,9000,'2축 X=4,400 · 시선 '+(reverse?'+':'-')+'X · 2축 G7 배치');
  const center=reverse?5900:5600;
  rect(center,3600,180,3800,'기둥');text(center+180,3600,'C4′');
  rect(5750,5660,5500,320,'지붕보');
  return read();
}
function detail({origin=true,plate=true}={}){
  const {text,rect,read}=frame('S-830','C4′ 주각 | 접합부',{origin});
  text(7000,7800,'X 4,400 / Y 2,600');
  if(plate)rect(7000,4500,560,560,'주각판');
  rect(7000,4500,240,180,'주각기둥');
  rect(11500,4000,210,180,'주각기둥');
  return read();
}
const values=(facts,member)=>Object.fromEntries(facts.filter(f=>f.member===member).map(f=>[f.metric,f.mm]));

test('철골 대조 · 시트 이동에 무관한 축선과 기둥 중심, 종전 및 철거 대상 제외',()=>{
  const facts=plan({dx:152000,dy:-63000});
  assert.deepEqual(values(facts,'1-2'),{간격:4400});
  assert.deepEqual(values(facts,'A-B'),{간격:5500});
  assert.deepEqual(values(facts,'C4′'),{X:4400,Y:2600,폭:240,두께:180});
  assert.deepEqual(values(facts,'G7'),{X:4400,높이:320,폭:320});
  assert.ok(facts.every(f=>f.floor==='8F'&&f.view==='평면'&&f.member!=='C4'&&f.member!=='C5'));
  assert.deepEqual(plan({ambiguous:true}),[]);
});
test('철골 대조 · 단면 절단축과 반대 투영 방향, 보 춤 및 주각판 내부 단면',()=>{
  for(const swap of [true,false]){
    const facts=section(swap);
    assert.deepEqual(values(facts,'C4′'),{X:4400,Y:2600,두께:180});
    assert.deepEqual(values(facts,'G7'),{X:4400,높이:320});
    assert.equal(values(facts,'A-B').간격,5500);
  }
  assert.deepEqual(values(detail(),'C4′'),{X:4400,Y:2600,폭:240,두께:180});
  assert.deepEqual(values(detail({plate:false}),'C4′'),{X:4400,Y:2600});
  assert.ok(detail({origin:false}).filter(f=>f.metric==='X'||f.metric==='Y').every(f=>f.hold));
});
test('철골 대조 · 평면 기둥 중심만 이동하면 단면·주각 상세와의 X좌표 차이만 검출',()=>{
  for(const offset of [0,85]){
    const rows=compareFacts([...plan({offset}),...section(),...detail()],3);
    const columns=rows.filter(r=>r.category==='기둥');
    assert.equal(columns.length,4);
    assert.ok(columns.every(r=>r.status===(r.metric==='X'&&offset?'불일치':'일치')));
    const x=columns.find(r=>r.metric==='X');
    assert.equal(x.facts.length,3);
    assert.equal(x.delta,offset);
    assert.equal(rows.filter(r=>r.status==='불일치').length,offset?1:0);
  }
});
