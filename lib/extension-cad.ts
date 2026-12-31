import type { CadScan } from './cad-client';
import { cadSchedule, type Schedule } from './cad-schedule';

type Metrics = {gross?:number; far?:number; footprint?:number; above?:number; height?:number};
export type ExtensionPlan = {
  title:string; before:Metrics; after:Metrics; added?:number; lotArea?:number;
  address?:string; use?:string; floor?:number; notes:string[]; warnings:string[];
};
type Cell = {handle:string; text:string; key:string; x:number; y:number};
const only = <T,>(items:T[])=>items.length===1?items[0]:undefined;
const source = (c:Cell)=>'#'+c.handle+' '+c.text;
const equal = (a:number,b:number)=>Math.abs(a-b)<0.000001;
const metrics = ({gross,far,footprint}:Schedule):Metrics=>({gross,far,footprint});

// The first reference in cadSchedule's gross row identifies its label.
// Pair versions by that same entity, never by array order or similar numbers.
function grossRow(s:Schedule) {
  const row=s.notes.find(n=>n.startsWith('연면적 · #'));
  return row?.split(' · ').slice(1).map(part=>/^#([A-Fa-f0-9]+) /.exec(part)?.[1])??[];
}

// Read only a complete existing + addition = total row, anchored to the
// headers of this particular summary. Never pick a nearby elevation or level.
function dimensions(plan:ExtensionPlan,cells:Cell[],schedule:Schedule) {
  const ids=grossRow(schedule);
  const [label,,total,prior,,delta]=ids.map(id=>cells.find(c=>c.handle===id));
  if(!label||!total||!prior||!delta||!/^(증축|금회증축|증축분)$/.test(delta.key))return;
  const columns=[prior,delta,total];
  const xs=columns.map(c=>c.x).sort((a,b)=>a-b);
  const step=Math.min(xs[1]-xs[0],xs[2]-xs[1]);
  if(!step||columns.some(c=>Math.abs(c.y-total.y)>step*.2))return;
  for(const metric of ['above','height'] as const) {
    const heading=metric==='above'?/^(지상)?층수$/:/^(건축물)?높이$/;
    const unit=metric==='above'?/^(?:지상)?([1-9]\d{0,2})층$/:/^(\d{1,4}(?:\.\d{1,4})?)m$/i;
    const rows=cells.filter(c=>heading.test(c.key)&&c.y<total.y&&Math.abs(c.y-label.y)<step*3&&
      Math.abs(c.x-label.x)<step && c.x<xs[0]);
    if(!rows.length)continue;
    const row=only(rows);
    const values=columns.map(col=>row&&only(cells.filter(c=>Math.abs(c.x-col.x)<step*.38&&Math.abs(c.y-row.y)<step*.09)));
    const [a,b,d]=values.map(c=>c&&Number(unit.exec(c.key)?.[1]));
    if(!row||!a||!b||!d||!equal(a+b,d)){
      plan.warnings.push((metric==='above'?'층수':'높이')+'의 기존·증축·합계 행에서 단위와 합계를 확인하세요.');
      continue;
    }
    plan.before[metric]=a;
    plan.after[metric]=d;
    plan.notes.push([row,...values].map(c=>source(c!)).join(' · '));
  }
}

// Match explicitly labelled site fields on their own row. Filenames and
// stand-alone numbers (drawing dimensions, parking bays, etc.) are not fields.
function parcel(plan:ExtensionPlan,cells:Cell[]) {
  for(const field of ['lotArea','address'] as const){
    const label=field==='lotArea'?/^대지면적$/:/^(대지위치|대지소재지|대지주소)$/;
    const rows=cells.filter(c=>label.test(c.key));
    if(rows.length>1)plan.warnings.push((field==='lotArea'?'대지면적':'대지 위치')+' 표기가 여러 곳입니다. 해당 필지를 확인하세요.');
    const row=only(rows);
    if(!row)continue;
    const [value,next]=cells.filter(c=>c.x>row.x&&Math.abs(c.y-row.y)<(c.x-row.x)*.055)
      .sort((a,b)=>a.x-b.x);
    if(!value||next?.x===value.x)continue;
    if(field==='lotArea'){
      const m=/^(\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(\.\d{1,6})?(?:m\^?2|제곱미터)$/i.exec(value.key);
      const n=m&&Number(m[1].replaceAll(',','')+(m[2]??''));
      if(!n)continue;
      plan.lotArea=n;
    }else{
      if(!/^(?:[가-힣\d.·]+[도시군구읍면] ){0,5}[가-힣\d.·]+[동리가로] (?:산 ?)?[1-9]\d{0,3}(?:-[1-9]\d{0,3})?$/.test(value.text))continue;
      plan.address=value.text;
    }
    plan.notes.push((field==='lotArea'?'대지면적':'대지 위치')+' · '+source(value));
  }
}

function storey(plan:ExtensionPlan,cells:Cell[],schedule:Schedule) {
  // Rows emitted only when cadSchedule has independently checked both
  // subtotals against the summary. Do not infer a floor from total storeys.
  const rows=schedule.notes.filter(n=>/^지[상하]\d+층 · .*증축 /.test(n));
  const single=only(rows);
  const match=single&&/^지상([1-9]\d{0,2})층 · .*증축 [^#]+#([A-Fa-f0-9]+)$/.exec(single);
  if(!match||!schedule.notes.some(n=>n.startsWith('층별 표 대조 #')&&n.endsWith('변경 후 연면적 일치'))){
    if(rows.length>1)plan.warnings.push('증축 면적이 여러 층에 있습니다. 각 층의 면적과 용도를 따로 검토하세요.');
    return;
  }
  const floor=Number(match[1]);
  const {above}=plan.after;
  const before=plan.before.above;
  if(above!==undefined&&(floor>above||(before!==undefined&&(above!==before+1||floor!==above)))){
    plan.warnings.push('층별 증축 행과 건물 층수가 서로 맞지 않습니다.');
    return;
  }
  plan.floor=floor;
  const area=cells.find(c=>c.handle===match[2]);
  const add=only(cells.filter(c=>/^(증축건물|금회증축)$/.test(c.key)));
  if(!area||!add||add.x>=area.x||add.y<=area.y)return;
  const width=area.x-add.x;
  const heading=only(cells.filter(c=>c.key==='용도'&&Math.abs(c.x-add.x)<width*.32&&c.y<add.y&&c.y>area.y));
  if(!heading)return;
  const use=only(cells.filter(c=>Math.abs(c.y-area.y)<width*.09&&Math.abs(c.x-heading.x)<width*.36));
  if(!use||!/^[가-힣][가-힣\d()·, ]{0,38}$/.test(use.text))return;
  plan.use=use.text;
  plan.notes.push('증축층 용도 표기 · '+source(use));
}

/** Browser-only extraction from reviewed schedule candidates. All areas
 * (including far) are square metres. Heights are in metres. */
export function extensionPlans(scan:CadScan):ExtensionPlan[]{
  const schedules=cadSchedule(scan);
  const candidates=schedules.filter(s=>!s.tentative&&s.gross&&s.title.startsWith('도면 기재값 · 변경 후 #'));
  if(!candidates.length)return [];
  const cells:Cell[]=scan.texts.flatMap(t=>{
    if(!t.position)return [];
    const text=t.text.replace(/\s+/g,' ').trim();
    const key=text.normalize('NFKC').replace(/(\d) (?=\d)/g,'$1?').replaceAll(' ','');
    return [{handle:t.handle,text,key,x:t.position[0],y:t.position[1]}];
  });
  return candidates.map(after=>{
    const label=grossRow(after)[0];
    const prior=label&&only(schedules.filter(s=>!s.tentative&&s.gross&&s.title.startsWith('도면 기재값 · 변경 전 #')&&grossRow(s)[0]===label));
    const plan:ExtensionPlan={title:after.title,before:prior?metrics(prior):{},after:metrics(after),
      notes:[...after.notes],warnings:[]};
    if(prior)plan.notes.push(...prior.notes.map(note=>'변경 전 · '+note));
    if(prior&&prior.gross&&after.gross&&after.gross>prior.gross){
      plan.added=Number((after.gross-prior.gross).toFixed(6));
      dimensions(plan,cells,after);
    }else plan.warnings.push('같은 표에서 기존 연면적과 양의 증축분을 함께 확인하지 못했습니다.');
    if(candidates.length===1){
      parcel(plan,cells);
      storey(plan,cells,after);
    }else plan.warnings.push('변경 후 면적표가 여러 개입니다. 대지와 증축층은 해당 도면에서 직접 확인하세요.');
    if(scan.failed)plan.warnings.push('CAD 객체 '+scan.failed+'개를 읽지 못했습니다. 원본 표와 대조하세요.');
    if(scan.omitted)plan.notes.push('빈 문자 또는 읽기 한도 등으로 제외된 객체 '+scan.omitted+'개');
    if(scan.texts.length>=6000||after.notes.some(n=>n.startsWith('면적표 후보가 많아')))
      plan.warnings.push('도면 문자 또는 면적표 후보 수가 한도에 도달했습니다. 해당 표만 다시 읽으세요.');
    return plan;
  });
}
