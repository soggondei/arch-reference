import type {CadScan} from './cad-client';
import {unionArea} from './cad-union';

type Point=[number,number];
type Room={name:string;label:string;trace:string;method:'closed'|'walls';area:number;ring:Point[]};
type Layer={kind:'wall'|'room'|'window'|'door'|'boundary';name:string;count:number};
type Opening={kind:'window'|'door'|'unknown';width:number;handles:string[]};
type Source={handle:string;layer:string;points?:Point[];bounds?:number[];closed:boolean};
export type GeneralSummary={
  name:string;readAt:string;token:string;handle:string;rooms:Room[];layers:Layer[];openings:Opening[];
  walls:number;windows:number;doors:number;unknown:number;unmatched:number;excluded:number;unverified:string[];warnings:string[];totalArea:number;
};

const sync='LV611-SYNC',traceLayer='LV611-TRACE-BOUNDARY';
const key=(s:string)=>s.toUpperCase();
const stale='현재 도면과 인식 결과가 다릅니다.';
const invalid='인식 기록의 형식이나 수량을 확인하세요.';
function check(ok:unknown,reason=invalid):asserts ok{
  if(!ok)throw new Error(reason+' ZYXCAD 모형 탭에서 LVSYNC를 다시 실행하세요.');
}
function id(s:string){
  check(/^[a-f\d]{1,32}$/i.test(s));
  return key(s);
}
function count(s:string){
  check(/^\d{1,6}$/.test(s));
  return Number(s);
}
function decimal(s:string){
  // DIMZIN can suppress the leading zero in rtos output.
  check(/^-?(?:\d{1,18}(?:\.\d{1,6})?|\.\d{1,6})$/.test(s));
  return Number(s);
}
function inside([x,y]:Point,ring:Point[]){
  let hit=false;
  for(let i=0;i<ring.length;i++){
    const [x0,y0]=ring[i],[x1,y1]=ring[(i+1)%ring.length];
    const cross=(x-x0)*(y1-y0)-(y-y0)*(x1-x0);
    if(Math.abs(cross)<=1e-6*Math.hypot(x1-x0,y1-y0)&&x>=Math.min(x0,x1)&&x<=Math.max(x0,x1)&&
      y>=Math.min(y0,y1)&&y<=Math.max(y0,y1))return false;
    if((y0>y)!==(y1>y)&&x<x0+(x1-x0)*(y-y0)/(y1-y0))hit=!hit;
  }
  return hit;
}

// This is the evidence recorded by LV611E. The connector strips a repeated
// last vertex from a closed polyline, so allow exactly that normalization.
function verifyWall(fields:string[],source:Source|undefined){
  const [x0,y0,x1,y1]=fields.slice(2,6).map(decimal);
  const n=count(fields[6]),sx=decimal(fields[7]),sy=decimal(fields[8]);
  check(n>=2&&x0<=x1&&y0<=y1&&(x0<x1||y0<y1));
  const near=(v:number,w:number)=>Math.abs(v-w)<=0.00051;
  const checkBounds=(box:number[])=>check([x0,y0,x1,y1].every((v,i)=>near(v,box[i])),stale);
  if(source?.bounds)checkBounds(source.bounds);
  if(!source?.points)return false;
  const points=source.points;
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  checkBounds([Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]);
  const repeated=n-points.length;
  check(repeated===0||(source.closed&&(repeated===1||repeated===2)),stale);
  const sum=(values:number[])=>values.reduce((a,b)=>a+b,0)+repeated*values[0];
  check(near(sx,sum(xs))&&near(sy,sum(ys)),stale);
  return true;
}

// Closed source boundaries can start on a different vertex or run backwards.
function sameLoop(a:Point[],b:Point[]){
  if(a.length!==b.length)return false;
  const near=([x,y]:Point,[u,v]:Point)=>Math.abs(x-u)<=0.001&&Math.abs(y-v)<=0.001;
  const start=b.findIndex(p=>near(a[0],p));
  return start!==-1&&[1,-1].some(dir=>a.every((p,i)=>near(p,b[(start+dir*i+b.length)%b.length])));
}

