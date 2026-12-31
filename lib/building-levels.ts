import type { CadScan } from './cad-client';
import type { LevelSet, Point3Plan } from './building-types';

type Tag={x:number;y:number;key:string;id:string;layer:string};
type Section={base:Tag;roof:Tag;z:number[];handles:string[];head?:number;headRefs:string[]};
const key=(s:string)=>s.normalize('NFKC').replace(/\s/g,'').toUpperCase();
const round=(n:number)=>Number(n.toFixed(6));
const near=(a:number,b:number,tol=.002)=>Math.abs(a-b)<=tol+1e-9;
const scales:Record<number,number>={1:.0254,2:.3048,4:.001,5:.01,6:1};
function tags(scan:CadScan,scale:number):Tag[]{
  return scan.texts.flatMap(t=>t.position?[{
    id:t.handle,key:key(t.text),layer:key(t.layer),x:t.position[0]*scale,y:t.position[1]*scale,
  }]:[]);
}

// A GL number may be in mm even on a metre-based sheet. Accept a bare
// number only when its scale is confirmed by the measured section rise.
function gl(t:Tag,rise:number){
  const m=/^G\.?L\.?([+±-])(\d+(?:,\d{3})*(?:\.\d+)?)(MM|M)?$/.exec(t.key);
  if(!m)return;
  const value=Number(m[2].replace(/,/g,''));
  if(m[1]!=='+'&&value!==0)return;
  const choices=m[3]==='MM'?[value/1000]:m[3]==='M'?[value]:[value/1000,value];
  return choices.find(v=>near(v,rise,.025));
}
const floor=(t:Tag)=>Number(/^(?:지상)?(\d{1,3})(?:층|F)$/.exec(t.key)?.[1]);
const isRoof=(t:Tag)=>/^(?:옥탑(?:1)?층|옥상층|지붕층|RF)$/.test(t.key);
const isHead=(t:Tag)=>/^옥탑지붕(?:층)?$/.test(t.key);

// Read one vertical string of floor names at a time. A schedule, a lone
// height callout or a string assembled from different sections is unsafe.
function sections(all:Tag[]){
  const names=all.filter(t=>floor(t)>0||isRoof(t)||isHead(t));
  const levels=all.filter(t=>/^G\.?L\.?[+±-]/.test(t.key));
  const found:Section[]=[];
  let conflict=false;
  for(const base of names.filter(t=>floor(t)===1)){
    const column=names.filter(t=>t.y>base.y&&near(t.x,base.x,.55)).sort((a,b)=>a.y-b.y);
    const roof=column.find(isRoof);
    if(!roof||roof.y-base.y<1.8)continue;
    const floors=column.filter(t=>t.y<roof.y);
    if(floors.some((t,i)=>floor(t)!==i+2))continue;
    const marks=levels.filter(t=>near(t.x,base.x,1)&&t.y>=base.y-1&&t.y<=roof.y+10);
    if(!marks.length)continue;
    const matches=(label:Tag)=>marks.filter(t=>near(t.y,label.y,.9));
    const zero=matches(base);
    const z=[0],handles=[base.id,...zero.map(t=>t.id)];
    const first=zero[0];
    let offset=first?first.y-base.y:0;
    if(zero.length>1||first&&gl(first,0)!==0){conflict=true;continue;}
    for(const label of [...floors,roof]){
      const row=matches(label);
      if(row.length!==1){conflict=true;break;}
      const mark=row[0],rise=gl(mark,label.y-base.y);
      if(!first&&z.length===1)offset=mark.y-label.y;
      if(rise===undefined||rise-z[z.length-1]<1.8||!near(mark.y-label.y,offset,.08)){
        conflict=true;break;
      }
      z.push(round(rise));
      handles.push(label.id,mark.id);
    }
    if(z.length!==floors.length+2)continue;
    const section:Section={base,roof,z,handles,headRefs:[]};
    const heads=column.filter(t=>isHead(t)&&t.y>roof.y&&t.y-roof.y<9);
    if(heads.length===1){
      const head=heads[0],row=matches(head);
      const rise=row.length===1?gl(row[0],head.y-base.y):undefined;
      if(rise!==undefined&&rise-z[z.length-1]>=1.8&&near(row[0].y-head.y,offset,.08)){
        section.head=round(rise-z[z.length-1]);
        section.headRefs=[head.id,row[0].id];
      }
    }
    found.push(section);
  }
  return {found,conflict};
}

