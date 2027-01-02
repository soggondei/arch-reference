import type {CadScan} from './cad-client';

export type ColumnCheck={
  name:string;plan:'A'|'B';axes:number[];shiftA:number;shiftB:number;span:number;
  recorded:boolean;views:number;witnesses:number;skipped:number;
};
const close=(v:number,w:number)=>Math.abs(v-w)<.025;
const n=(v:number)=>Number(v.toFixed(3));
const filePattern=/^LV-LAB_Link_(\d{8}_\d{6}_[0-9a-f]{8})_([AB])\.dwg$/;
const simplify=(s:string)=>s.replace(/\s/g,'').replaceAll("'",'′');
const views=['PLAN','SECTION','DETAIL'];
type Box=[number,number,number,number];
function inside(b:Box,[x,y]:number[]){
  return x>=b[0]-.01&&x<=b[2]+.01&&y>=b[1]-.01&&y<=b[3]+.01;
}

// Validate all three projections from persisted handles and geometry. A
// drawing-file check cannot authenticate an engineer or approve a load case.
function verifyOne(scan:CadScan):ColumnCheck{
  const plan=filePattern.exec(scan.name)?.[2];
  let view='전체';
  function check(ok:unknown,what:string):asserts ok{
    if(!ok)throw new Error((plan||'선택')+'안 '+view+'의 '+what+' 대조에 실패했습니다. 대조한 사본과 변경 이력을 확인하세요.');
  }
  const skipped=scan.openPathSkipped??0;
  check((plan==='A'||plan==='B')&&scan.scope==='model'&&scan.units===4&&
    !!scan.stamp&&/^[0-9a-f]{64}$/.test(scan.stamp)&&scan.openPaths&&!scan.failed&&
    (scan.omitted??0)===skipped,'저장 상태와 판독 범위');
  // Some legacy curves are not representable as straight segments. Never
  // accept a partial linked projection, even if the rest of the scan succeeded.
  const linked=(t:{layer:string})=>t.layer.startsWith('LV620-');
  check(scan.shapes.filter(linked).length===10&&scan.texts.filter(linked).length===48&&
    scan.openPaths.filter(linked).length===36,'전용 도면층의 94개 객체');
  const traces=scan.openPaths.filter(t=>/^LV620-(OLD|NEW)$/.test(t.layer));
  check(traces.length===12&&new Set(traces.map(t=>t.handle)).size===12,'축선 수');
  const marks=scan.texts.filter(t=>t.layer.startsWith('LV620-'));
  const seen=new Set<string>();
  let axes:number[]=[],origin=0,bottom=Infinity,record='';
  const spans:number[]=[];
  for(const [i,v] of views.entries()){
    view=['평면','단면','이설 지점 상세'][i];
    const layer='LV620-'+v;
    const parts=scan.shapes.filter(t=>t.layer===layer).sort((a,b)=>b.area-a.area);
    const b=parts[0]?.bounds;
    check(parts.length===(i?3:4)&&b&&b[3]<bottom&&parts.every(t=>t.type==='polyline'&&t.bounds&&
      t.ring?.every(p=>inside(b,p))),'배치와 외곽선');
    bottom=b[1];
    const words=marks.filter(t=>t.position&&inside(b,t.position));
    function read(tag:string,re:RegExp){
      const hits=words.filter(t=>t.layer==='LV620-'+tag).flatMap(t=>{
        const m=re.exec(simplify(t.text));
        return m?[m]:[];
      });
      check(hits.length===1,'표기 '+tag);
      return hits[0];
    }
    const token='L20-'+plan+'-02';
    read('NOTE',new RegExp('^06-20/'+plan+'안/'+simplify(view)+token+'/0'+(i+1)+'$'));
    const x=Number(read('NOTE',/^L20-[AB]-02\/WCS\/2축X(-?[\d.]+)$/)[1]);
    const old=read('OLD',/^기존A2Y(-?[\d.]+)\/B2Y(-?[\d.]+)$/);
    const next=read('NEW',/^변경A2\*Y(-?[\d.]+)\/B2′Y(-?[\d.]+)$/);
    const measured=[x,+old[1],+next[1],+old[2],+next[2]];
    if(!i)axes=measured;
    check(measured.every((a,j)=>close(a,axes[j]))&&axes[3]>axes[4]&&axes[4]>axes[2],'WCS 좌표');
    const span=read('DIM',/^기존경간([\d.]+)\/변경경간([\d.]+)mm$/);
    const delta=read('DIM',/^이동량A2ΔY(-?[\d.]+)\/B2ΔY(-?[\d.]+)mm$/);
    check(close(+span[1],axes[3]-axes[1])&&close(+span[2],axes[4]-axes[2])&&
      close(+delta[1],axes[2]-axes[1])&&close(+delta[2],axes[4]-axes[3]),'경간과 이동량');
    const paths=scan.openPaths.filter(t=>t.layer===layer&&t.points.length===2&&close(t.points[0][1],t.points[1][1]));
    check(paths.length===1,'기준선');
    const baseline=paths[0].points[0][1];
    for(const [j,tag] of ['OLD','NEW'].entries()){
      const pair=traces.filter(t=>t.layer==='LV620-'+tag&&t.points.length===2&&t.points.every(p=>inside(b,p)))
        .sort((a,c)=>a.points[0][0]-c.points[0][0]);
      check(pair.length===2,'이설 축선');
      if(!i&&!j)origin=pair[0].points[0][0]-axes[1];
      for(const [index,t] of pair.entries()){
        const [p,q]=t.points;
        check(!seen.has(t.handle)&&close(p[0],q[0])&&close(p[0]-origin,axes[1+j+2*index])&&
          close(q[1],baseline+(j?-20:20))&&(j?p[1]<q[1]:p[1]>q[1]),'이설 기준축 위치');
        seen.add(t.handle);
      }
      const a=pair[0].points[0],c=pair[1].points[0];
      const dim=scan.openPaths.filter(t=>t.layer==='LV620-DIM'&&t.points.length===2&&
        [a,c].every(([x,y],k)=>close(t.points[k][0],x)&&close(t.points[k][1],y)));
      check(dim.length===1&&close(c[0]-a[0],+span[j+1]),'치수선 양 끝');
    }
    const posts=parts.slice(-2).map(q=>q.bounds!).sort((a,c)=>a[0]-c[0]);
    for(const [k,[left,low,right,high]] of posts.entries()){
      check(close((left+right)/2-origin,axes[k===0?2:4])&&high>low&&right>left,'기둥 중심');
      if(!i)spans.push(right-left,high-low);
      check(close(spans[k*2],right-left)&&(i===1?low>=baseline-.02:
        close(spans[k*2+1],high-low)&&close((high+low)/2,baseline)),'기둥 투영 폭');
    }
    const status=words.filter(w=>w.layer==='LV620-HOLD').map(t=>simplify(t.text)).sort().join('|');
    check(words.filter(w=>w.layer==='LV620-HOLD').length===3&&status.includes('시공용사용금지')&&
      (status.includes('검토보류')!==status.includes('사용자확인기록'))&&
      (status.includes('사용자확인기록')===status.includes('사용자입력문서번호')),'검토 상태');
    if(!i)record=status;
    check(status===record,'검토 상태 일치');
  }
  check(seen.size===12,'세 도면 축선');
  return {plan,name:scan.name,axes,shiftA:n(axes[2]-axes[1]),shiftB:n(axes[4]-axes[3]),
    span:n(axes[4]-axes[2]),recorded:record.includes('사용자확인기록'),views:3,witnesses:seen.size,skipped};
}

export function verifyColumnCopies(scans:CadScan[]):ColumnCheck[]{
  if(![1,2].includes(scans.length))throw new Error('같은 작업에서 저장한 이설 사본 한 개 또는 두 개를 선택하세요.');
  const result=scans.map(verifyOne).sort((a,b)=>a.plan.localeCompare(b.plan));
  if(result.length===2){
    const [a,b]=result;
    if(a.plan===b.plan||filePattern.exec(a.name)?.[1]!==filePattern.exec(b.name)?.[1]||
      a.recorded||b.recorded||![0,1,3,4].every(i=>close(a.axes[i],b.axes[i])))
      throw new Error('A·B안의 생성 작업이나 공통 기준축이 다릅니다. 같은 작업의 검토 사본으로 대조하세요.');
  }
  return result;
}
