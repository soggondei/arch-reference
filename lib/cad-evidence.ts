import type {CadScan} from './cad-client';
import type {Frame65} from './cad-volume';
import type {SupportDetail,SupportResult} from './cad-support';
import type {EvidenceCheck} from './cad-evidence-text';

type Texts=CadScan['texts'];
export type EvidencePayload={flags:number[];axis:number[];forces:number[];reserve:number[];prior:number[]};
export type Register={address:string;axis:number[];forces:number[];notes:string[];refs:string[];
  bearing:number[];beam:number[];uplift:number[];revision:string;memberNote?:string};
export type Previous={name:string;values:number[];refs:string[]};
const round=(v:number)=>Number(v.toFixed(6));
function failure(label:string):never{throw new Error(label+' 근거가 없거나 일치하지 않습니다. 구조도·주각 상세의 해당 표와 좌표를 확인하세요.');}
function pick<T>(a:T[],label:string){if(a.length!==1)failure(label);return a[0];}
const lot=/([가-힣]+(?:동\d*가?|리|가))\s+(\d+)\s*-\s*(\d+)(?!\d)/;
function title(rows:Texts){
  const a=rows.filter(t=>/LV\s*LAB\s*ARCHITECTS/i.test(t.text)).map(t=>lot.exec(t.text)?.slice(1));
  if(!a.length||a.some(v=>!v))failure('현장 표제');
  return pick([...new Set(a.map(q=>q![0]+' '+q![1]+'-'+q![2]))],'지번');
}

