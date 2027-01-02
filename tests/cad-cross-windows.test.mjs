import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';

const hook=registerHooks({resolve:(s,c,n)=>n(/^\.\/cad-cross-(?:types|multilevel)$/.test(s)?s+'.ts':s,c)});
const {crossWindows}=await import('../lib/cad-cross-windows.ts');
const {labelsOf}=await import('../lib/cad-cross-multilevel.ts');
const {compareFacts}=await import('../lib/cad-cross-engine.ts');
hook.deregister();

// Different model-space origins must not affect the local coordinates.
// Width and centre differ independently from the position of the structural mark.
function fixture(){
  function page(name,ox,oy){
    const s={name,scope:'model',units:4,texts:[],shapes:[],openPaths:[]};
    const plans=[];
    function label(text,x,y){
      const record={text,layer:'A-TEXT',position:[ox+x,oy+y],handle:(s.texts.length+16).toString(16)};
      s.texts.push(record);
      return record;
    }
    function line(points,layer='A-WALL'){
      const path={handle:(s.openPaths.length+128).toString(16),layer,points:points.map(([x,y])=>[ox+x,oy+y])};
      s.openPaths.push(path);
      return path;
    }
    function opening(a=1200,b=4000,lo=-90,hi=90){
      const left=line([[a,hi],[a,lo]],'A-외벽');
      const right=line([[b,lo],[b,hi]],'WAL');
      for(const y of [lo,hi]){
        line([[a,y],[a-800,y]],'구조-기존RC');
        line([[b+600,y],[b,y]],'벽체');
      }
      return {left,right};
    }
    const plan={floor:'7F',sheet:{code:'A-771'},ox,oy,span:6200,depth:4300};
    return {s,label,line,opening,plans,plan,read:()=>({s,labels:labelsOf(s),plans})};
  }
  const ref=page('대조.dwg',121000,25000),body=page('측정.dwg',-32000,345000);
  const tags={
    x0:ref.label('X0',0,5400),axis:ref.label('X2500',2500,5400),span:ref.label('X6200',6200,5400),
    y0:ref.label('Y0',-600,0),depth:ref.label('Y4300',-600,4300),
    sheet:ref.label('S-590',6000,5750),range:ref.label('창호 구간 2,800 | X1,200~4,000',1200,-600),
    mark:ref.label('D8′ | X2500 · Y0',2000,-1100),
    context:ref.label('7·8층 기준 X 1200-4000 창호',2010,-1550)
  };
  ref.opening();
  body.plans.push(body.plan);
  const run=()=>crossWindows([body.read(),ref.read()]);
  const measured=()=>run().filter(f=>f.file===body.s.name);
  return {ref,body,tags,run,measured};
}

test('calibrated window interval matches two plans by floor with traceable jamb handles',()=>{
  const {body,run,measured}=fixture();
  const {left,right}=body.opening();
  body.plans.push({...body.plan,sheet:{code:'A-881'},floor:'8F'});
  const list=run();
  assert.equal(list.length,8);
  assert.ok(list.every(f=>f.category==='창호'&&f.view==='평면'&&f.member==='D8′ 하부 개구'&&!f.hold));
  assert.deepEqual(measured().map(f=>[f.sheet,f.floor,f.metric,f.mm]),[
    ['A-771','7F','폭',2800],['A-771','7F','X',2600],['A-881','8F','폭',2800],['A-881','8F','X',2600],
  ]);
  assert.ok(measured().every(f=>f.handle===left.handle+' / '+right.handle));
  assert.ok(compareFacts(list,3).every(r=>r.status==='일치'&&r.delta===0));
});

test('compact support inscription retains only the primed support ID',()=>{
  const {body,tags,run}=fixture();
  body.opening();
  tags.mark.text="D8'|X2500·Y0";
  const list=run();
  assert.equal(list.length,6);
  assert.ok(list.every(f=>f.member==='D8′ 하부 개구'&&!f.hold));
});

test('malformed separators and partial numeric matches do not manufacture window dimensions',()=>{
  for(const [key,text] of [
    ['range','창호 구간 2,,800 | X1,200~4,000'],
    ['range','창호 구간 2,800 | X12,00~4,000'],
    ['range','창호 구간 2,800 | X1,200~4,000.5'],
    ['context','7층 기준 X1,,200~4,000 창호'],
    ['context','7층 기준 X1,200~40,00 창호'],
  ]){
    const {body,tags,run}=fixture();
    body.opening();
    tags[key].text=text;
    assert.deepEqual(run(),[],text);
  }
});

