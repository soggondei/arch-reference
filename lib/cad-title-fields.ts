import type {CadScan} from './cad-client';
import {architectural,labelsOf,nearest,type Layout} from './cad-cross-multilevel';

type Box=[number,number,number,number];
type Label=ReturnType<typeof labelsOf>[number];
type PlanMark=Pick<Layout,'ox'|'oy'>&{sheet:{label:Label;title:Label}};
export type TitleFields={
  number:string;title:string;project:string;scale:string;date:string;revision:string;
  handle:string;x:number;y:number;bounds:Box;basis:string;
};
type Candidate={title:Label;bounds:Box;zone:Label[];source:string;section?:boolean};
type Geometry={handle:string;b:Box;circle?:boolean};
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
    if(b)out.push({handle:shape.handle,b,circle:shape.type==='circle'});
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
function planCandidate(plan:PlanMark,handles:Set<string>,geo:Geometry[],labels:Label[]):Candidate|undefined{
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

// A PIT plan may omit intermediate grid lines. Use only the visible bubbles
// for the crop. No missing span or occupied floor is inferred from the gaps.
function pitCandidate(label:Label,geo:Geometry[],labels:Label[]):Candidate|undefined{
  const {x,y}=label;
  const title=nearest(labels.filter(t=>/^(?:P\.?I\.?T\.?|피트)\s*(?:층\s*)?평면도$/i.test(t.text)),
    t=>Math.hypot(t.x-x,t.y-y),4500);
  if(!title)return;
  const neighbor=Math.max(x-60000,...labels.filter(t=>sheetId.test(t.text)&&t.x<x&&Math.abs(t.y-y)<3000).map(t=>t.x));
  const above=Math.min(y+100000,...labels.filter(t=>sheetId.test(t.text)&&t.y>y&&Math.abs(t.x-x)<3000).map(t=>t.y));
  const caption=labels.filter(t=>t!==title&&t.x>neighbor&&t.x<title.x&&t.text===title.text&&Math.abs(t.y-y)<4500);
  if(caption.length!==1)return;
  const parts=labels.filter(t=>t.x>neighbor&&t.x<x&&t.y>y&&/^(?:[XY]\s*)?\d{1,2}$|^[XY]$/i.test(t.text));
  const axes=[];
  for(const {circle,b,handle} of geo){
    if(!circle||b[0]<neighbor||b[2]>x||b[1]<y||b[3]>above)continue;
    const u=(b[0]+b[2])/2,v=(b[1]+b[3])/2,r=(b[2]-b[0])/2;
    if(r<40||r>1200)continue;
    const values=parts.filter(t=>Math.hypot(t.x-u,t.y-v)<=r*1.1);
    const m=/^([XY])([1-9]\d?)$/i.exec(values.sort((a,b)=>a.x-b.x).map(t=>t.text).join('').replace(/ /g,''));
    if(m)axes.push({axis:m[1].toUpperCase(),id:+m[2],u,v,r,handle});
  }
  const xs=axes.filter(a=>a.axis==='X').sort((a,b)=>a.u-b.u);
  const ys=axes.filter(a=>a.axis==='Y').sort((a,b)=>a.v-b.v);
  if(xs.length<2||ys.length<2||xs[0].id!==1||ys[0].id!==1)return;
  const r=xs[0].r;
  if(axes.some(a=>Math.abs(a.r-r)>.2*r)||
    xs.some((a,i)=>Math.abs(a.v-xs[0].v)>r||i>0&&a.id<=xs[i-1].id)||
    ys.some((a,i)=>Math.abs(a.u-ys[0].u)>r||i>0&&a.id<=ys[i-1].id))return;
  const plan=planCandidate({ox:xs[0].u,oy:ys[0].v,sheet:{label,title}},new Set(axes.map(a=>a.handle)),geo,labels);
  if(!plan||!plan.zone.some(t=>/^1:/.test(scaleValue(t.text))))return;
  return {...plan,source:'PIT 표제 2곳·실측 X/Y 축선 범위'};
}

// Vertical sheets carry the number at lower left, with the section to its
// right. Use projected axis bubbles and level evidence, never a plan crop.
function sectionCandidate(label:Label,handles:Set<string>,geo:Geometry[],labels:Label[]):Candidate|undefined{
  const {x,y}=label;
  const titles=labels.filter(t=>/^(?:계단\s*|종|횡|주)?단면도(?:-?\d+)?$/.test(t.text));
  const byNumber=(n:Label)=>nearest(titles,t=>Math.hypot(t.x-n.x,t.y-n.y),4500);
  const title=byNumber(label),grid=geo.filter(g=>handles.has(g.handle));
  if(!title||title.x<x||title.y<=y||grid.length<2)return;
  const radius=(grid[0].b[2]-grid[0].b[0])/2;
  const [,,right,top]=extent(grid.map(g=>g.b.slice(2)));
  if(grid.some(g=>g.b[0]<x||Math.abs(g.b[3]-top)>radius))return;
  const pitch=Math.min(...labels.filter(t=>sheetId.test(t.text)&&t!==label&&Math.abs(t.y-y)<4*radius&&byNumber(t))
    .map(t=>Math.abs(t.x-x)));
  // Omit the former sheet's heavy top and right border. The projected
  // grid bubbles and the outermost dimensions stay inside the plot.
  const end=Number.isFinite(pitch)?x+pitch-9.5*radius:right+Math.max(24*radius,(right-x)*.6);
  if(end<=right+2*radius)return;
  const zone=labels.filter(t=>t.x>=x-2*radius&&t.x<=end&&t.y>=y-radius&&t.y<=y+14*radius);
  const inner=zone.filter(t=>t.y>title.y&&/^(?:SCALE|축척)/i.test(t.text)&&/^1:/.test(scaleValue(t.text)));
  if(inner.length!==1)return;
  const bounds:Box=[x-2*radius,inner[0].y-1.85*radius,end,top+0.5*radius];
  if(bounds[1]<=title.y||bounds[1]>=top||!geo.some(({handle,b})=>!handles.has(handle)&&
    inside(bounds,b[0],b[1])&&inside(bounds,b[2],b[3])&&b[1]>inner[0].y+4*radius&&b[3]<top-2*radius&&b[3]-b[1]>radius))return;
  return {title,bounds,zone,source:'단면도명·층별 레벨·투영 축선·내부 축척',section:true};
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
    const evidence=facts.filter(f=>f.sheet===label.text&&f.view===(plan?'평면':'단면'));
    const axes=new Set(evidence.filter(f=>f.category==='축선').flatMap(f=>f.handle.split(' / ')));
    const candidate=plan?planCandidate(plan,axes,geo,labels):
      evidence.some(f=>f.category==='층고'&&f.metric==='층고')?sectionCandidate(label,axes,geo,labels):
      pitCandidate(label,geo,labels)??headerCandidate(label,geo,labels);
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
    let scale=scales[0]??'NTS';
    if(candidate.section){
      const minimum=Math.max((bounds[2]-bounds[0])/392,(bounds[3]-bounds[1])/241);
      if(+scale.slice(2)<minimum){
        const fit=[150,200].find(n=>n>=minimum);
        if(!fit){skipped.add(number);continue;}
        scale='1:'+fit;
        warnings.push(number+' 원도 축척은 '+scales[0]+'이며 단면 전체를 가로 A3에 담도록 '+scale+'으로 출력합니다.');
      }
    }
    const scaleBasis=!scales.length?'축척 미확인':scale===scales[0]?'원도 축척':'원도 '+scales[0]+' → A3 '+scale;
    sheets.push({number,title:title.text.replace(/\s*\|\s*/g,' · '),project:names[0]??fileProject(scan.name),scale,
      date:dates[0]??today,revision:revs[0]??'R00',handle:label.handle,x:label.x,y:label.y,bounds,
      basis:[source,names.length?'프로젝트 표기':'파일명',scaleBasis].join(' · ')});
  }
  const conflicts=sheets.filter(a=>sheets.some(b=>a!==b&&a.bounds[0]<b.bounds[2]&&a.bounds[2]>b.bounds[0]&&
    a.bounds[1]<b.bounds[3]&&a.bounds[3]>b.bounds[1]));
  for(const s of conflicts)skipped.add(s.number);
  if(duplicates.size)warnings.push('도면번호 중복으로 보류한 도면은 '+[...duplicates].join(', ')+'입니다.');
  if(skipped.size)warnings.push('독립된 출력 영역을 확인하지 못해 '+[...skipped].join(', ')+' 자동 적용을 보류했습니다.');
  if(!numbers.length)warnings.push('모형 공간에서 도면번호를 찾지 못했습니다.');
  const safe=sheets.filter(s=>!skipped.has(s.number)).sort((a,b)=>a.number.localeCompare(b.number));
  return {sheets:safe,warnings:safe.length?[...warnings,...defaults]:warnings};
}
