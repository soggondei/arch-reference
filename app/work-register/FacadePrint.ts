import type {PhotoOptions,Raster} from '@/lib/photo-study';
import {matchPhoto} from '@/lib/photo-study';
import type {BuildingStudy} from '@/lib/building-study';
import {facadeView} from '@/lib/facade-view';
import {describe,facadePair,type Design,type Look} from '@/lib/facade-series';
import {surface,raster} from './PhotoCanvas';

export type Source=Raster&{sample:boolean;credit?:string};
export function perspective(study:BuildingStudy,job:Design,pose:PhotoOptions['pose']){
  return surface(facadeView(job.model.floors,job.finish,study.material,pose.corner,pose.front));
}
export function streetPair(pair:ReturnType<typeof facadePair>,source:Source,options:PhotoOptions){
  const run=matchPhoto(pair.study,source,{...options,finish:pair.designs[0].finish});
  const {x,y,w,h}=run.crop;
  const photos=run.variants.map(v=>surface({...source,rgba:v.pixels}));
  const full=[surface(source),...photos];
  const crops=full.map(c=>{
    const s=Math.min(6,1280/w,900/h),out=raster(Math.round(w*s),Math.round(h*s));
    out.drawImage(c,x,y,w,h,0,0,out.canvas.width,out.canvas.height);
    return out.canvas;
  });
  return {photos,full,crops,error:run.error,clipped:run.clipped};
}

async function bitmap(url:string){
  const image=new Image();image.src=url;
  await image.decode();
  return image;
}
function fit(ctx:CanvasRenderingContext2D,img:HTMLImageElement|HTMLCanvasElement,x:number,y:number,w:number,h:number){
  const k=Math.min(w/img.width,h/img.height);
  ctx.fillStyle='#edf1ed';ctx.fillRect(x,y,w,h);
  ctx.drawImage(img,x+(w-img.width*k)/2,y+(h-img.height*k)/2,img.width*k,img.height*k);
}

// A fixed camera for the street row. AI and CAD each keep their own aspect
// ratios. Always label the source, even if the selected sample is synthetic.
export async function facadeSheet(study:BuildingStudy,options:PhotoOptions,source:Source|undefined,
  looks:Look[],images:Record<string,string>){
  const block=source?1140:790;
  const ctx=raster(2280,block*looks.length+318);
  ctx.fillStyle='#fafbf8';ctx.fillRect(0,0,ctx.canvas.width,ctx.canvas.height);
  function text(label:string,x:number,y:number,size:number,max=2140,muted=false){
    ctx.fillStyle=muted?'#41594f':'#104939';
    ctx.font=(muted?'400 ':'700 ')+size+'px sans-serif';
    ctx.fillText(label,x,y,max);
  }
  text('LV LAB    /    05-4       '+(study.count+1)+'층 증축 외관 대안',68,82,52);
  text(source?(source.sample?'모델 예시':source.credit||'현장사진 · 출처 미입력')+'    /    아래 사진은 증축부를 같은 배율로 확대한 합성입니다.':'현장사진 미적용 · CAD 기반 근접 시점',68,142,30,2140,true);
  for(const [i,look] of looks.entries()){
    const row=182+i*block;
    const pair=facadePair(study,options.pose,look);
    const street=source?streetPair(pair,source,options):undefined;
    ctx.fillStyle='#b3c8bd';ctx.fillRect(68,row,2140,2);
    text(('0'+(i+1))+'    '+describe(look),68,row+68,42);
    for(const [j,d] of pair.designs.entries()){
      const x=68+j*1086;
      const ai=images[d.id];
      const view=ai?await bitmap(ai):perspective(study,d,options.pose);
      fit(ctx,view,x,row+102,1056,558);
      text(d.model.id+'안   +'+d.model.add.toFixed(3)+' ㎡     /     '+(ai?'AI 근접 실사':'3D 모델'),x,row+714,34,1030);
      text('개구부 '+d.stats.count+'곳 · '+d.stats.area.toFixed(2)+' ㎡    /    창 하단 '+d.stats.sill.toFixed(2)+' m    상단 '+d.stats.head.toFixed(2)+' m',x,row+756,27,1030,true);
    }
    if(street)street.crops.forEach((img,j)=>{
      const x=68+j*724;
      fit(ctx,img,x,row+788,694,275);
      text(['증축 전','A안 합성','B안 합성'][j]+(j&&street.clipped?' · 일부 잘림':''),x,row+1108,27,685,true);
    });
  }
  text('창호는 설계 가정입니다. AI 근접 실사의 형상·창 분할은 3D 모델과 다를 수 있습니다. 치수는 CAD에서 확인하세요.',68,ctx.canvas.height-65,31,2140,true);
  return ctx.canvas;
}
