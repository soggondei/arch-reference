import type { CadScan } from './cad-client';
import type { Schedule } from './cad-schedule';
import { unionArea } from './cad-union';

export type Shape = CadScan['shapes'][number];
export const roles = {
  ignore:'집계 안 함', review:'분류 확인 필요', footprint:'건축면적 경계',
  count:'바닥 · 연면적과 용적률 모두 산입', noFar:'바닥 · 연면적만 산입',
  far:'용적률 산정용 전용 경계', omit:'바닥면적 불산입',
};
export type Role=keyof typeof roles;
export type Entry={role:Role; floor:string; reason:string};
export type Row=Entry & {shape:Shape};
const normalize=(s:string)=>s.normalize('NFKC').toUpperCase().replace(/\s/g,'');
const floorPattern=/(?:지하|지상)?\d{1,3}층|(?:^|[^A-Z0-9])(?:B\d{1,3}F?|\d{1,3}F)(?![A-Z0-9])/g;
function floors(s:string) {
  return Array.from(new Set((s.match(floorPattern)??[]).map(t=>t.replace(/^[^A-Z0-9지]/,'')
    .replace(/^지하/,'B').replace(/^지상/,'').replace(/층$|F$/,'').replace(/^B?(\d+)$/,(_,num)=> (t.includes('B')||t.includes('지하')?'B':'')+Number(num)+'F'))));
}
function inside([x,y]:[number,number],shape:Shape) {
  if(!shape.bounds)return false;
  const [l,b,r,t]=shape.bounds;
  if(x<=l||x>=r||y<=b||y>=t)return false;
  if(shape.circle)return Math.hypot(x-shape.circle[0],y-shape.circle[1])<shape.circle[2];
  const v=shape.ring;
  if(!v)return false;
  let hit=false;
  for(let i=0,j=v.length-1;i<v.length;j=i++){
    const [u,w]=v[i], [p,q]=v[j];
    if((w>y)!==(q>y)&&x<(p-u)*(y-w)/(q-w)+u)hit=!hit;
  }
  return hit;
}

const areaLayer=/건축면적|수평투영|구적|바닥면적|연면적|용적[률율].*면적|(?:^|[-_.])(AREA|BCR|GFA|FAR|FOOTPRINT)(?:$|[-_.])|(?:^|[-_.])면적(?:$|[-_.])/;
const fixture=/기둥|장식|도곽|도면틀|기호|문자|치수|테두리|주석|면적표|산출표|텍스트|표제|FRAME|SYMB|TEXT|TINT|TITLE|DIMENSION/;
const useful=/^(?:(?:지상|지하)?\d{1,3}층|B?\d{1,3}F)?(?:부속주차장?|주차장|바닥면적|건축면적|용적[률율]산정용(?:연)?면적|연면적|바닥면적불산입|용적[률율]제외|[가-힣]{0,6}구적선)?$/;
export function classify(scan:CadScan, shapes:Shape[]):Row[] {
  const labels=scan.texts.filter(t=>t.position && t.text.length<42 && useful.test(normalize(t.text)) && t.text.trim());
  let budget=1000000;
  return shapes.map(shape=>{
    const layer=normalize(shape.layer);
    const out=(role:Role,reason:string,floor=''):Row=>({shape,role,reason,floor});
    if(fixture.test(layer)||!areaLayer.test(layer)||/대지면적|조경면적|전용면적|계약면적|공급면적|실면적/.test(layer))return out('ignore','면적 산정 전용 경계 아님');
    if((budget-=labels.length)<0)return out('review','대형 도면 · 레이어와 층 확인');
    const hints=labels.filter(t=>inside(t.position!,shape));
    const s=[layer,...hints.map(t=>normalize(t.text))].join('-');
    const reason='레이어 '+shape.layer+hints.slice(0,4).map(t=>' · #'+t.handle+' '+t.text).join('');
    const levels=floors(s);
    const floor=levels.length===1?levels[0]:'';
    const flag=(why:string)=>out('review',why+' · '+reason,floor);
    if(/대지|기존|변경전|철거|변경후|증축|계획안|당초|기정|ALT|비교|증감|공제|차감|개구|VOID|중정|발코니|필로티|피난|대피|테라스|다락|옥탑|옥상|캐노피|경사로|주차타워|지붕|~|∼/.test(s)||levels.length>1)return flag('대안·층 또는 예외 조건 확인');
    if(/바닥면적[-_.]?(?:불산입|제외)/.test(s))return out('omit',reason,floor);
    const foot=/건축면적|수평투영|FOOTPRINT/.test(s);
    const far=/용적[률율][-_]?산정용(?:연|바닥)?면적|(?:^|[-_.])FAR(?:$|[-_.])/.test(s);
    const excluded=/용적[률율](?:산정)?[-_.]?(제외|불산입)|부속(?:용도)?[-_.]?주차/.test(s);
    if(foot && (far||excluded||/바닥면적|연면적|지하|제외|불산입/.test(s)||floor.startsWith('B')))return flag('경계 용도 충돌');
    if(foot)return out('footprint',reason,floor);
    if(far && !excluded && !/제외|불산입/.test(s))return floor.startsWith('B')?flag('지하층 표기 충돌'):out('far',reason,floor);
    if(!floor || (!excluded&&/제외|불산입|주차|PARKING/.test(s)&&!floor.startsWith('B')))return flag('층 또는 산입 범위 확인');
    if(!/바닥면적|연면적|층별면적|(?:^|[-_.])GFA(?:$|[-_.])|(?:지하|지상)?\d+층[-_.]?구적|(?:^|[-_.])AREA[-_.]?(?:B?\d+F|(?:지상|지하)?\d+층)/.test(s))return flag('구적선 종류 확인');
    if(floor.startsWith('B'))return out('noFar','지하층 · '+reason,floor);
    if(excluded)return out('noFar','용적률 제외 표기 또는 부속주차 · '+reason,floor);
    return out('count','지상층 · '+reason,floor);
  });
}

