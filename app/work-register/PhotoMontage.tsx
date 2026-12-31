'use client';

import {useEffect,useMemo,useRef,useState,type PointerEvent,type KeyboardEvent} from 'react';
import type {BuildingStudy} from '@/lib/building-study';
import type {Point} from '@/lib/photo-camera';
import {matchPhoto,photoGuide,type PhotoOptions,type PhotoPose,type Raster} from '@/lib/photo-study';
import {snapPhotoPoints} from '@/lib/photo-snap';
import css from './PhotoMontage.module.css';

type Seed={dataUrl:string;points:Point[];pose:PhotoPose;polygons?:Point[][];label?:string;finish?:PhotoOptions['finish'];light?:PhotoOptions['light'];sample?:boolean};
type Source=Raster&{name:string;sample:boolean;credit?:string};
const problem=(e:unknown)=>e instanceof Error?e.message:'파일과 위치를 확인하세요.';
const order=(front:boolean)=>front?['왼쪽','오른쪽']:['왼쪽','가까운 모서리','오른쪽'];
const cornerLabels=['왼쪽 아래','오른쪽 아래','오른쪽 위','왼쪽 위'];
const faceLabels=['아래','오른쪽','위','왼쪽'];
function raster(w:number,h:number){
  const el=document.createElement('canvas');
  el.width=w;el.height=h;
  const ctx=el.getContext('2d');
  if(!ctx)throw new Error('이미지를 표시할 수 없습니다. 다른 브라우저에서 열어 주세요.');
  return ctx;
}
function surface({width:w,height:h,rgba}:Raster){
  const ctx=raster(w,h);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba),w,h),0,0);
  return ctx.canvas;
}
async function decode(file:File|string){
  if(typeof file!=='string'&&(!/^image\/(jpeg|png|webp)$/i.test(file.type)||file.size>32*1024*1024))
    throw new Error('32MB 이하의 JPG·PNG·WebP 사진을 선택하세요.');
  const url=typeof file==='string'?file:URL.createObjectURL(file);
  if(typeof file==='string'&&!/^data:image\/(jpeg|png|webp);base64,/.test(file))throw new Error('포함된 사진을 확인하세요.');
  try{
    const img=new Image();img.src=url;
    await img.decode().catch(()=>{throw new Error('사진을 읽을 수 없습니다. JPG 또는 PNG로 열어 주세요.');});
    const w=img.naturalWidth,h=img.naturalHeight;
    if(w*h>64000000||Math.min(w,h)<120)throw new Error('가로·세로 120px 이상, 6,400만 화소 이하의 사진을 선택하세요.');
    const k=Math.min(1,2400/Math.max(w,h));
    const width=Math.round(w*k),height=Math.round(h*k);
    const ctx=raster(width,height);
    ctx.drawImage(img,0,0,width,height);
    return {width,height,rgba:ctx.getImageData(0,0,width,height).data};
  }finally{if(typeof file!=='string')URL.revokeObjectURL(url);}
}
function buttonDownload(c:HTMLCanvasElement,name:string,onError:(s:string)=>void){
  c.toBlob(blob=>{
    if(!blob){onError('파일 저장에 실패했습니다.');return;}
    const a=document.createElement('a'),url=URL.createObjectURL(blob);
    a.href=url;a.download='LV-LAB_'+name+'.png';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  },'image/png');
}
function Plate({canvas,label}:{canvas:HTMLCanvasElement;label:string}){
  return <div role="img" aria-label={label} className={css.plate} ref={el=>{
    if(el&&el.firstChild!==canvas)el.replaceChildren(canvas);
  }}/>;
}
function marks(el:HTMLCanvasElement,p:Point[],front:boolean,active=-1){
  const ctx=el.getContext('2d')!,r=Math.max(6,Math.min(el.width,el.height)*.022);
  const half=front?2:3;
  ctx.lineWidth=Math.max(1,r*.14);
  for(let i=0;i<p.length;i++){
    const [x,y]=p[i];ctx.strokeStyle='#e4fdff';
    for(const j of [i>=half?i-half:-1,i%half?i-1:-1]){
      if(j<0)continue;
      ctx.beginPath();ctx.moveTo(...p[j]);ctx.lineTo(x,y);ctx.stroke();
    }
  }
  p.forEach(([x,y],i)=>{
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);
    ctx.fillStyle=i===active?'#9e3600':i<half?'#086354':'#284592';
    ctx.fill();ctx.strokeStyle='white';ctx.stroke();
    ctx.font='bold '+Math.round(1.3*r)+'px Arial';ctx.fillStyle='white';
    ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(i+1),x,y+.06*r);
  });
}
function comparisonSheet(images:HTMLCanvasElement[],labels:string[],note:string,roofs:HTMLCanvasElement[]){
  const w=Math.min(1050,images[0].width),h=Math.round(images[0].height*w/images[0].width);
  const gap=24;
  const extra=Math.round(w*roofs[0].height/roofs[0].width),ctx=raster(w*3+4*gap,h+extra+242);
  ctx.fillStyle='#f5f6f3';ctx.fillRect(0,0,ctx.canvas.width,ctx.canvas.height);
  const font=Math.min(34,Math.max(14,w*.044));
  ctx.font='bold '+font+'px sans-serif';ctx.fillStyle='#154a3d';
  ctx.fillText('LV LAB    /    05-3    '+note,gap,57,ctx.canvas.width-2*gap);
  images.forEach((c,i)=>{
    const x=gap+(w+gap)*i;
    ctx.drawImage(c,x,86,w,h);
    ctx.font='bold '+font*.87+'px sans-serif';ctx.fillText(labels[i],x,h+136,w);
    ctx.drawImage(roofs[i],x,h+164,w,extra);
  });
  ctx.font=font*.69+'px sans-serif';ctx.fillStyle='#465b53';
  ctx.fillText('아래는 동일 배율의 증축부 확대입니다. 지붕 경사와 증축층 창호는 반영하지 않았습니다. 치수는 원도면에서 확인하세요.',gap,h+extra+214,ctx.canvas.width-gap*2);
  return ctx.canvas;
}

