import type {CadScan} from './cad-client';
import {architectural,labelsOf,nearest,type Layout} from './cad-cross-multilevel';

type Box=[number,number,number,number];
type Label=ReturnType<typeof labelsOf>[number];
export type TitleFields={
  number:string;title:string;project:string;scale:string;date:string;revision:string;
  handle:string;x:number;y:number;bounds:Box;basis:string;
};
type Candidate={title:Label;bounds:Box;zone:Label[];source:string};
type Geometry={handle:string;b:Box};
const sheetId=/^[A-Z]{1,3}-\d{3,4}[A-Z]?$/i;
const elevation=/^(?:GL|FL|SL|EL)-\d+$/i;
const header=/^LV\s*LAB(?:\s+ARCHITECTS?)?\s*[|/·]\s*(.+)$/i;
const projectName=/^(?:프로젝트명|공사명|사업명|PROJECT(?: NAME)?)\s*(?:[:：=]\s*|\s+)(.+)$/i;
const unique=(values:string[])=>[...new Set(values.filter(Boolean))];
const inside=(box:Box,x:number,y:number)=>x>=box[0]&&y>=box[1]&&x<=box[2]&&y<=box[3];
function extent(points:number[][]):Box{
  const b:Box=[Infinity,Infinity,-Infinity,-Infinity];
  for(const [x,y] of points){
    b[0]=Math.min(x,b[0]);b[1]=Math.min(y,b[1]);
    b[2]=Math.max(x,b[2]);b[3]=Math.max(y,b[3]);
  }
  return b;
}
function geometry(scan:CadScan){
  const out:Geometry[]=[];
  for(const shape of scan.shapes){
    const b=shape.bounds??(shape.ring?.length?extent(shape.ring):undefined);
    if(b)out.push({handle:shape.handle,b});
  }
  for(const path of scan.openPaths??[])if(path.points.length)out.push({handle:path.handle,b:extent(path.points)});
  return out;
}
function fileProject(name:string){
  const stem=name.split(/[\\/]/).at(-1)!.replace(/\.dwg$/i,'').replace(/_+/g,' ').trim();
  return stem.replace(/(?:\s+(?:건축(?:도면)?|사용승인(?:도면)?|실시(?:설계)?도면|(?:기본)?평면도|지[상하]\s*\d+층|\d+층|[A-Z]+-\d{3,4}[A-Z]?|R\d{1,3}))+$/i,'').trim()||stem;
}
function dateValue(raw:string){
  const m=/^(?:(?:작성일(?:자)?|일자|DATE)\s*[:=]?\s*)?((?:19|20)\d\d)\s*[./년-]\s*(\d{1,2})\s*[./월-]\s*(\d{1,2})[일.]?$/i.exec(raw);
  if(!m)return '';
  const date=[m[1],m[2].padStart(2,'0'),m[3].padStart(2,'0')].join('-');
  return Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date?date:'';
}
function scaleValue(raw:string){
  const m=/^(?:(?:축척|SCALE|A[0-5])\s*[:=]?\s*)?(?:1\s*[:/]\s*([1-9]\d{0,3}(?:\.\d{1,3})?)|N\.?\s*T\.?\s*S\.?)(?:\s*\/\s*mm)?$/i.exec(raw);
  return !m?'':m[1]?'1:'+m[1]:'NTS';
}
function revValue(raw:string){
  const m=/^(?:(?:개정(?:번호)?|REV(?:ISION)?\.?(?:\s*NO\.?)?)\s*[:=]?\s*R?|R)(\d{1,3})$/i.exec(raw);
  return m?'R'+m[1].padStart(2,'0'):'';
}
const projectValue=(raw:string)=>header.exec(raw)?.[1]??projectName.exec(raw)?.[1]??'';

// Bound one plan by its own measured X and Y bubble chains. Keep the
// dimension margin inside its title strip and clear of the old captions.
function planCandidate(plan:Layout,handles:Set<string>,geo:Geometry[],labels:Label[]):Candidate|undefined{
  const {ox,oy,sheet:{label,title}}=plan;
  const grid=geo.filter(g=>handles.has(g.handle));
  if(grid.length<4)return;
  const [left,,right,top]=extent(grid.flatMap(({b})=>[b.slice(0,2),b.slice(2)]));
  const maxY=Math.max(...grid.filter(g=>g.b[0]<ox&&g.b[2]<ox).map(g=>g.b[3]));
  if(!(left<ox&&right>ox&&top>maxY&&maxY>oy&&label.x>right&&label.y<oy))return;
  const caption=labels.filter(l=>l.text===title.text&&l.x>=left&&l.x<=label.x+500&&Math.abs(l.y-label.y)<Math.min(5000,(oy-label.y)*.65));
  const edge=Math.max(title.y,label.y,...caption.map(l=>l.y));
  const radius=(grid[0].b[2]-grid[0].b[0])/2;
  // Dimension strings can sit beyond the last grid line even when the CAD
  // scanner omits DIMENSION entities. Leave one bubble diameter above the
  // captions and reserve the final fifth of the right gap for the title.
  const bounds:Box=[left-2*radius,Math.max(edge+2*radius,oy-(top-maxY)*1.12),
    right+Math.min((ox-left)*1.33,(label.x-right)*.8),top+2*radius];
  if(bounds[1]>=oy||!geo.some(({handle,b})=>!handles.has(handle)&&
    inside(bounds,b[0],b[1])&&inside(bounds,b[2],b[3])&&
    b[2]>ox-radius&&b[0]<right&&b[3]>oy-radius&&b[1]<maxY))return;
  const zone=labels.filter(l=>l.x>=left&&l.x<=label.x+1500&&l.y>=label.y-1000&&l.y<=edge+2*radius);
  return {title,bounds,zone,source:'평면도명·도면번호 및 X/Y 축선'};
}