// Match two facing wall ends on the same horizontal or vertical line.
// Jamb depths and individual segment lengths are not clear opening widths.
function matchesGap(walls:Source[],width:number){
  if(width<=0)return false;
  for(const axis of [0,1]){
    const ends:{face:number;pos:number;left:boolean;handle:string}[]=[];
    for(const {points,closed,handle} of walls){
      if(!points)continue;
      for(let i=1;i<points.length+Number(closed);i++){
        const a=points[i-1],b=points[i%points.length],face=a[1-axis];
        if(Math.abs(face-b[1-axis])>0.001||Math.abs(a[axis]-b[axis])<=0.001)continue;
        ends.push({face,pos:Math.min(a[axis],b[axis]),left:true,handle},
          {face,pos:Math.max(a[axis],b[axis]),left:false,handle});
      }
    }
    ends.sort((a,b)=>a.face-b.face);
    for(let i=0;i<ends.length;i++){
      const a=ends[i];
      for(let j=i+1;j<ends.length&&ends[j].face-a.face<=0.001;j++){
        const b=ends[j];
        if(a.handle===b.handle||a.left===b.left)continue;
        const gap=a.left?a.pos-b.pos:b.pos-a.pos;
        if(gap>0&&Math.abs(gap-width)<=0.001)return true;
      }
    }
  }
  return false;
}

export function isGeneral(scan:CadScan){
  return scan.texts.some(t=>key(t.layer)===sync);
}