function Results({source,study,options}:{source:Source;study:BuildingStudy;options:PhotoOptions}){
  const [zoom,enlarge]=useState(true);
  const [right,choose]=useState(1),[left,from]=useState(0),[ratio,change]=useState(50);
  const [error,report]=useState('');
  const state=useMemo(()=>{
    try{
      const run=matchPhoto(study,source,options);
      const images=[surface(source),...run.variants.map(l=>surface({...source,rgba:l.pixels}))];
      const {x,y,w,h}=run.crop,k=Math.min(5,1240/w,1050/h);
      const roofs=images.map(img=>{
        const ctx=raster(Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k)));
        ctx.drawImage(img,x,y,w,h,0,0,ctx.canvas.width,ctx.canvas.height);
        return ctx.canvas;
      });
      return {run,images,roofs};
    }catch(e){return {error:problem(e)};}
  },[options,source,study]);
  const split=useMemo(()=>{
    if(!state.images)return;
    const selected=zoom?state.roofs:state.images;
    const {width:w,height:h}=selected[0],ctx=raster(w,h);
    ctx.drawImage(selected[left],0,0);
    const x=Math.round(w*ratio/100);
    if(x<w)ctx.drawImage(selected[right],x,0,w-x,h,x,0,w-x,h);
    if(x&&x<w){ctx.fillStyle='white';ctx.fillRect(x-1,0,Math.max(2,w*.002),h);}
    return ctx.canvas;
  },[state,left,right,ratio,zoom]);
  if(!state.images||!split)return <p role="alert">{state.error}</p>;
  const {images,roofs,run}=state;
  const labels=[source.sample?'모델 예시 · 증축 전':'현장사진 · 증축 전',...run.variants.map(v=>v.id+'안　+'+v.add.toFixed(3)+' ㎡')];
  const prefix=source.sample?'ModelTest':'Photo';
  function saveSheet(){
    try{
      const text=source.sample?'모델 예시 비교':'현장사진 증축 비교';
      buttonDownload(comparisonSheet(images,labels,text+(source.credit?'   ·   '+source.credit:''),roofs),prefix+'_Compare',report);
    }catch(e){report(problem(e));}
  }
  return <section aria-label="증축 전후 사진 비교" className={css.results}>
    <h4>{source.sample?'도면 기반 시험 결과 · 실제 현장사진 미사용':'현장사진과 수정안 A·B'}</h4>
    <p role="status">기준점 오차 {run.error.toFixed(2)} px　·　두 안의 외곽 차이 {run.different.toLocaleString('ko-KR')} px</p>
    {run.clipped&&<p role="alert">증축부 일부가 사진 밖에 있습니다. 옥상 위 여백이 더 많은 사진을 권장합니다.</p>}
    <div className={css.cards}>{images.map((c,i)=><figure key={i}>
      <Plate canvas={c} label={labels[i]}/><figcaption>{labels[i]}</figcaption>
      <button type="button" aria-label={labels[i]+' PNG 저장'} onClick={()=>buttonDownload(c,prefix+'_'+study.models[i].id,report)}>PNG 저장</button>
    </figure>)}</div>
    <div className={css.actions}>
      <button type="button" aria-pressed={left===0&&right===1} onClick={()=>{from(0);choose(1);}}>기존 ↔ A안</button>
      <button type="button" aria-pressed={left===0&&right===2} onClick={()=>{from(0);choose(2);}}>기존 ↔ B안</button>
      <button type="button" aria-pressed={left===1} onClick={()=>{from(1);choose(2);}}>A안 ↔ B안</button>
      <button type="button" aria-pressed={zoom} onClick={()=>enlarge(!zoom)}>{zoom?'전체 사진 보기':'증축부 확대'}</button>
      <button type="button" className={css.primary} onClick={saveSheet}>비교표 PNG 저장</button>
    </div>
    <small>{zoom?'두 안의 증축부를 같은 배율로 확대했습니다.':'사진 전체를 표시합니다.'} 아래 경계를 좌우로 움직여 비교하세요.</small>
    <div className={css.wipe}><Plate canvas={split} label="증축 시뮬레이션 겹쳐 보기"/>
      <input type="range" aria-label="전후 비교 경계" min="0" max="100" value={ratio} onChange={e=>change(+e.target.value)}/>
      <div><span>{labels[left]}</span><span>{labels[right]}</span></div>
    </div>
    {run.notes.map(t=><small key={t}>{t}</small>)}
    <small>기존 지붕선 뒤에 숨는 부분은 가립니다. 남아 보이는 옥탑·난간, 나무, 전선 등은 원본과 대조하세요. 두 안의 차이는 위의 외곽선 중첩도에서 확인하세요.</small>
    {error&&<p role="alert">{error}</p>}
  </section>;
}

