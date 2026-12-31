import type {Raster} from '@/lib/photo-study';
import css from './PhotoMontage.module.css';

export function raster(w:number,h:number){
  const el=document.createElement('canvas');
  el.width=w;el.height=h;
  const ctx=el.getContext('2d');
  if(!ctx)throw new Error('이미지를 표시할 수 없습니다. 다른 브라우저에서 열어 주세요.');
  return ctx;
}
export function surface({width:w,height:h,rgba}:Raster){
  const ctx=raster(w,h);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba),w,h),0,0);
  return ctx.canvas;
}
export function buttonDownload(c:HTMLCanvasElement,name:string,onError:(s:string)=>void){
  c.toBlob(blob=>{
    if(!blob){onError('파일 저장에 실패했습니다.');return;}
    const a=document.createElement('a'),url=URL.createObjectURL(blob);
    a.href=url;a.download='LV-LAB_'+name+'.png';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  },'image/png');
}
export function Plate({canvas,label}:{canvas:HTMLCanvasElement;label:string}){
  return <div role="img" aria-label={label} className={css.plate} ref={el=>{
    if(el&&el.firstChild!==canvas)el.replaceChildren(canvas);
  }}/>;
}
