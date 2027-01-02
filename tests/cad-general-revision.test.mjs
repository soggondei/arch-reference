import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';

const hook=registerHooks({resolve:(s,c,n)=>n(/^\.\/(cad-general|cad-lisp-sync|cad-change-revision|cad-union)$/.test(s)?s+'.ts':s,c)});
const {generalRevision,generalRevisionCsv,readGeneralRevision,StaleGeneralReport}=await import('../lib/cad-general-revision.ts');
const {readGeneral}=await import('../lib/cad-general.ts');
hook.deregister();

function room(name,x=0,y=0,w=1000,h=1000){
  return {name,area:w*h/1e6,ring:[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]};
}
const report=(name,rooms=[],openings=[])=>({name,rooms,openings,warnings:[],token:'990',handle:'123',readAt:'2027-01-01T00:00:00Z'});

test('일반 개정 · 유일한 정규화 실명만 연결하고 추가·삭제와 면적 증감을 구분',()=>{
  const a=report('설계_06F_원안.dwg',[room('Ａ   room'),room('홀'),room('창고'),room('창고')]);
  const b=report('설계_6층_수정.dwg',[room('a ROOM',0,0,2000),room('창고'),room('복도')]);
  const diff=generalRevision(a,b);
  assert.equal(diff.floor,'6층 (파일명 기준)');
  assert.deepEqual(diff.rooms,[
    ['a ROOM','면적 증가',1,2,1],
    ['홀','삭제',1,'',-1],
    ['창고','중복 보류','2실','1실','보류'],
    ['복도','추가','',1,1]
  ]);
  assert.equal(diff.held,1);
  assert.ok(!generalRevisionCsv(diff).includes('ΔX'));
});

test('일반 개정 · WCS 확인 시에만 순서와 방향에 무관하게 동일·평행 이동·경계 변경 대조',()=>{
  const a=report('원본.dwg',[room('A',2e8,3e8),room('B'),room('C')]);
  const b=report('개정.dwg',[room('A',2e8+120,3e8-200),room('B'),room('C',0,0,2000,500)]);
  b.rooms[0].ring.reverse();
  b.rooms[1].ring.push(b.rooms[1].ring.shift());
  const diff=generalRevision(a,b,true);
  assert.equal(diff.floor,'층 미확인');
  assert.deepEqual(diff.rooms.map(row=>row.slice(5)),[[120,-200,'평행 이동'],[0,0,'동일'],[500,-250,'경계 변경']]);
  assert.ok(generalRevisionCsv(diff).includes('ΔX(mm)'));
});

test('일반 개정 · 창·문 수량과 폭 비교, 미상은 보류하며 도면별 주의사항과 안전한 CSV 제공',()=>{
  const a=report('원본.dwg',[room('=1+2')],[{kind:'door',width:900},{kind:'window',width:1200}]);
  const b=report('개정.dwg',[],[{kind:'door',width:0},{kind:'window',width:850},{kind:'window',width:800},{kind:'unknown',width:100}]);
  b.warnings.push('수량 불완전');
  const diff=generalRevision(a,b);
  assert.deepEqual(diff.openings,[['창',1,2,1,'1200','800 / 850',450],['문',1,1,0,'900','미상','보류']]);
  const csv=generalRevisionCsv(diff);
  assert.ok(csv.includes('"\'=1+2"'));
  assert.match(csv,/현재 도면 · 수량 불완전/);
  assert.equal(generalRevision(a,report('B.dwg')).openings[0][6],'보류');
});

test('일반 개정 · 동일 도면, 불일치 층, 다중 층은 연결하지 않음',()=>{
  assert.throws(()=>generalRevision(report('A.dwg'),report('a.DWG')),/다른 기준/);
  assert.throws(()=>generalRevision(report('A_B1F.dwg'),report('B_1층.dwg')),/같은 층/);
  assert.throws(()=>generalRevision(report('A_1층_2층.dwg'),report('B_2층.dwg')),/같은 층/);
  assert.equal(generalRevision(report('A_B1F.dwg'),report('B_지하1층.dwg')).floor,'지하1층 (파일명 기준)');
});

function scan(name){
  const rect={type:'polyline',area:1e6,bounds:[0,0,1000,1000],ring:room('A').ring};
  return {name,scope:'model',units:4,total:7,failed:0,omitted:0,openPathSkipped:0,openPaths:[],skippedOpen:0,readAt:'2027-01-01T00:00:00Z',
    texts:[{handle:'1',layer:'실명',text:'OFFICE',position:[500,500]},
      ...['LV611|1|500|1|0|0|0|0|0','LV611L|room|실명|1','LV611L|boundary|ROOM|1','LV611R|1|closed|1|2']
        .map((text,i)=>({text,layer:'LV611-SYNC',handle:'F'+i}))],
    shapes:[{...rect,layer:'LV611-TRACE-BOUNDARY',handle:'2'},{...rect,layer:'ROOM',handle:'3'}]};
}

test('일반 개정 · 순서대로 두 모형 재조회, 시각만 달라진 경우 허용, 바뀐 결과와 중단된 조회 차단',async()=>{
  const signal=new AbortController().signal,report=readGeneral(scan('B.dwg')),names=[];
  const run=(scan,abort=signal)=>readGeneralRevision('A.dwg',report,false,scan,abort,()=>{});
  const diff=await run(async(name,scope,signalIn)=>{
    assert.equal(scope,'model');
    assert.equal(signalIn,signal);
    names.push(name);
    return {...scan(name),readAt:'2027-01-02T00:00:00Z'};
  });
  assert.deepEqual(names,['A.dwg','B.dwg']);
  assert.deepEqual(diff.rooms,[['OFFICE','면적 동일',1,1,0]]);
  await assert.rejects(run(async name=>{
    const s=scan(name);
    if(name===report.name)s.texts[0].text='OFFICE2';
    return s;
  }),StaleGeneralReport);
  await assert.rejects(run(async name=>{
    const s=scan(name);
    if(name===report.name)s.texts.pop();
    return s;
  }),StaleGeneralReport);
  await assert.rejects(run(()=>assert.fail(),AbortSignal.abort()),{name:'AbortError'});
});
