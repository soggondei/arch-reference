import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readSupport,reviewSupport} from '../lib/cad-support.ts';

// Synthetic drawing in mm with a translated origin, two projection diagrams and a section.
function sample(){
  let h=0;
  const texts=[],shapes=[],openPaths=[],handle=()=>String(++h);
  for(const text of ['A-104','A-105','A-205','A-207','B2′ | X 4200 · Y 3600','A2 | X 4200 · Y 0',
    '기존 옥상 구조 슬래브 상단 GL +15','3·4·5층 벽면 Y3480 / 3720. 폭 240',
    '1·2층 벽면 Y3400 / 3700. 벽 중심 Y3550, 50 mm','3·4·5층 벽면 Y-100 / 100. X',
    '1·2층 같은 위치에는 X4000~4800 창호','압축 / 인발 (kN) B2′ 90 / 12','각 지점 순인발 15 kN',
    '최대 계수압축 N = 90 kN b = 240 mm','기존 T180 슬래브 단독 지지는 제외',
    'BP PL-340×340×22, 4-M22, 중심 260×260','캡 평면 700(X)×540(Y)','표제 불일치'])
    texts.push({handle:handle(),text});
  function rect(layer,x,y,w,d){
    const a=x-w/2,b=y-d/2,c=x+w/2,e=y+d/2;
    shapes.push({handle:handle(),type:'polyline',layer,bounds:[a,b,c,e],area:w*d,ring:[[a,b],[c,b],[c,e],[a,e]]});
  }
  const circle=(layer,x,y,r=25)=>shapes.push({handle:handle(),layer,type:'circle',circle:[x,y,r]});
  const wall=(y,a,b)=>openPaths.push({handle:handle(),layer:'A105-WALL',points:[[b,y],[a,y]]});
  const box=(x,y)=>({x0:x-.075,x1:x+.075,y0:y-.075,y1:y+.075});
  const columns=Array.from({length:8},(_,i)=>{
    const x=2+4.2*Math.floor(i/2),y=1+3.6*(i%2);
    rect(i===2||i===3?'신설기둥':'기타기둥',x*1000,y*1000,150,150);
    return box(x,y);
  });
  for(const x of [0,12000]){
    circle(x?'A105-ALERT':'A105-MARK',x,0);circle('A105-MARK',x,3600);
    for(const y of x?[3400,3700]:[3480,3720])wall(y,x-500,x+500);
  }
  for(const y of [-100,100]){wall(y,-500,500);wall(y,11000,11800);wall(y,12600,13000);}
  const cap='신설받침-예비',rc='기존RC-확인대기';
  rect(cap,0,5000,700,540);rect('신설주각판',0,5000,340,340);rect('신설베이스기둥',0,5000,150,150);
  for(const x of [-130,130])for(const y of [4870,5130])circle('신설앵커-상부',x,y,11);
  rect('그라우트',0,315,340,30);rect('신설주각판',0,341,340,22);rect(cap,0,150,540,300);
  rect(rc,0,-500,240,1000);
  for(const sign of [-1,1]){
    rect(cap,sign*195,-250,150,500);rect(rc,sign*570,-90,600,180);
  }
  const scan={name:'synthetic.dwg',scope:'model',units:4,shapes,texts,openPaths};
  const frame={datum:15,post:columns[3],thickness:.18},src={columns};
  const study={models:[{floors:Array.from({length:5},(_,i)=>({floor:i+1,role:'existing',top:(i+1)*3,bottom:i*3}))}]};
  const p={bottom:15,floor:6,walls:[],stair:box(0,0),entry:{x:0,width:1},door:{x:9,width:.9},room:{y1:3},t:.1};
  const layout={columns:columns.map((v,i)=>i===2?box(6.2,1.6):v),fixtures:[]};
  const review={volume:{slab:.18,lines:[],tops:columns.map(()=>3)},layout,remaining:[]};
  const detail=()=>readSupport(scan,src,frame);
  return {scan,frame,p,review,study,detail,run:(d=detail())=>reviewSupport(p,review,d,study)};
}
test('support ties the offset floor diagrams and plate section to one base',()=>{
  const {detail,run,review}=sample(),d=detail();
  const saved=structuredClone({d,review}),r=run(d);
  assert.deepEqual({d,review},saved);assert.ok(d.refs.length>50);
  assert.deepEqual(d.plate,[.34,.34,.022]);assert.deepEqual(d.grid,[.26,.26,.022]);
  assert.deepEqual(d.cap,[.7,.54,.3,.15,.5,.03]);assert.equal(d.mismatch,true);
  assert.deepEqual(r.offsets,[.05,.05,0,0,0]);assert.deepEqual(r.margins[0],[.125,.025]);
  assert.deepEqual(r.support.walls[4],[5.85,4.48,-3,6.55,4.72,0]);
  assert.deepEqual([r.anchorOutside,r.moment,r.shift,r.span,r.originalSpan],[.01,4.5,.6,3,3.6]);
  assert.deepEqual(r.bearing[0],{length:.3,upper:1.25,lowerMax:2,lowerMin:0});
  assert.deepEqual(r.blocked,[]);assert.equal(r.proposals.length,2);
  assert.ok(r.holds.some(s=>s.includes('다른 현장')));assert.ok(r.holds.some(s=>s.includes('창호')));
  assert.ok(r.holds.some(s=>s.includes('다시 산정')));
});
test('partial scans, different grids, malformed details and contradictory notes fail closed',()=>{
  for(const change of [
    s=>s.scan.units=6,s=>s.scan.failed=1,s=>s.scan.openPathSkipped=1,s=>s.scan.scope='selection',
    s=>s.frame.datum+=.5,s=>s.scan.openPaths.pop(),s=>s.scan.texts.shift(),
    s=>s.scan.texts[10].text='1·2층 같은 위치에는 X4300~4700 창호',
    s=>s.scan.shapes.find(v=>v.layer==='신설앵커-상부').circle[1]++,
    s=>s.scan.shapes[0].area--,s=>s.scan.texts[15].text=s.scan.texts[15].text.replace('340','345'),
    s=>s.scan.texts.push({text:'B2′ | X 4200 · Y 3800',handle:'dupe'}),
    s=>s.scan.shapes.pop(),s=>s.scan.texts[13].text='최대 계수압축 N = 91 kN b = 240 mm'
  ]){const s=sample();change(s);assert.throws(s.detail,/하부벽/,String(change));}
});
test('blocks incomplete transfers and cap obstructions before creating drawings',()=>{
  for(const change of [
    s=>s.review.remaining.push({}),s=>s.review.layout.fixtures.push(s.frame.post),
    s=>s.p.walls.push(s.frame.post),s=>s.review.volume.tops[3]=.3,
    s=>Object.assign(s.review.volume,{lines:[[[6,4.5,.1],[7,4.5,.1]]],diameters:[.1]})
  ]){const s=sample();change(s);assert.ok(s.run().blocked.length,String(change));}
  const s=sample(),r=s.run({...s.detail(),lower:[4.3,4.6]});
  assert.ok(r.blocked.length>=2);assert.equal(r.bearing[0].lowerMax,null);
  s.study.models[0].floors[1].top-=.2;assert.throws(()=>s.run(),/층별/);
});
