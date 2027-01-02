import type {Layout} from './cad-coordinate';
import type {EvidencePayload} from './cad-evidence';
import type {Support} from './cad-support';

type Axes=[number,number,number,number,number];
export type ColumnLinkInfo={plan:'A'|'B';axes:Axes;shiftA:number;shiftB:number;span:number;holds:string[]};
export type ColumnLinkPayload={mode:'review'|'approved';revision:string;approval:string;axes:Axes};

const mm=(v:number)=>Number((1000*v).toFixed(3));
const issue=():never=>{throw new Error('평면과 구조자료의 지점 좌표·경간을 대조할 수 없습니다. 06-7을 다시 확인하세요.');};
const close=(a:number,b:number)=>Math.abs(a-b)<.025;

// The support reader reports the old A2 seat. The structural register gives
// both B distances relative to that seat, never relative to a shifted A2.
export function columnLink(plan:'A'|'B',support:Support,evidence:EvidencePayload,layout:Layout):ColumnLinkInfo{
  const [a,b]=layout.columns.slice(2,4);
  if(!a||!b||support.seat.length!==2||support.walls.length!==5||evidence.axis.length!==7||
    evidence.flags.length!==6||!['A','B'].includes(plan))issue();
  const x=mm(support.seat[0]),before=mm(support.seat[1]),after=mm((a.y0+a.y1)/2);
  const oldB=mm(support.seat[1]+evidence.axis[0]),newB=mm((b.y0+b.y1)/2);
  const top=support.walls[4];
  const axes:Axes=[x,before,after,oldB,newB];
  if(!axes.every(Number.isFinite)||!close(x,mm((a.x0+a.x1)/2))||!close(x,mm((b.x0+b.x1)/2))||
    !close(newB,mm(support.seat[1]+evidence.axis[1]))||!close(newB,mm((top[1]+top[4])/2))||
    !(oldB>newB&&newB-before>=500&&newB-after>=500&&newB-after<=16000&&Math.abs(after-before)<5000))issue();
  const holds:string[]=[];
  const [site,rev,bar,missing,pages,matched]=evidence.flags;
  if(site)holds.push('현장명 또는 지번 불일치');
  if(rev)holds.push('구조자료 개정번호 불일치');
  if(bar)holds.push('보강 표기 불일치');
  if(missing||!pages||!matched)holds.push('구조도·구조계산서 원문 대조 필요');
  if(evidence.prior.length!==2||!evidence.prior.every(n=>Number.isFinite(n)&&n>0))
    holds.push('이설 전 비교도 대조 필요');
  const r=evidence.reserve;
  if(r.length!==3||!Number.isInteger(r[0])||r[0]<1||!r.every(n=>Number.isFinite(n)&&n>=0))
    holds.push('이설 전후 조합별 내력 대조 필요');
  else if(Math.max(r[1],r[2])>1)holds.push('대조한 조합에 이용률 1 초과 항목 있음');
  const delta=(v:number)=>Number(v.toFixed(3));
  return {plan,axes,shiftA:delta(after-before),shiftB:delta(newB-oldB),span:delta(newB-after),holds};
}

export function linkPayload(info:ColumnLinkInfo,record?:{revision:string;approval:string}):ColumnLinkPayload{
  const axes:Axes=[...info.axes];
  if(record===undefined)return {mode:'review',revision:'',approval:'',axes};
  if(info.holds.length)throw new Error('미확정 항목을 먼저 해결하세요. 검토 사본만 생성할 수 있습니다.');
  if(!record||typeof record.revision!=='string'||typeof record.approval!=='string'||
    !/^[A-Za-z0-9._-]{1,20}$/.test(record.revision)||!/^[A-Za-z0-9._-]{1,32}$/.test(record.approval)||
    !/[A-Za-z0-9]/.test(record.revision)||!/[A-Za-z0-9]/.test(record.approval))
    throw new Error('개정번호와 승인 문서번호를 확인하세요.');
  return {mode:'approved',revision:record.revision,approval:record.approval,axes};
}

// Rebuild from the exact outgoing geometry to catch stale edits or selection
// changes. Only identifiers, the mode and five measured coordinates are sent.
export function checkedLink(info:ColumnLinkInfo,input:ColumnLinkPayload,single:boolean){
  if(!input||!Array.isArray(input.axes)||input.axes.length!==5||
    !info.axes.every((v,i)=>Number.isFinite(input.axes[i])&&close(v,input.axes[i])))issue();
  if(input.mode==='approved'&&single)return linkPayload(info,input);
  if(input.mode!=='review'||input.approval!==''||input.revision!=='')issue();
  return linkPayload(info);
}
