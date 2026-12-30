'use client';

import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { CadScan } from '@/lib/cad-client';
import s from './CadAreas.module.css';

type Shape = CadScan['shapes'][number];
type Box = {handle:string; x:number; y:number; w:number; h:number};
type Props = {
  items:Shape[]; signs:ReadonlyMap<string,1|-1>; disabled:boolean;
  focus:string; locate:(handle:string)=>void;
};
const width=620, height=300, margin=20;

// One affine transform for both drawing and hit testing. A range never
// participates in area calculation, even if it appears rectangular.
function layout(items:Shape[], zoom:string) {
  const positioned = items.flatMap(o=>o.bounds?[{handle:o.handle,b:o.bounds}]:[]);
  const target = positioned.find(o=>o.handle===zoom);
  let left=Infinity, bottom=Infinity, right=-Infinity, top=-Infinity;
  for (const {b} of target?[target]:positioned) {
    left=Math.min(left,b[0]); bottom=Math.min(bottom,b[1]);
    right=Math.max(right,b[2]); top=Math.max(top,b[3]);
  }
  const dx=right-left, dy=top-bottom;
  const scale=Math.min(dx>0?(width-2*margin)/dx:Infinity,dy>0?(height-2*margin)/dy:Infinity);
  const boxes:Box[]=[];
  if (Number.isFinite(scale)&&scale>0) {
    const ox=(width-dx*scale)/2, oy=(height-dy*scale)/2;
    for (const {handle,b} of positioned) {
      const x=ox+(b[0]-left)*scale, y=oy+(top-b[3])*scale;
      const x2=ox+(b[2]-left)*scale, y2=oy+(top-b[1])*scale;
      if (x2<0 || y2<0 || x>width || y>height) continue;
      // Keep extreme coordinates beyond the clip, without drawing new edges
      // at the canvas boundary on a magnified view.
      const l=Math.max(x,-8), t=Math.max(y,-8);
      boxes.push({handle,x:l,y:t,w:Math.min(x2,width+8)-l,h:Math.min(y2,height+8)-t});
    }
  }
  return {boxes,zoomed:target?.handle,count:positioned.length};
}

export default function CadBounds({items,signs,disabled,focus,locate}:Props) {
  const [zoom,setZoom]=useState('');
  const canvas=useRef<HTMLCanvasElement>(null);
  const {boxes,zoomed,count}=useMemo(()=>{
    const view=layout(items,zoom);
    if (view.zoomed && focus && !view.boxes.some(b=>b.handle===focus)) return layout(items,'');
    return view;
  },[items,zoom,focus]);
  const active=boxes.find(b=>b.handle===focus);
  useEffect(()=>{
    const ctx=canvas.current?.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(2,0,0,2,0,0);
    ctx.clearRect(0,0,width,height);
    for (const sign of [undefined,1,-1] as const) {
      ctx.strokeStyle=sign===1?'#006952':sign===-1?'#a43b0b':'#708b8b';
      ctx.lineWidth=sign?2.8:1.5;
      ctx.setLineDash(sign===-1?[7,4]:[]);
      for (const b of boxes) {
        if (signs.get(b.handle)!==sign) continue;
        if (b.w<1 && b.h<1) {
          ctx.fillStyle=ctx.strokeStyle;
          ctx.fillRect(b.x-1,b.y-1,2,2);
        } else ctx.strokeRect(b.x,b.y,b.w,b.h);
      }
    }
    if (active) {
      ctx.setLineDash([]);
      ctx.strokeStyle='#2554ac'; ctx.lineWidth=2.4;
      ctx.strokeRect(active.x-4,active.y-4,active.w+8,active.h+8);
      ctx.fillStyle='#2554ac1a'; ctx.fillRect(active.x,active.y,active.w,active.h);
    }
  },[boxes,signs,active]);

  function inspect(event:MouseEvent<HTMLCanvasElement>) {
    if (disabled) return;
    const rect=event.currentTarget.getBoundingClientRect();
    const x=(event.clientX-rect.left)*width/rect.width, y=(event.clientY-rect.top)*height/rect.height;
    const halo=4*width/rect.width;
    const hits=boxes.filter(b=>x>=b.x-halo&&x<=b.x+b.w+halo&&y>=b.y-halo&&y<=b.y+b.h+halo);
    if(!hits.length) { locate(''); return; }
    // Start with small enclosed ranges and cycle identical or nested ranges.
    hits.sort((a,b)=>a.w*a.h-b.w*b.h);
    const next=hits[(hits.findIndex(b=>b.handle===focus)+1)%hits.length];
    locate(next?.handle??'');
  }
  if(!items.length) return null;
  if(!boxes.length) return <p>XY 위치 범위를 읽을 수 없어 목록만 표시합니다.</p>;
  return <section className={s.map} aria-label="도형 위치 범위">
    <div className={s.bar}><b>위치 범위 · {zoomed?'확대 중':boxes.length+'개'}</b>
      <span className={s.key}><span>━ 포함</span><span>┄ 공제</span><span>□ 위치 표시</span></span>
    </div>
    <canvas ref={canvas} width={width*2} height={height*2} role="img"
      aria-label="XY 위치 범위. 목록의 핸들 버튼으로도 도형을 찾을 수 있습니다." onClick={inspect}/>
    <p>사각형은 도형의 X·Y 최솟값과 최댓값을 잇습니다. 실제 윤곽은 CAD에서 확인하세요. 겹친 곳을 다시 누르면 다음 도형을 봅니다.</p>
    {count<items.length&&<p>검색 결과 중 위치 정보가 없는 {items.length-count}개는 목록에만 표시됩니다.</p>}
    {(active||zoomed)&&<div className={s.bar}>
      <strong aria-live="polite">{active?'#'+active.handle:'확대 · #'+zoomed}</strong>
      {active&&active.handle!==zoomed&&<button type="button" onClick={()=>setZoom(active.handle)}>이 범위 확대</button>}
      {zoomed&&<button type="button" onClick={()=>setZoom('')}>전체 보기</button>}
    </div>}
  </section>;
}
