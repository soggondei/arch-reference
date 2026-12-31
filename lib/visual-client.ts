import { ask } from './pc-client';
import type { MassInput } from './design-mass';

export type RenderSpec=Pick<MassInput,'light'|'material'>&{style:'perspective'|'model'|'diagram'};
export type PhotoAssessment={location:string;part:string;description:string;action:string;trade:string;uncertain:string};

async function browserPhoto(source:Blob|string,signal:AbortSignal){
  signal.throwIfAborted();
  if(source instanceof Blob&&source.size>32*1024*1024)throw new Error('사진을 32MB 이하로 줄여 주세요.');
  if(typeof source==='string'&&!source.startsWith('<svg '))throw new Error('입체도를 다시 만드세요.');
  const url=URL.createObjectURL(typeof source==='string'?new Blob([source],{type:'image/svg+xml'}):source);
  try{
    const image=new Image();image.src=url;
    await image.decode().catch(()=>{throw new Error('이미지를 열 수 없습니다. JPG 또는 PNG로 다시 선택하세요.');});
    signal.throwIfAborted();
    const w=image.naturalWidth,h=image.naturalHeight;
    if(!w||!h||w*h>64000000)throw new Error('이미지를 6,400만 화소 이하로 줄여 주세요.');
    const k=Math.min(1,1600/Math.max(w,h));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(w*k));canvas.height=Math.max(1,Math.round(h*k));
    const ctx=canvas.getContext('2d',{alpha:false});
    if(!ctx)throw new Error('이미지 변환을 지원하는 브라우저로 열어 주세요.');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    for(const quality of [.9,.78,.62]){
      const data=canvas.toDataURL('image/jpeg',quality);
      if(data.startsWith('data:image/jpeg;base64,')&&data.length<2400000)return data.slice(23);
    }
    throw new Error('전송용 이미지가 너무 큽니다. 해상도를 줄여 다시 선택하세요.');
  }finally{URL.revokeObjectURL(url);}
}

async function submit(source:Blob|string,options:{mode:'photo'}|({mode:'render'}&RenderSpec),signal:AbortSignal){
  const image=await browserPhoto(source,signal);
  const check=await (await ask('status',{},signal)).json();
  if(check.visual!==1)throw new Error('이미지 기능을 지원하는 LV LAB PC 연결 프로그램을 실행해 주세요.');
  if(check.busy)throw new Error('PC Codex가 다른 업무를 진행 중입니다. 완료 후 다시 시도하세요.');
  signal.throwIfAborted();
  const {result}=await (await ask('visual',{...options,image},signal)).json();
  signal.throwIfAborted();
  return result;
}

export async function inspectPhoto(image:Blob,signal:AbortSignal):Promise<PhotoAssessment>{
  const out=await submit(image,{mode:'photo'},signal);
  if(['location','part','description','action','trade','uncertain'].some(k=>typeof out?.[k]!=='string'||out[k].length>2000))
    throw new Error('현장사진 분석 결과를 확인해 주세요.');
  return out;
}

export async function renderVisual(source:Blob|string,spec:RenderSpec,signal:AbortSignal){
  const out=await submit(source,{mode:'render',...spec},signal);
  if(typeof out?.png!=='string'||!out.png.startsWith('iVBORw0KGgo')||out.png.length>26_000_000)throw new Error('Codex 생성 이미지를 확인하지 못했습니다.');
  const png='data:image/png;base64,'+out.png;
  const preview=new Image();preview.src=png;
  await preview.decode().catch(()=>{throw new Error('생성된 PNG 파일을 열 수 없습니다.');});
  return png;
}