// Repeated material notes within a titled section, including an adjacent
// insulation callout. A layer legend or a single interior finish is insufficient.
export function buildingFinish(scan:CadScan):{material:'brick'|'unknown';handles:string[]}{
  const all=tags(scan,scales[scan.units??0]??NaN),{found,conflict}=sections(all);
  const refs=new Set<string>();
  if(!conflict)for(const {base,roof} of found){
    const titles=all.filter(t=>/^(?:주|계단|종|횡)?단면도(?:-?\d+)?$/.test(t.key)&&
      t.y<base.y&&base.y-t.y<10&&t.x>base.x+1&&t.x<base.x+25).sort((a,b)=>b.y-a.y);
    const title=titles[0];
    if(!title)continue;
    const inside=all.filter(t=>t.layer===base.layer&&t.x>base.x&&t.x<2*title.x-base.x&&
      t.y>base.y&&t.y<roof.y);
    const brick=inside.filter(t=>/^(?:외벽)?(?:치장|점토|적)?벽돌마감$/.test(t.key));
    const insulation=inside.find(t=>/단열재$/.test(t.key)&&brick.some(b=>
      near(b.x,t.x,.15)&&near(b.y,t.y,.75)));
    if(brick.length<2||!insulation)continue;
    for(const t of [title,insulation,...brick])refs.add(t.id);
  }
  return {material:refs.size?'brick':'unknown',handles:[...refs]};
}

type Face={at:number;lo:number;hi:number;id:string};
// Pair inner and outer faces separately on all four sides of the stair
// label. Keep split segments for doors. Reject missing or ambiguous faces.
function sides(lines:Face[],center:number,cross:number){
  const pair=(sign:number)=>{
    // A short door jamb can be closer to the room label than the wall.
    const local=lines.filter(f=>(f.at-center)*sign>0&&f.hi-f.lo>.45&&f.hi>=cross-.8&&f.lo<=cross+.8)
      .sort((a,b)=>sign*(a.at-b.at));
    const inner=local[0],outer=local.find(f=>!near(f.at,inner.at));
    if(!outer)return;
    const thick=Math.abs(outer.at-inner.at);
    if(thick<.08||thick>.45)return;
    return {inner:inner.at,outer:outer.at,axis:(inner.at+outer.at)/2};
  };
  const lo=pair(-1),hi=pair(1);
  if(lo&&hi)return {lo,hi,size:round(hi.axis-lo.axis)};
}
type Sides=NonNullable<ReturnType<typeof sides>>;
function verify(lines:Face[],a:Sides,b:Sides){
  const handles:string[]=[];
  for(const side of [a.lo,a.hi])for(const face of ['inner','outer'] as const){
    const start=b.lo[face],end=b.hi[face];
    const parts=lines.filter(f=>near(f.at,side[face])&&f.lo>=start-.002&&f.hi<=end+.002)
      .sort((u,v)=>u.lo-v.lo);
    if(!parts.length||!near(parts[0].lo,start)||!near(parts[parts.length-1].hi,end))return;
    let gap=0;
    for(let i=1;i<parts.length;i++){
      if(parts[i].lo<parts[i-1].hi-.002)return;
      gap+=Math.max(0,parts[i].lo-parts[i-1].hi);
    }
    if(gap>Math.min(1.5,(end-start)*.45))return;
    handles.push(...parts.map(f=>f.id));
  }
  return handles;
}
function stairPlan(scan:CadScan,scale:number){
  const all=tags(scan,scale);
  const dims=all.filter(t=>/치수|DIM/.test(t.layer)&&/^\d+(?:,\d{3})*(?:\.\d+)?$/.test(t.key));
  const faces:[Face[],Face[]]=[[],[]];
  for(const p of scan.openPaths??[]){
    if(!/(?:기존|존치)[-_.]?(?:RC|벽체?)/.test(key(p.layer))||/철거|마감/.test(p.layer))continue;
    for(let i=1;i<p.points.length;i++){
      const a=p.points[i-1],b=p.points[i];
      for(const axis of [0,1]){
        if(!near(a[axis]*scale,b[axis]*scale,.0001))continue;
        const u=a[1-axis]*scale,v=b[1-axis]*scale;
        if(Math.abs(u-v)<.05)continue;
        faces[axis].push({at:a[axis]*scale,lo:Math.min(u,v),hi:Math.max(u,v),id:p.handle});
      }
    }
  }
  const plans=all.filter(t=>/^(?:기존)?계단실$/.test(t.key)).flatMap(label=>{
    const x=sides(faces[0],label.x,label.y),y=sides(faces[1],label.y,label.x);
    if(!x||!y)return [];
    const a=verify(faces[0],x,y),b=verify(faces[1],y,x);
    if(!a||!b)return [];
    // The dimensions must confirm the wall axes, not the outside extents.
    const dimension=(s:Sides,t:Sides,horizontal:boolean)=>dims.filter(d=>{
      const [u,v]=horizontal?[d.x,d.y]:[d.y,d.x];
      const value=Number(d.key.replace(/,/g,''));
      return (near(value/1000,s.size)||near(value,s.size))&&near(u,(s.lo.axis+s.hi.axis)/2,.15)&&
        (v<t.lo.outer||v>t.hi.outer)&&Math.min(Math.abs(v-t.lo.outer),Math.abs(v-t.hi.outer))<2.5;
    });
    const w=dimension(x,y,true),h=dimension(y,x,false);
    if(w.length!==1||h.length!==1)return [];
    const ring:Point3Plan[]=[[x.lo.outer,y.lo.outer],[x.hi.outer,y.lo.outer],
      [x.hi.outer,y.hi.outer],[x.lo.outer,y.hi.outer]].map(([u,v])=>[round(u),round(v)]);
    return [{ring,handles:[...new Set([label.id,w[0].id,h[0].id,...a,...b])],
      basis:'기존 계단실 RC 외면 · 벽 중심선 '+x.size+' × '+y.size+' m ('+round(x.size*y.size)+'㎡)'}];
  });
  return plans.length===1?plans[0]:undefined;
}