function covered(shapes:Shape[]) {
  if(!shapes.length)return;
  if(shapes.length===1)return shapes[0].ring&&unionArea([shapes[0].ring])===undefined?undefined:shapes[0].area;
  if(shapes.every(s=>s.ring))return unionArea(shapes.map(s=>s.ring!));
  // Accept native areas of disjoint boxes only. Interior overlap of arcs,
  // regions and hatches cannot be determined from extents alone.
  if(shapes.length>500 || !shapes.every(s=>s.bounds))return;
  let total=0;
  for(let i=0;i<shapes.length;i++){
    const [x,y,r,t]=shapes[i].bounds!;
    for(let j=0;j<i;j++){
      const [a,b,c,d]=shapes[j].bounds!;
      if(x<c&&r>a&&y<d&&t>b)return;
    }
    total+=shapes[i].area;
  }
  return total;
}

export function geometrySchedule(rows:Row[],factor:number):Schedule {
  const result:Schedule={title:'도형 산출 · 층별 집계',notes:[]};
  const notes=result.notes;
  if(!factor){notes.push('실제 도면 길이 단위를 선택하세요.');return result;}
  const pending=rows.filter(r=>r.role==='review');
  if(pending.length)notes.push('미분류 '+pending.length+'개는 합계에서 제외했습니다.');
  const m2=(n:number)=>Number((n*factor).toFixed(4))+' ㎡';
  const byFloor=new Map<string,Row[]>();
  const footprints:Shape[]=[];
  const farOnly=new Map<string,Shape[]>();
  for(const r of rows){
    const floor=r.floor.trim();
    if(r.role==='footprint')footprints.push(r.shape);
    else if(r.role==='count'||r.role==='noFar'){
      const group=byFloor.get(floor)??[];
      group.push(r);byFloor.set(floor,group);
    }else if(r.role==='far'){
      const group=farOnly.get(floor)??[];
      group.push(r.shape);farOnly.set(floor,group);
    }
  }
  const footprint=covered(footprints);
  if(footprint!==undefined)result.footprint=footprint*factor;
  else if(footprints.length)notes.push('건축면적 경계의 중첩을 판별할 수 없습니다.');
  let gross=0,far=0,complete=!!byFloor.size;
  for(const [floor,group] of byFloor){
    const total=covered(group.map(r=>r.shape));
    const exempt=group.filter(r=>r.role==='noFar').map(r=>r.shape);
    const deduction=exempt.length?covered(exempt):0;
    if(!floor||total===undefined||deduction===undefined||deduction>total+1e-7){
      notes.push((floor||'층 미지정')+' · 층명 / 중첩 관계를 확인해야 합산됩니다.');
      complete=false;continue;
    }
    gross+=total;far+=Math.max(0,total-deduction);
    notes.push(floor+' · 바닥 '+m2(total)+' · 용적률 제외 '+m2(deduction)+' · 산입 '+m2(Math.max(0,total-deduction)));
  }
  if(complete){result.gross=gross*factor;result.far=far*factor;}
  if(farOnly.size){
    const values=Array.from(farOnly.values(),covered);
    if(values.every(n=>n!==undefined)&&!(farOnly.has('')&&farOnly.size>1)){
      const direct=values.reduce((t,n)=>t+n,0)*factor;
      if(result.far!==undefined&&Math.abs(result.far-direct)>0.00005){
        notes.push('용적률 전용 경계 '+Number(direct.toFixed(4))+' ㎡와 층별 계산값이 다릅니다. 확인 후 한 기준만 사용하세요.');
        result.far=undefined;
      }else if(result.gross!==undefined&&direct>result.gross+0.00005){
        notes.push('용적률 전용 경계가 연면적보다 큽니다.');result.far=undefined;
      }else result.far=direct;
    }else{notes.push('용적률 전용 경계의 층 구분 또는 중첩 확인 필요');result.far=undefined;}
  }
  if(!notes.length && !footprints.length && !farOnly.size)notes.push('자동 산입할 면적 경계가 없습니다. 아래 도형별로 용도와 층을 정할 수 있습니다.');
  result.tentative=!!pending.length||!!(byFloor.size&&!complete);
  return result;
}