/** Read one complete model. No 06-9 template, plan or floor is implied. */
export function readGeneral(scan:CadScan):GeneralSummary{
  check(scan.scope==='model'&&scan.units===4&&!scan.omitted&&!scan.failed&&!scan.openPathSkipped,
    '전체 모형과 mm 단위, 누락된 객체가 있는지 확인하세요.');
  const texts=new Map(scan.texts.map(t=>[id(t.handle),t]));
  const shapes=new Map(scan.shapes.map(s=>[id(s.handle),s]));
  const sources=new Map<string,Source>();
  for(const s of scan.shapes){
    if(s.type==='polyline'&&key(s.layer)!==traceLayer)
      sources.set(id(s.handle),{...s,points:s.ring,closed:true});
  }
  for(const path of scan.openPaths??[])sources.set(id(path.handle),{...path,closed:false});
  const known=new Set([...texts.keys(),...shapes.keys(),...(scan.openPaths??[]).map(p=>id(p.handle))]);
  check(known.size===scan.texts.length+scan.shapes.length+(scan.openPaths?.length??0),'객체 번호가 중복됐습니다.');

  const rows=scan.texts.filter(t=>key(t.layer)===sync).map(t=>({handle:id(t.handle),fields:t.text.split('|')}));
  const headers=rows.filter(r=>r.fields[0]==='LV611');
  check(headers.length===1,headers.length?'LVSYNC 표식이 중복됐습니다.':'LVSYNC 표식이 없습니다.');
  const {fields:header,handle}=headers[0],token=header[2];
  check((header.length===9||header.length===10)&&header[1]==='1'&&/^\d{1,20}(?:\.\d{1,16})?$/.test(token));
  const [roomCount,walls,windows,doors,unknown,unmatched,excluded=0]=header.slice(3).map(count);
  const layers:Layer[]=[],rooms:Room[]=[],openings:Opening[]=[];
  const wallRows=new Map<string,string[]>(),layerCounts=new Map<string,number>();
  const labels=new Set<string>(),traces=new Set<string>(),groups=new Set<string>(),unverified=new Set<string>();
  for(const {fields:f} of rows){
    const [tag,kind,name]=f;
    if(tag==='LV611')continue;
    if(tag==='LV611L'){
      check(f.length===4&&(kind==='wall'||kind==='room'||kind==='door'||kind==='window'||kind==='boundary'));
      const k=kind+'|'+key(name),n=count(f[3]);
      check(name.trim()&&name.length<=255&&n>0&&!layerCounts.has(k)&&key(name)!==sync&&key(name)!==traceLayer);
      layers.push({kind,name,count:n});
      layerCounts.set(k,n);
    }else if(tag==='LV611E'){
      check(f.length===9);
      const h=id(f[1]);
      check(!wallRows.has(h));
      wallRows.set(h,f);
    }else if(tag==='LV611O'){
      check(f.length===4&&(kind==='window'||kind==='door'||kind==='unknown'));
      const width=decimal(f[2]),handles=f[3].split(',').map(id);
      const signature=[...handles].sort().join(',');
      check(width>=0&&new Set(handles).size===handles.length&&!groups.has(signature),'창호 근거가 중복되거나 잘못됐습니다.');
      groups.add(signature);
      openings.push({kind,width,handles});
    }else if(tag==='LV611R'){
      const method=f[2];
      check(f.length===5&&(method==='closed'||method==='walls'));
      const label=id(f[1]),trace=id(f[4]),recorded=decimal(f[3]);
      check(!labels.has(label)&&!traces.has(trace),'같은 실명 객체 또는 경계를 두 번 사용했습니다.');
      labels.add(label);
      traces.add(trace);
      const t=texts.get(label),s=shapes.get(trace);
      check(t?.position&&t.text.trim()&&key(t.layer)!==sync,'실명 문자나 좌표를 읽을 수 없습니다.');
      check(s?.type==='polyline'&&key(s.layer)===traceLayer&&s.ring&&s.ring.length<=48,'실 경계의 닫힌 폴리선을 읽을 수 없습니다.');
      const mm2=unionArea([s.ring]);
      check(mm2&&Math.abs(mm2-s.area)<=mm2*1e-8&&recorded>0&&Math.abs(mm2/1e6-recorded)<=0.0000011,
        '실 경계가 교차하거나 현재 면적이 기록과 다릅니다.');
      check(inside(t.position,s.ring),'실명 문자가 경계 안에 없습니다.');
      rooms.push({name:t.text.trim(),label,trace,method,area:mm2/1e6,ring:s.ring});
    }else check(false);
  }
  check(roomCount>0&&rooms.length===roomCount&&scan.shapes.filter(s=>key(s.layer)===traceLayer).length===roomCount&&
    roomCount+unmatched===layers.reduce((sum,l)=>sum+(l.kind==='room'?l.count:0),0)&&
    walls===wallRows.size&&walls===layers.reduce((sum,l)=>sum+(l.kind==='wall'?l.count:0),0)&&
    openings.filter(o=>o.kind==='window').length===windows&&openings.filter(o=>o.kind==='door').length===doors&&
    openings.filter(o=>o.kind==='unknown').length===unknown);
  const consumeLayer=(kind:Layer['kind'],name:string)=>{
    const k=kind+'|'+key(name),remaining=layerCounts.get(k);
    check(remaining&&remaining>0,stale);
    layerCounts.set(k,remaining-1);
  };
  for(const [h,fields] of wallRows){
    const source=sources.get(h);
    check(source||!known.has(h),stale);
    if(source)consumeLayer('wall',source.layer);
    if(!verifyWall(fields,source))unverified.add(h);
  }
  for(const room of rooms){
    consumeLayer('room',texts.get(room.label)!.layer);
    check(room.method!=='walls'||walls>0);
    if(room.method==='closed'){
      const source=scan.shapes.find(s=>s.type==='polyline'&&layerCounts.get('boundary|'+key(s.layer))&&
        s.ring&&sameLoop(room.ring,s.ring));
      check(source,'원본의 닫힌 실 경계와 검토 경계가 다릅니다.');
      consumeLayer('boundary',source.layer);
    }
  }
  let heldWidths=0;
  for(const o of openings){
    const evidence:Source[]=[];
    for(const h of o.handles){
      const wall=wallRows.has(h)&&sources.get(h);
      if(wall&&wall.points)evidence.push(wall);
      const note=texts.get(h);
      // Door notes are valid additional evidence, but a room name or the
      // generated controls themselves can never be an opening source.
      check(!traces.has(h)&&!labels.has(h)&&(!note||key(note.layer)!==sync&&
        /^(문개구|출입문|D-\d\d|SD\d\d)|DOOR/i.test(note.text.replace(/\s/g,''))),stale);
      if(!wallRows.has(h)&&!known.has(h))unverified.add(h);
      if(o.kind!=='unknown'&&o.handles.length===1&&!wallRows.has(h)){
        const s=shapes.get(h);
        check(!note&&(!s||s.type==='polyline'&&layerCounts.has(o.kind+'|'+key(s.layer))),stale);
        if(!s?.bounds)unverified.add(h);
        else{
          const [x0,y0,x1,y1]=s.bounds;
          check(Math.abs(o.width-Math.max(x1-x0,y1-y0))<=0.001,stale);
        }
      }
    }
    if(evidence.length>=2)check(matchesGap(evidence,o.width),'벽체 끝점 사이의 개구부 폭이 기록과 다릅니다.');
    else if(o.width&&(o.handles.length>1||wallRows.has(o.handles[0])))heldWidths++;
  }
  const sum=rooms.reduce((a,r)=>a+r.area,0);
  if(rooms.length>1){
    const union=unionArea(rooms.map(r=>r.ring));
    check(union&&Math.abs(union/1e6-sum)<=sum*1e-9,'실 경계가 겹치거나 검증할 수 있는 꼭짓점 수를 초과했습니다.');
  }
  const warnings:string[]=[];
  if(!windows)warnings.push('창 미검출 · 창이 없는지 도면에서 확인하세요.');
  if(!doors)warnings.push('문 미검출 · 문이 없는지 도면에서 확인하세요.');
  if(unknown)warnings.push('종류 미확정 '+unknown+'개소는 창·문 수량에서 제외했습니다.');
  if(unmatched)warnings.push('경계가 확인되지 않은 실명 '+unmatched+'개는 면적에서 제외했습니다.');
  if(excluded)warnings.push('보조 도면의 실명 '+excluded+'개를 인식 대상에서 제외했습니다.');
  if(unverified.size)warnings.push('원본 객체 '+unverified.size+'개의 형상을 대조하지 못했습니다. 해당 항목은 검토를 보류하세요.');
  if(heldWidths)warnings.push('양쪽 벽체 근거가 부족한 개구부 '+heldWidths+'개소의 폭 검토를 보류했습니다.');
  if(openings.some(o=>!o.width))warnings.push('폭이 기록되지 않은 개구부가 있습니다.');
  return {name:scan.name,readAt:scan.readAt,token,handle,rooms,layers,openings,walls,windows,doors,unknown,unmatched,excluded,
    unverified:[...unverified],warnings,totalArea:Math.round(sum*1e6)/1e6};
}