// A-204 table cells have no intrinsic row order in CAD. Match aligned column
// headers and row labels by coordinates and require the load cases as drawn.
export function readRegister(frame:Frame65,detail:SupportDetail,base:Texts):Register{
  const lines=frame.notes;
  if(!lines?.length||!base.length)failure('이설 전후 도면');
  const address=title(lines);
  if(title(base)!==address)failure('두 도면의 현장명');
  const refs:string[]=[];
  function get(rows:Texts,rx:RegExp,label:string){
    const cell=pick(rows.filter(t=>rx.test(t.text.replace(/,/g,'').trim())),label);
    refs.push((rows===base?'하부':'이설')+' #'+cell.handle);
    return cell;
  }
  function nums(rows:Texts,rx:RegExp,label:string){
    const v=rx.exec(get(rows,rx,label).text.replace(/,/g,'').trim())!.slice(1).map(Number);
    if(!v.every(q=>Number.isFinite(q)&&q>0&&q<1e5))failure(label);
    return v;
  }
  get(lines,/^A-204$/,'A-204');
  get(base,/^A-207$/,'A-207');
  const heads=[/^각관\s*\d+T$/,/^H형강$/].map(rx=>get(lines,rx,'A-204 부재 열').position);
  if(!heads[0]||!heads[1]||heads[0][0]>=heads[1][0]||Math.abs(heads[0][1]-heads[1][1])>1)failure('표 머리');
  const pair=(rx:RegExp,label:string)=>{
    const p=get(lines,rx,label).position;
    if(!p||p[0]>=heads[0]![0]||p[1]>=heads[0]![1])failure(label);
    return heads.map(h=>{
      const q=pick(lines.filter(t=>t.position&&Math.abs(t.position[0]-h![0])<1&&Math.abs(t.position[1]-p[1])<1),label);
      const n=Number(q.text.trim());
      if(!/^\d+(\.\d+)?$/.test(q.text.trim())||!(n>0&&n<10000))failure(label);
      refs.push('이설 #'+q.handle);return n;
    });
  };
  const beam=pair(/^B2[′'] 보 반력.*\[1\]$/,'보 반력');
  const bearing=pair(/^B2[′'] 주각 압축.*\[1\]$/,'주각 압축');
  const a=pair(/^A2 인발.*\[2\]$/,'A2 인발');
  const uplift=pair(/^B2[′'] 인발.*\[3\]$/,'B2′ 인발');
  const forces=nums(base,/^A2\s+([\d.]+)\s*\/\s*([\d.]+)$/,'A2 예비력');
  if(Math.abs(Math.max(...bearing)-detail.reference[0])>.011||bearing.some((q,i)=>q<beam[i])||
    Math.abs(Math.max(...uplift)-detail.reference[1])>.101||Math.abs(Math.max(...a)-forces[1])>.051)failure('A-204와 A-207 요구력');
  const [newMM,cant]=nums(lines,/^수평 지점간\s+(\d+)\s*\+\s*내민길이\s+(\d+)\s*mm/,'이설 경간');
  if(Math.abs((newMM+cant)/1000-frame.span)>.0001||Math.abs(detail.post[1]-detail.seat[1]-newMM/1000)>.0001)failure('이설 축');
  const [width]=nums(lines,/프레임 부담폭\s+([\d.]+)\s*m/,'부담폭');
  const [dead]=nums(lines,/수평투영 면하중 D\s+([\d.]+)\s+Lr/,'고정하중');
  const [s1,s2,wind]=nums(lines,/^S\s+([\d.]+)\s*\/\s*([\d.]+)\s*및 W\s+([\d.]+)\s*kPa/,'적설·풍 가정');
  const snow=nums(lines,/^\[1\]\s*1\.2D\s*\+\s*1\.6S\.\s*후경간 S\s*([\d.]+)\s*\+\s*내민부 S\s*([\d.]+)\s*kPa/,'조합 1');
  const patch=nums(lines,/^\[2\]\s*1\.2D\s*\+\s*1\.6S\s*\+\s*0\.5W\.\s*내민부 S\s*([\d.]+)\s*및 후경간 상향 W\s*([\d.]+)\s*kPa/,'조합 2');
  const [suction]=nums(lines,/^\[3\]\s*0\.9D\s*\+\s*W\..*상향 W\s*([\d.]+)\s*kPa/,'조합 3');
  if(suction!==wind)failure('조합 3 풍흡상');
  get(lines,/^지점 A2와 B2[′']에서 수직변위 0.*회전 허용.*연속/,'단순 지지');
  if(snow[0]!==s1||snow[1]!==s2||patch[0]!==s2||patch[1]!==wind||Math.max(width,dead,s1,s2,wind)>30)failure('면하중');
  const rev=base.filter(t=>/^Rev\.?\s*\d+/i.test(t.text.trim()));
  const revision=rev.length===1?rev[0].text.trim().split(/\s*[·/]\s*/)[0]:'';
  return {address,revision,refs,notes:base.map(t=>t.text),bearing,beam,uplift,
    axis:[frame.span,newMM/1000,width,dead,s1,s2,wind],forces:[...forces,...a],
    memberNote:base.find(t=>/MIDAS.*Pu.*Mc.*Vu/.test(t.text))?.text};
}

// Only plain model-space TEXT in an ASCII DXF. Never execute macros, process
// xrefs or accept a folder path. Each required label must occur exactly once.
export function readPrior(name:string,data:string,r:Register):Previous{
  if(!/\.dxf$/i.test(name)||data.length>16000000||data.includes('\0'))failure('텍스트 DXF');
  const rows=data.replace(/^\uFEFF/,'').split(/\r?\n/);
  let inModel=false,done=false;
  const texts:Texts=[];
  for(let i=0;i+1<rows.length;i+=2){
    if(rows[i].trim()!=='0')continue;
    const key=rows[i+1].trim();
    if(key==='SECTION'&&rows[i+2]?.trim()==='2')inModel=rows[i+3]?.trim()==='ENTITIES';
    if(key==='ENDSEC')inModel=false;
    if(key==='EOF'){done=true;break;}
    if(!inModel||key!=='TEXT')continue;
    const entity=new Map<string,string>();
    while(i+3<rows.length&&rows[i+2].trim()!=='0'){
      i+=2;entity.set(rows[i].trim(),rows[i+1].trim());
    }
    const handle=entity.get('5'),text=entity.get('1');
    if(handle&&text&&/^[\da-f]{1,16}$/i.test(handle)&&entity.get('67')!=='1')
      texts.push({handle,text,layer:''});
  }
  if(!done||title(texts)!==r.address)failure('DXF 현장명·끝 표식');
  const refs:string[]=[];
  const find=(rx:RegExp)=>{
    const x=pick(texts.filter(t=>rx.test(t.text)),'S-601');
    refs.push('#'+x.handle);return rx.exec(x.text)!;
  };
  find(/^S-601\s+부재표/);find(/^L\/H 순서.*중력/);
  const location=find(/^(.+?)\s*\/\s*지상 6층 창고/)[1];
  if(lot.exec(location)?.[0].replace(/\s*-\s*/g,'-').replace(/\s+/g,' ')!==r.address||
     +find(/R1 수평경간\s*(\d+)\./)[1]!==Math.round(r.axis[0]*1000))failure('기존 지점');
  const values=find(/^B측 내부기둥 예비 압축\s*([\d.]+)\s*\/\s*([\d.]+)\s*kN.*기둥 자중.*가새 제외/).slice(1).map(Number);
  if(!values.every(n=>n>0&&n<1e4))failure('이전 압축');
  return {name,values,refs};
}

export type Reaction={step:string;span:number;a:number;b:number;total:number;moment:number};
export type Case={label:string;back:number;outer:number;rows:Reaction[]};
// Vertical, simply supported beam with a continuous overhang. Loads stay at
// fixed world coordinates as either support moves. No scaling of envelopes.
export function reactions(axis:number[],shift:number):Case[]{
  const [old,moved,width,d,s1,s2,w]=axis;
  if(axis.length!==7||!axis.every(x=>x>0&&Number.isFinite(x))||moved>=old||!Number.isFinite(shift)||shift<0||moved-shift<.2)
    failure('반력 비교 지점');
  function group(label:string,q:number,f:number):Case{
    const back=q*width,outer=f*width,p=back*moved,t=outer*(old-moved),total=p+t;
    const moment=p*moved/2+t*(old+moved)/2;
    function at(step:string,x:number,y:number):Reaction{
      const span=y-x,b=(moment-x*total)/span,a=total-b;
      if(!Number.isFinite(a+b)||Math.abs(a+b-total)>1e-7||Math.abs(x*a+y*b-moment)>1e-7)failure('정적 평형');
      return {step,span:round(span),a,b,total,moment};
    }
    return {label,back,outer,rows:[at('이설 전 B2',0,old),at('B2′ 이동',0,moved),at('A2 추가 이동',shift,moved)]};
  }
  return [group('1.2D + 1.6S',1.2*d+1.6*s1,1.2*d+1.6*s2),
    group('1.2D + 1.6S + 0.5W',1.2*d-.5*w,1.2*d+1.6*s2),
    group('0.9D + W',.9*d-w,.9*d-w)];
}
export function comparePlan(r:Register,s:SupportResult){
  if(Math.abs(s.originalSpan-r.axis[1])>.0001||Math.abs(s.span+s.shift-s.originalSpan)>.0001)failure('A2 변경 경간');
  const cases=reactions(r.axis,s.shift);
  // A-204 case 2 alone: equilibrium about stationary B2' at unchanged
  // external moment. Does not estimate any other load case or base demand.
  const sensitivity=r.forces.slice(2).map(u=>u*s.originalSpan/s.span);
  return {cases,sensitivity};
}
export function encodeEvidence(r:Register,c:EvidenceCheck,prior?:Previous,reserve:number[]=[]):EvidencePayload{
  const ok=c.matched&&c.pages>0&&!c.incomplete&&!c.revisionMismatch&&!c.siteMismatch&&!c.barMismatch;
  return {flags:[+c.siteMismatch,+c.revisionMismatch,+c.barMismatch,+(c.incomplete||!c.pages),c.pages,+ok],
    axis:r.axis,forces:r.forces,prior:prior?.values??[],reserve:ok?reserve:[]};
}
