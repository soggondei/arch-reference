import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const hooks=registerHooks({resolve:(s,c,n)=>n(s==='./cad-cross-multilevel'?s+'.ts':s,c)});
const {titleFields}=await import('../lib/cad-title-fields.ts');
hooks.deregister();

const today='2026-08-01';
function drawing(){
  const data={name:'예시 프로젝트_건축.dwg',units:4,texts:[],shapes:[],openPaths:[]};
  let i=0;
  const handle=()=>(++i).toString(16);
  const text=(text,x,y)=>data.texts.push({handle:handle(),text,position:[x,y],layer:'TEXT'});
  const path=(x,y)=>data.openPaths.push({handle:handle(),points:[[x,y],[x+3500,y]],layer:'WAL'});
  const sheet=(x,code,title='2층 평면도')=>{
    text(code,x+14000,-6200);
    text(title,x+13000,-5350);
    text(title,x+2300,-4850);
    text('SCALE 1/ 100',x+2300,-5350);
    for(const [name,u,v] of [['X1',x,10000],['X2',x+7200,10000],['Y1',x-4800,0],['Y2',x-4800,5000]]){
      data.shapes.push({handle:handle(),layer:'AXIS',type:'circle',bounds:[u-200,v-200,u+200,v+200]});
      text(name,u,v);
    }
    path(x,300);
  };
  return {data,text,path,sheet};
}

test('한 장에 여러 층이 표시돼도 표제 한 개와 원본 도면번호 위치만 반환한다',()=>{
  const {data,text,sheet}=drawing();
  sheet(-30000,'A-201','1층~2층 평면도');
  sheet(0,'A-202','3층 평면도');
  text('프로젝트명 : 시험동',-17000,-5750);
  text('작성일 2024. 2. 29.',-17000,-5970);
  text('Rev. 4',-17000,-6120);
  text('GL-5000',-25000,-4100);
  const original=structuredClone(data);
  const {sheets:[a,b,...rest],warnings}=titleFields(data,today);
  assert.equal(rest.length,0);
  assert.deepEqual([a.project,a.number,a.title,a.scale,a.date,a.revision],['시험동','A-201','1층~2층 평면도','1:100','2024-02-29','R04']);
  assert.deepEqual([a.x,a.y,a.handle],[-16000,-6200,data.texts[0].handle]);
  assert.ok(a.bounds[0]<-35000&&a.bounds[1]>-4850&&a.bounds[1]<0&&a.bounds[2]>-22600&&a.bounds[3]>10200);
  assert.ok(a.bounds[2]<b.bounds[0]);
  assert.equal(b.number,'A-202');
  assert.equal(b.date,today);
  assert.equal(b.revision,'R00');
  assert.match(warnings.join(' '),/초안/);
  assert.doesNotMatch(warnings.join(' '),/GL-5000/);
  assert.deepEqual(data,original);
});

test('외곽 치수를 하단과 우측에 포함하고 원래 표제란은 제외한다',()=>{
  const {data,sheet}=drawing();
  sheet(0,'A-101');
  const {sheets:[{bounds:[left,bottom,right,top]}]}=titleFields(data,today);
  // The scanner does not always expose dimension objects as paths.
  assert.ok(bottom<=-4200&&bottom>=-4450);
  assert.ok(right>=12500&&right<13000);
  assert.ok((right-left)/100<=392&&(top-bottom)/100<=241);
});

test('파일명과 사본 작성일은 원문이 없을 때만 쓴다',()=>{
  const {data,text,sheet}=drawing();
  sheet(0,'A-101');
  text('2023.02.29',12500,-6000);
  text('2026.04.23 변경도면 참조',13000,-6000);
  text('SCALE 1:20',12000,14800);
  const {sheets:[a],warnings}=titleFields(data,today);
  assert.equal(a.date,today);
  assert.equal(a.project,'예시 프로젝트');
  assert.equal(a.scale,'1:100');
  assert.match(warnings.join(' '),/파일명/);
  data.texts=data.texts.filter(t=>!t.text.includes('SCALE'));
  const unknown=titleFields(data,today);
  assert.equal(unknown.sheets[0].scale,'NTS');
  assert.match(unknown.warnings.join(' '),/NTS/);
});

test('중복 번호와 표제란 내부 상충 축척은 추측하지 않는다',()=>{
  const {data,text,sheet}=drawing();
  sheet(0,'A-201');sheet(32000,'a-201');sheet(64000,'A-202');
  text('축척 1:75',77000,-5800);
  const {sheets,warnings}=titleFields(data,today);
  assert.equal(sheets.length,0);
  assert.match(warnings.join(' '),/중복.*A-201/);
  assert.match(warnings.join(' '),/A-202.*보류/);
});

test('축선만 있는 빈 구역, 목록 표제나 다른 단위는 보류한다',()=>{
  const {data,text,sheet}=drawing();
  sheet(0,'S-102');data.openPaths=[];
  text('A-111',-20000,-30000);text('배치도',-21000,-29000);
  assert.equal(titleFields(data,today).sheets.length,0);
  assert.match(titleFields({...data,units:6},today).warnings.join(' '),/mm/);
});

test('상단 LV LAB 표제와 하단 용지 축척을 같은 열의 도면에 연결한다',()=>{
  const {data,text,path}=drawing();
  for(const [x,id,n] of [[0,'A-601',50],[23000,'A-602',75]]){
    text('LV LAB ARCHITECTS / 시험 프로젝트',x,1100);
    text('상부층 | 계획 평면',x,0);text(id,x+19590,0);
    text('A3 1:'+n+' / mm',x+19590,-12500);
    text('2020.05.14 변경 검토본',x,-600);
    path(x+1200,-2300);path(x+1200,-5200);path(x+1200,-8300);
  }
  const result=titleFields(data,today);
  const [left,bottom,right,top]=result.sheets[0].bounds;
  assert.ok((right-left)/50<=392&&(top-bottom)/50<=241);
  assert.deepEqual(result.sheets.map(s=>[s.project,s.number,s.title,s.scale,s.date]),[
    ['시험 프로젝트','A-601','상부층 · 계획 평면','1:50',today],
    ['시험 프로젝트','A-602','상부층 · 계획 평면','1:75',today],
  ]);
  data.texts=data.texts.filter(t=>!t.text.includes('1:75'));
  assert.deepEqual(titleFields(data,today).sheets.map(s=>s.number),['A-601']);
});