test('zero floors, duplicated floor IDs and negated window annotations are excluded',()=>{
  for(const text of ['0층 기준 X1200~4000 창호','7·7층 기준 X1200~4000 창호','7층 기준 X1200~4000 창호 아님']){
    const {body,tags,run}=fixture();
    body.opening();
    tags.context.text=text;
    assert.deepEqual(run(),[],text);
  }
});

test('translated and widened openings change independent values, with unmatched floor held',()=>{
  for(const [a,b,width,centre] of [[1300,4100,0,100],[1100,4100,200,0],[1300,4200,100,150]]){
    const {body,run}=fixture();
    body.opening(a,b);
    const rows=compareFacts(run(),3);
    assert.equal(rows.length,4);
    for(const [metric,delta] of [['폭',width],['X',centre]]){
      const row=rows.find(r=>r.floor==='7F'&&r.metric===metric);
      assert.equal(row.status,delta?'불일치':'일치');
      assert.equal(row.delta,delta);
      assert.equal(rows.find(r=>r.floor==='8F'&&r.metric===metric).status,'보류');
    }
  }
});

test('wall breaks require matching reference axes, sheet, mark, span and floor annotation',()=>{
  for(const key of ['x0','axis','span','y0','depth','sheet','range','mark','context']){
    const {body,tags,run}=fixture();
    body.opening();
    tags[key].text='';
    assert.deepEqual(run(),[],key);
  }
  for(const change of [
    ({axis})=>{axis.position[0]+=3;},
    ({depth})=>{depth.position[1]-=3;},
    ({range})=>{range.text='창호 구간 5300 | X1200~6500';},
    ({mark})=>{mark.text='D8′ | X6200 · Y0';},
    ({context})=>{context.text='7층 X1200~4100 창호';},
    ({context})=>{context.position[0]+=900;},
  ]){
    const {body,tags,run}=fixture();
    change(tags);
    body.opening();
    assert.deepEqual(run(),[]);
  }
});

test('ambiguous or excessive reference marks never provide a trusted origin',()=>{
  for(const repeat of [1,40]){
    const {ref,body,run}=fixture();
    for(let n=0;n<repeat;n++)ref.label('X0',-n*100,5400);
    body.opening();
    assert.deepEqual(run(),[]);
  }
});

test('reference text and both reference jambs must agree before examining a plan',()=>{
  for(const change of [
    ({tags})=>{tags.range.text='창호 구간 2,900 | X1200~4000';},
    ({ref})=>{ref.s.openPaths.shift();},
    ({ref})=>{ref.s.openPaths=[];ref.opening(1220,4020);},
    ({ref})=>{ref.line([[500,0],[4400,0]]);},
  ]){
    const f=fixture();
    f.body.opening();
    change(f);
    const rows=f.run();
    assert.equal(rows.length,4);
    assert.ok(rows.every(r=>r.file===f.ref.s.name&&r.hold));
    assert.ok(compareFacts(rows,3).every(r=>r.status==='보류'));
  }
});

test('plan floor, axis spans and physical limits must match the reference',()=>{
  for(const values of [{floor:'9F'},{span:6300},{depth:4200},{oy:344980}]){
    const {body,measured}=fixture();
    body.opening();
    Object.assign(body.plan,values);
    assert.deepEqual(measured(),[]);
  }
  for(const bounds of [[-100,3500],[2000,6500],[2450,2550],[1200,2400],[2600,4000]]){
    const {body,measured}=fixture();
    body.opening(...bounds);
    assert.deepEqual(measured(),[]);
  }
});

test('both jambs and all four abutting wall segments are required, regardless of path order',()=>{
  for(let i=0;i<6;i++){
    const {body,measured}=fixture();
    body.opening();
    body.s.openPaths.splice(i,1);
    assert.deepEqual(measured(),[],String(i));
  }
  for(const change of [
    b=>{b.s.openPaths[0].layer='A-WALLPAPER';},
    b=>{b.s.openPaths[1].points[0][1]-=4;},
    b=>{b.s.openPaths[1].points[0][0]+=2;},
    b=>{b.line([[1200,-90],[1200,90]]);},
    b=>{b.line([[1800,40],[2500,40]]);},
  ]){
    const {body,measured}=fixture();
    body.opening();
    change(body);
    assert.deepEqual(measured(),[]);
  }
  const {body,measured}=fixture();
  body.opening();
  body.line([[1800,0],[2500,0]],'A-DIM');
  body.line([[2000,600],[2300,600]]);
  body.s.openPaths.reverse();
  assert.equal(measured().length,2);
});
