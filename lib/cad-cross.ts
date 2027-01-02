import {extractCrossText} from './cad-cross-text';
import {architectural,labelsOf} from './cad-cross-multilevel';
import {crossWindows} from './cad-cross-windows';
import {crossSteel} from './cad-cross-steel';
import {compareFacts,deriveFloorHeights} from './cad-cross-engine';
import {categories,type Fact,type Source,type Report} from './cad-cross-types';
export {parseCrossCsv,crossTemplate,crossCsv} from './cad-cross-engine';

// Local comparison only. A failed file never supplies a zero or a missing dimension.
export function crossReview(scans:Source[],supplement:Fact[]=[],tolerance=3):Report{
  if(scans.length>8||supplement.length>3000)throw new Error('DWG 8개, CSV 3,000행까지 대조할 수 있습니다.');
  const names=scans.map(s=>s.name.toUpperCase());
  if(new Set(names).size!==names.length)throw new Error('중복된 도면 이름을 확인하세요.');
  const warnings:string[]=[],direct:Fact[]=[...supplement],geometric:Fact[]=[];
  const inputs=scans.map(s=>{
    const labels=labelsOf(s);
    if(s.units!==4){
      warnings.push(s.name+' · 모형 mm 단위(INSUNITS 4)를 확인할 수 없어 제외했습니다.');
      return {s,labels:[],plans:[]};
    }
    if(s.failed||s.omitted||s.openPathSkipped)warnings.push(s.name+' · 일부 객체가 누락됐습니다. 인식한 근거만 대조했으므로 도면 전체의 일치 여부는 보류합니다.');
    if(s.scope==='selection')warnings.push(s.name+' · 선택 영역에 한정한 결과입니다.');
    const {facts,plans}=architectural(s,labels);
    const steel=crossSteel(s,labels),tagged=extractCrossText(s);
    direct.push(...tagged);
    geometric.push(...facts,...steel);
    return {s,labels,plans};
  });
  geometric.push(...crossWindows(inputs));
  const facts=[...direct,...deriveFloorHeights(direct),...geometric];
  if(facts.length>30000)throw new Error('한 번에 대조할 수 있는 수치를 초과했습니다. 선택 범위를 줄여 주세요.');
  const rows=compareFacts(facts,tolerance);
  for(const s of scans)if(s.units===4&&!facts.some(v=>v.file===s.name))warnings.push(s.name+' · 층과 도면 종류를 함께 확인할 수 있는 표기·형상을 찾지 못했습니다.');
  if(geometric.some(f=>f.category==='창호')){
    warnings.unshift('하부 개구는 평면 벽선과 검토도 창호 구간을 대조한 후보입니다. 원점·개정과 창호 일람표를 확인하세요. 창틀 제작 치수는 별도입니다.');
    for(const row of rows)if(row.facts.some(f=>f.category==='창호'&&f.note.includes('양쪽 벽선 끝 추정')))
      row.reason+=' · 벽선 기준 추정';
  }
  if(geometric.some(f=>f.note.includes('정렬된 층 표기')))warnings.push('일부 층고는 두 구간 이상에서 GL과 축척을 검산한 뒤 정렬된 층 표기의 세로 간격으로 추정했습니다.');
  const unpaired=categories.filter(c=>!rows.some(r=>r.category===c&&r.status!=='보류'));
  if(unpaired.length)warnings.push(unpaired.join('·')+' 항목은 서로 독립된 비교 근거가 부족합니다.');
  if(scans.length)warnings.push('선택한 자료가 같은 프로젝트와 개정 기준인지 확인하세요. 같은 종류의 도면끼리 비교한 항목은 따로 표시합니다. 형상은 모형 1:1을 전제로 합니다.');
  return {files:[...new Set([...scans.map(s=>s.name),...supplement.map(f=>f.file)])],facts,rows,tolerance,warnings};
}