export function generalCsv(row:GeneralSummary):string{
  const kinds={wall:'벽체',room:'실명',boundary:'경계',window:'창',door:'문',unknown:'종류 보류'};
  const rows=[
    ['파일명','대조 시각','갱신 번호','LVSYNC 객체','인식 실 면적 합(㎡)','벽체 객체','창(개소)','문(개소)','종류 보류','미연결 실명','보조 도면 실명 제외'],
    [row.name,row.readAt,row.token,'#'+row.handle,row.totalArea,row.walls,row.windows||'미검출',row.doors||'미검출',row.unknown,row.unmatched,row.excluded],
    [],['실명','인식 방법','면적(㎡)','문자 객체','검토 경계'],
    ...row.rooms.map(r=>[r.name,r.method==='closed'?'닫힌 경계':'벽체 추적',Math.round(r.area*1e6)/1e6,'#'+r.label,'#'+r.trace]),
    [],['도면층 분류','도면층명','원본 객체 수'],
    ...row.layers.map(l=>[l.kind==='window'?'창호 객체':kinds[l.kind],l.name,l.count]),
    [],['개구부','폭(mm)','근거 객체'],
    ...row.openings.map(o=>[kinds[o.kind],o.width||'미확인',o.handles.map(h=>'#'+h).join(' ')]),
    [],['확인 사항'],...row.warnings.map(w=>[w]),...row.unverified.map(h=>['형상 미대조','#'+h])
  ];
  return '\uFEFF'+rows.map(r=>r.map(v=>{
    if(typeof v==='number')return String(v);
    const safe=/^[\s\u0000-\u001f]*[=+\-@]/.test(v)?"'"+v:v;
    return '"'+safe.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n');
}