export function existingLevels(scan:CadScan,count:number,height:number,scale:number,detail?:CadScan):LevelSet{
  const stop=(msg:string):LevelSet=>({z:[],handles:[],notes:[msg]});
  if(!Number.isSafeInteger(count)||count<1||!(height>0&&scale>0&&Number.isFinite(height+scale)))
    return stop('기존 지상 층수와 높이, CAD 단위를 확인하세요.');
  const all=tags(scan,scale);
  const {found,conflict}=sections(all);
  const first=found[0];
  if(conflict)return stop('단면도의 GL 표기와 층별 위치가 맞지 않거나 중복되었습니다.');
  if(!first)return stop('단면도에서 지상 1층부터 지붕층까지의 GL 표기를 확인할 수 없습니다.');
  if(found.some(s=>s.z.length!==count+1||!near(s.z[count],height,.005)))
    return stop('단면도의 층수 또는 지붕층 GL이 기존 건물 정보와 다릅니다.');
  if(found.some(s=>s.z.some((h,i)=>!near(h,first.z[i]))))
    return stop('단면도마다 층별 GL 값이 달라 자동 적층을 중지했습니다.');
  const out:LevelSet={z:first.z,handles:found.flatMap(s=>s.handles),
    notes:['단면도 '+found.length+'곳의 GL과 층 표기 위치 대조 · 지상 1층 기준 0 m']};
  const head=first.head;
  const detailScale=detail?.units?scales[detail.units]:scale;
  const plan=detail&&detailScale&&near(scale,detailScale,.00000001)?stairPlan(detail,scale):undefined;
  if(head&&found.every(s=>s.head===head)&&plan){
    out.stair={...plan,height:head,handles:[...plan.handles,...found.flatMap(s=>s.headRefs)],
      basis:plan.basis+' · 단면도 옥탑지붕 GL +'+round(first.z[count]+head)+' m'};
  }else out.notes.push('옥탑지붕 GL 또는 상세도 기존 계단실 벽체·치수를 대조하지 못해 옥탑을 생략했습니다.');
  const roofNotes=all.filter(t=>t.key==='지붕').flatMap(t=>all.filter(v=>
    v.layer===t.layer&&v.x>t.x&&v.x-t.x<4&&near(t.y,v.y,.08)&&/^(?:지정)?징크마감$/.test(v.key)));
  if(roofNotes.length===1)
    out.notes.push('개요표 지붕은 징크 마감(#'+roofNotes[0].id+')입니다. 마감 색상과 상세는 확인이 필요합니다.');
  const el=new Set(detail?.texts.flatMap(t=>{
    const value=/^E\.?L\.?\+(\d{1,3}\.\d{1,3})M?$/.exec(key(t.text));
    return value?[Number(value[1])]:[];
  }));
  if(el.size>1&&el.size<=6)
    out.notes.push('상세도 EL +'+[...el].sort((a,b)=>a-b).map(v=>v.toFixed(3).replace(/0$/,'')).join(' / +')+
      ' m · 내부 바닥 단차는 외관 모델에서 생략했습니다.');
  if(detail?.texts.some(t=>/경사보/.test(key(t.text))))
    out.notes.push('상세도의 경사보 상단과 계획 높이의 기준면을 확인하세요. 지붕 경사는 모델에 반영하지 않았습니다.');
  return out;
}