// In an LV LAB header the title is below the project header on the left,
// the number is on the right and the paper/scale label is directly below it.
function headerCandidate(label:Label,geo:Geometry[],labels:Label[]):Candidate|undefined{
  const {x,y}=label;
  const brand=nearest(labels.filter(t=>header.test(t.text)&&t.x<x&&t.y>y&&t.y-y<5000),t=>x-t.x,60000);
  if(!brand)return;
  const width=x-brand.x;
  const title=nearest(labels.filter(t=>!sheetId.test(t.text)&&Math.abs(t.y-y)<width*.012),t=>Math.abs(t.x-brand.x),width*.025);
  if(!title||!/(?:도|평면|층|상세|대조|PLAN|DETAIL|SECTION)/i.test(title.text))return;
  const footer=nearest(labels.filter(t=>Math.abs(t.x-x)<width*.025&&t.y<y-width*.2&&!!scaleValue(t.text)),t=>y-t.y,width*1.5);
  if(!footer)return;
  const bounds:Box=[brand.x-width*.01,footer.y+width*.035,x-width*.01,y-width*.045];
  if(geo.filter(({b})=>inside(bounds,b[0],b[1])&&inside(bounds,b[2],b[3])).length<3)return;
  const zone=labels.filter(t=>t.x>=bounds[0]&&t.x<=x+width*.025&&
    (t.y>=bounds[3]&&t.y<=brand.y+width*.02||Math.abs(t.y-footer.y)<width*.035));
  return {title,bounds,zone,source:'LV LAB 상단 표제·하단 축척'};
}

export function titleFields(scan:CadScan,today:string):{sheets:TitleFields[];warnings:string[]}{
  const warnings:string[]=[],sheets:TitleFields[]=[];
  if(scan.units!==4)return {sheets,warnings:['도면 단위가 mm인지 확인할 수 없어 자동 추출을 보류했습니다.']};
  const labels=labelsOf(scan).filter(t=>!elevation.test(t.text)),geo=geometry(scan);
  const {plans,facts}=architectural(scan,labels);
  const numbers=labels.filter(t=>sheetId.test(t.text));
  const projects=unique(labels.map(t=>projectValue(t.text)));
  const defaults=new Set<string>(),skipped=new Set<string>(),duplicates=new Set<string>();
  for(const label of numbers){
    const number=label.text.toUpperCase();
    if(numbers.some(t=>t!==label&&t.text.toUpperCase()===number)){duplicates.add(number);continue;}
    const plan=plans.find(p=>p.sheet.label.handle===label.handle);
    const axes=new Set(facts.filter(f=>f.sheet===label.text&&f.view==='평면'&&f.category==='축선').flatMap(f=>f.handle.split(' / ')));
    const candidate=plan?planCandidate(plan,axes,geo,labels):headerCandidate(label,geo,labels);
    if(!candidate||numbers.some(t=>inside(candidate.bounds,t.x,t.y))){skipped.add(number);continue;}
    const {title,bounds,zone,source}=candidate;
    const values=(fn:(raw:string)=>string)=>unique(zone.map(t=>fn(t.text)));
    const local=values(projectValue),dates=values(dateValue),scales=values(scaleValue),revs=values(revValue);
    const names=local.length?local:projects;
    if([names,dates,scales,revs].some(a=>a.length>1)){
      warnings.push(number+' 표제 정보가 서로 달라 자동 적용을 보류했습니다.');
      continue;
    }
    if(!names.length)defaults.add('프로젝트명은 파일명에서 추출했습니다.');
    if(!dates.length)defaults.add('작성일이 없어 사본 작성일을 적용했습니다.');
    if(!revs.length)defaults.add('개정번호가 없어 초안용 R00을 적용했습니다.');
    if(!scales.length)warnings.push(number+' 축척이 없어 NTS로 표시합니다. 출력 전에 확인하세요.');
    sheets.push({number,title:title.text.replace(/\s*\|\s*/g,' · '),project:names[0]??fileProject(scan.name),scale:scales[0]??'NTS',
      date:dates[0]??today,revision:revs[0]??'R00',handle:label.handle,x:label.x,y:label.y,bounds,
      basis:[source,names.length?'프로젝트 표기':'파일명',scales.length?'원도 축척':'축척 미확인'].join(' · ')});
  }
  const conflicts=sheets.filter(a=>sheets.some(b=>a!==b&&a.bounds[0]<b.bounds[2]&&a.bounds[2]>b.bounds[0]&&
    a.bounds[1]<b.bounds[3]&&a.bounds[3]>b.bounds[1]));
  for(const s of conflicts)skipped.add(s.number);
  if(duplicates.size)warnings.push('도면번호 중복으로 보류한 도면은 '+[...duplicates].join(', ')+'입니다.');
  if(skipped.size)warnings.push('독립된 평면 영역을 확인하지 못해 '+[...skipped].join(', ')+' 자동 적용을 보류했습니다.');
  if(!numbers.length)warnings.push('모형 공간에서 도면번호를 찾지 못했습니다.');
  const safe=sheets.filter(s=>!skipped.has(s.number)).sort((a,b)=>a.number.localeCompare(b.number));
  return {sheets:safe,warnings:safe.length?[...warnings,...defaults]:warnings};
}