export default function PhotoMontage({study,initial}:{study:BuildingStudy;initial?:Seed}){
  const [source,show]=useState<Source>(),[notice,tell]=useState(''),[error,report]=useState('');
  const [pose,setPose]=useState<PhotoPose>(initial?.pose??{corner:0,front:false,lower:Math.min(2,study.count),parapet:0});
  const [light,setLight]=useState<PhotoOptions['light']>(initial?.light??'left');
  const [finish,material]=useState<PhotoOptions['finish']>(initial?.finish??'metal');
  const [points,place]=useState<Point[]>(initial?.points??[]),[active,select]=useState(-1);
  const [areas,protect]=useState<Point[][]>(initial?.polygons??[]),[line,trace]=useState<Point[]|null>(null);
  const [saved,backup]=useState<Point[]|null>(null);
  const [drag,move]=useState<number|null>(null);
  const ticket=useRef(0),input=useRef<HTMLInputElement>(null);
  const expected=pose.front?4:6;
  const guide=useMemo(()=>{
    try{
      const g=photoGuide(study,pose),canvas=surface(g);
      marks(canvas,g.points,pose.front);
      return {canvas};
    }catch(e){return {error:problem(e)};}
  },[study,pose]);
  useEffect(()=>{
    if(!initial)return;
    const id=++ticket.current;
    let cancelled=false;
    decode(initial.dataUrl).then(v=>{
      if(!cancelled&&ticket.current===id)show({...v,name:initial.label??'참고 이미지',sample:!!initial.sample,credit:initial.label});
    }).catch(e=>{if(!cancelled&&ticket.current===id)report(problem(e));});
    return ()=>{cancelled=true;};
  },[initial]);
  function reset(p:Point[]=[]){
    place(p);select(-1);backup(null);trace(null);move(null);tell('');report('');
  }
  function clear(){ticket.current++;show(undefined);reset();protect([]);}
  function replace(next:PhotoPose){
    if(next.front!==pose.front)reset();
    setPose(next);tell('');report('');
    if(source?.sample){
      try{
        const g=photoGuide(study,next,960,1200);
        protect([]);reset(g.points.map(([x,y])=>[Math.round(x),Math.round(y)]));
        show({...g,name:'현재 3D 모델의 가상 시점',sample:true});
      }catch(e){report(problem(e));}
    }
  }
  async function loadFile(file:File|string){
    const id=++ticket.current;
    tell('사진 여는 중…');report('');
    try{
      const raster=await decode(file);
      if(id!==ticket.current)return;
      reset();protect([]);show({...raster,name:typeof file==='string'?'붙여넣은 사진':file.name,sample:false});
    }catch(e){if(id===ticket.current){tell('');report(problem(e));}}
  }
  function sample(){
    try{
      const g=photoGuide(study,pose,960,1200);
      ticket.current++;protect([]);reset(g.points.map(([x,y])=>[Math.round(x),Math.round(y)]));
      show({...g,name:'현재 3D 모델의 가상 시점',sample:true});
    }catch(e){report(problem(e));}
  }
  const canvas=useMemo(()=>{
    if(!source)return;
    const el=surface(source),ctx=el.getContext('2d')!;
    for(const poly of [...areas,...(line?[line]:[])]){
      if(!poly.length)continue;
      ctx.lineWidth=Math.max(2,el.width*.003);ctx.strokeStyle='#f07826';
      ctx.fillStyle='rgba(255,168,74,.26)';ctx.beginPath();
      poly.forEach(([x,y])=>ctx.lineTo(x,y));
      if(poly!==line)ctx.closePath();
      ctx.fill();ctx.stroke();
      poly.forEach(([x,y])=>{ctx.beginPath();ctx.arc(x,y,ctx.lineWidth*2,0,Math.PI*2);ctx.fillStyle='#e36209';ctx.fill();});
    }
    if(!line)marks(el,points,pose.front,active);
    return el;
  },[areas,line,source,points,active,pose.front]);
  const options=useMemo(()=>({points,pose,finish,light,polygons:areas}),[points,pose,finish,light,areas]);
  function setPin(i:number,p:Point){
    const next=points.slice();next[i]=p;place(next);select(i);tell('');report('');backup(null);
  }
  function pixel(e:PointerEvent<HTMLDivElement>):Point{
    const rect=e.currentTarget.getBoundingClientRect();
    return [Math.min(source!.width,Math.max(0,Math.round((e.clientX-rect.left)*source!.width/rect.width))),
      Math.min(source!.height,Math.max(0,Math.round((e.clientY-rect.top)*source!.height/rect.height)))];
  }
  function pointer(e:PointerEvent<HTMLDivElement>){
    if(!source||e.button!==0)return;
    const p=pixel(e);
    if(line){if(line.length<160)trace([...line,p]);return;}
    const at=points.findIndex(([x,y])=>Math.hypot(p[0]-x,p[1]-y)<.037*Math.min(source.width,source.height));
    const i=at>=0?at:points.length<expected?points.length:active;
    if(i<0)return;
    if(at===-1)setPin(i,p);
    select(i);move(i);e.currentTarget.setPointerCapture(e.pointerId);
  }
  function keyboard(e:KeyboardEvent<HTMLDivElement>){
    if(active<0||!source||line)return;
    const v:Record<string,Point>={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};
    const d=v[e.key];if(!d)return;
    e.preventDefault();
    const [x,y]=points[active],k=e.shiftKey?5:1;
    setPin(active,[Math.max(0,Math.min(source.width,x+d[0]*k)),Math.max(0,Math.min(source.height,y+d[1]*k))]);
  }
  function align(){
    if(!source)return;
    if(saved){place(saved);backup(null);tell('지정한 위치로 되돌렸습니다.');return;}
    let out;
    try{out=snapPhotoPoints(source.rgba,source.width,source.height,points);}
    catch(e){report(problem(e));return;}
    if(out.adjusted){backup(points);place(out.points);}
    tell(out.adjusted?'기준점 '+out.adjusted+'곳을 주변 외벽선에 맞췄습니다.':'뚜렷한 외벽선을 찾지 못해 기준점을 유지했습니다.');
  }
  return <section className={css.montage} aria-label="현장사진 증축 시뮬레이션"
    onPaste={e=>{
      const f=e.clipboardData.files[0];
      if(f){e.preventDefault();void loadFile(f);return;}
      if(e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement)return;
      const s=e.clipboardData.getData('text/plain').trim();
      if(s.length<44000000&&/^data:image\/(jpeg|png|webp);base64,[a-zA-Z0-9+/]+=*$/.test(s)){
        e.preventDefault();void loadFile(s);
      }
    }}
    onDrop={e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(f)void loadFile(f);}}
    onDragOver={e=>e.preventDefault()}>
    <h3>05-3　현장사진 증축 시뮬레이션</h3>
    <p>사진에서 건물 모서리를 짚으면 두 수정안의 증축층만 같은 시점에 합성합니다. 원본과 도면은 이 기능에서 외부로 전송하지 않습니다.</p>
    <div className={css.upload} tabIndex={0}>
      <input hidden type="file" ref={input} aria-label="현장사진 파일" accept="image/jpeg,image/png,image/webp" onChange={e=>{
        const f=e.target.files?.[0];e.target.value='';if(f)void loadFile(f);
      }}/>
      <button type="button" className={css.primary} onClick={()=>input.current?.click()}>{source?'사진 바꾸기':'현장사진 열기'}</button>
      <button type="button" onClick={sample}>3D 모델로 시험</button>
      {source&&<button type="button" onClick={clear}>사진 닫기</button>}
      <small>{source?source.name+' · '+source.width+' × '+source.height:'사진을 끌어 놓거나 여기를 클릭한 뒤 Ctrl+V · JPG, PNG, WebP · 최대 32MB'}</small>
      <small>옥상 위에 한 층만큼 여백이 있는 사진을 사용하세요. 긴 변 2,400px 이내로 처리합니다.</small>
    </div>
    {error&&<p role="alert">{error}</p>}
    {guide.error&&<p role="alert">{guide.error}</p>}
    {source?.sample&&<p className={css.warning}>실제 현장사진이 아닌 5-2 모델로 시험 중입니다. 사진을 열면 기준점을 새로 지정합니다.</p>}
    {source&&canvas&&guide.canvas&&<>
      <div className={css.controls}>
        <label>보이는 면<select value={pose.front?'one':'two'} onChange={e=>replace({...pose,front:e.target.value==='one'})}>
          <option value="two">두 면 · 6점</option><option value="one">한 면 · 4점</option></select></label>
        <label>{pose.front?'평면에서 보는 면':'평면에서 가까운 꼭짓점'}<select value={pose.corner} onChange={e=>replace({...pose,corner:+e.target.value})}>
          {(pose.front?faceLabels:cornerLabels).map((s,i)=><option key={s} value={i}>{s}</option>)}</select></label>
        <label>아래 기준선<select value={pose.lower} onChange={e=>replace({...pose,lower:+e.target.value})}>
          {study.models[0].floors.filter(f=>f.role==='existing').map(f=><option key={f.floor} value={f.floor}>{f.floor}층 바닥 · {f.bottom}m</option>)}</select></label>
        <label>난간 높이 (m)<input type="number" min={0} max={2.5} step={.05} value={pose.parapet}
          onChange={e=>replace({...pose,parapet:+e.target.value})}/></label>
      </div>
      <small>그림과 사진의 창 배치가 맞는 방향을 선택하세요. 사진의 맨 위 선이 난간이면 지붕 바닥에서 난간 상단까지의 높이를 입력하세요. 아래 기준선은 최상층 외벽을 수직으로 내린 위치입니다.</small>
      <div className={css.pair}>
        <div><strong>① 모델 기준점</strong><Plate canvas={guide.canvas} label="건물 모서리 기준점 안내"/></div>
        <div><strong>② {line?'보호할 부분의 테두리':points.length===expected?'기준점 위치 조정':(points.length+1)+'번 · '+(points.length<expected/2?'지붕선':'아래 기준선')+' '+order(pose.front)[points.length%(expected/2)]}</strong>
          <div role="group" tabIndex={0} aria-label="사진 기준점 편집" className={css.adjust}
            onPointerDown={pointer} onPointerMove={e=>{if(drag!==null&&e.currentTarget.hasPointerCapture(e.pointerId))setPin(drag,pixel(e));}}
            onLostPointerCapture={()=>move(null)} onPointerUp={()=>move(null)} onPointerCancel={()=>move(null)} onKeyDown={keyboard}>
            <Plate canvas={canvas} label="현장사진 기준점"/>
          </div>
        </div>
      </div>
      <small>번호 순서로 클릭하세요. 선택한 점은 드래그하거나 방향키로 1px씩 옮길 수 있습니다. Shift와 함께 누르면 5px씩 이동합니다.</small>
      <details className={css.coordinateBox}>
        <summary>기준점 좌표 직접 입력</summary>
        <small>사진 왼쪽 위가 원점입니다. 위쪽부터 왼쪽 순서로 각 점의 X, Y를 한 줄씩 입력하세요. 단위는 현재 사진의 픽셀입니다.</small>
        <textarea key={JSON.stringify(points)} aria-label="기준점 좌표" rows={expected} autoComplete="off"
          defaultValue={points.map(p=>p.map(v=>Number(v.toFixed(2))).join(', ')).join('\n')}/>
        <button type="button" onClick={e=>{
          const s=e.currentTarget.parentElement?.querySelector('textarea')?.value??'';
          const rows=s.trim().split(/\r?\n/).map(row=>row.trim().split(/[,\s]+/).map(Number));
          if(rows.length!==expected||rows.some(p=>p.length!==2||!p.every(Number.isFinite)||p[0]<0||p[0]>source.width||p[1]<0||p[1]>source.height)){
            report('사진 범위 안의 좌표를 '+expected+'줄 입력하세요.');return;
          }
          reset(rows as Point[]);
        }}>좌표 적용</button>
      </details>
      <div className={css.actions}>
        {line?<>
          <button type="button" onClick={()=>trace(line.slice(0,-1))} disabled={!line.length}>꼭짓점 취소</button>
          <button type="button" onClick={()=>{protect([...areas,line]);trace(null);}} disabled={line.length<3}>보호 영역 적용</button>
          <button type="button" onClick={()=>trace(null)}>그리기 취소</button>
        </>:<>
          <button type="button" disabled={!points.length} onClick={()=>reset(points.slice(0,-1))}>한 점 취소</button>
          <button type="button" onClick={()=>reset()}>기준점 초기화</button>
          <button type="button" onClick={align} disabled={points.length!==expected}>{saved?'자동 보정 취소':'외벽선에 맞추기'}</button>
          <button type="button" disabled={areas.length>=40} onClick={()=>trace([])}>가림 영역 그리기</button>
          {!!areas.length&&<button type="button" onClick={()=>protect(areas.slice(0,-1))}>마지막 영역 삭제</button>}
        </>}
      </div>
      <small>가림 영역은 사진의 전선·나뭇가지나 앞 건물을 그대로 남깁니다. 세 점 이상으로 외곽을 둘러 그리세요. 현재 {areas.length}곳을 보호합니다.</small>
      <div className={css.controls}>
        <label>증축부 외장재<select value={finish} onChange={e=>material(e.target.value as PhotoOptions['finish'])}>
          <option value="metal">징크</option><option value="stone">석재</option><option value="brick">벽돌</option><option value="white">백색 미장</option></select></label>
        <label>사진 속 햇빛<select value={light} onChange={e=>setLight(e.target.value as PhotoOptions['light'])}>
          <option value="left">왼쪽</option><option value="right">오른쪽</option><option value="flat">흐림</option></select></label>
      </div>
      {!source.sample&&<label className={css.credit}>촬영 정보 또는 출처
        <input type="text" value={source.credit??''} maxLength={100} placeholder="비교표에 함께 표시할 내용"
          onChange={e=>show({...source,credit:e.target.value})}/></label>}
      {drag===null&&!line&&points.length===expected&&<Results source={source} study={study} options={options}/>}
    </>}
    {notice&&<p role="status">{notice}</p>}
  </section>;
}
