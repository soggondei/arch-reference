import type {PDFPageProxy} from 'pdfjs-dist';
import type {EvidencePdf} from './cad-evidence-text';
import {guidelineText} from './guideline-pdf';

type Progress=(name:string,current:number,total:number)=>void;
const mb=1024*1024;
async function wait<T>(task:Promise<T>,signal:AbortSignal,ms:number){
  let timeout:ReturnType<typeof setTimeout>|undefined;
  let cancel:(()=>void)|undefined;
  try{
    return await Promise.race([task,new Promise<never>((_,reject)=>{
      timeout=setTimeout(()=>reject(new Error('PDF 읽기 시간이 초과됐습니다. 파일을 나눠 주세요.')),ms);
      cancel=()=>reject(signal.reason);
      signal.addEventListener('abort',cancel,{once:true});
      if(signal.aborted)cancel();
    })]);
  }finally{
    clearTimeout(timeout);
    if(cancel)signal.removeEventListener('abort',cancel);
  }
}

async function extract(page:PDFPageProxy){
  try{
    const view=page.getViewport({scale:1});
    const {items}=await page.getTextContent();
    const pieces=[];
    for(const item of items){
      if(!('str' in item)||!item.str)continue;
      const [x,y]=view.convertToViewportPoint(item.transform[4],item.transform[5]);
      pieces.push({x,y,width:item.width,height:item.height||10,text:item.str});
    }
    return guidelineText(pieces);
  }finally{page.cleanup();}
}

// Read sequentially and retain only text, never an open PDF or an upload URL.
export async function readEvidencePdfs(files:File[],signal:AbortSignal,progress?:Progress):Promise<EvidencePdf[]>{
  signal.throwIfAborted();
  if(!files.length||files.length>12||files.reduce((s,f)=>s+f.size,0)>240*mb)
    throw new Error('구조자료는 PDF 1~12개, 합계 240MB까지 대조할 수 있습니다.');
  if(new Set(files.map(f=>f.name.normalize('NFC').toLowerCase())).size!==files.length)
    throw new Error('이름이 같은 PDF가 있습니다. 개정번호 등으로 파일을 구분해 주세요.');
  for(const f of files){
    if(!f.size||f.size>120*mb||!(await f.slice(0,1024).text()).includes('%PDF-'))
      throw new Error(f.name+' 파일을 확인하세요. 120MB 이하의 PDF 원본이 필요합니다.');
  }
  signal.throwIfAborted();
  const base=window.location.origin+'/pdfjs/',url=base+'pdf.min.mjs';
  const lib:typeof import('pdfjs-dist')=await wait(
    import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url).catch(()=>{
      throw new Error('PDF 읽기 도구를 불러오지 못했습니다. 새로고침 후 다시 시도하세요.');
    }),signal,20000);
  lib.GlobalWorkerOptions.workerSrc=base+'pdf.worker.min.mjs';
  const result:EvidencePdf[]=[];
  let count=0,size=0;
  for(const file of files){
    const {name}=file;
    signal.throwIfAborted();
    const data=new Uint8Array(await file.arrayBuffer());
    signal.throwIfAborted();
    const task=lib.getDocument({
      data,cMapUrl:base+'cmaps/',cMapPacked:true,standardFontDataUrl:base+'standard_fonts/',
      wasmUrl:base+'wasm/',iccUrl:base+'iccs/',isEvalSupported:false,stopAtErrors:true,
      maxImageSize:32_000_000,canvasMaxAreaInBytes:32*mb,verbosity:0,
    });
    try{
      const doc=await wait(task.promise.catch(error=>{
        throw new Error(error?.name==='PasswordException'?name+' 파일의 암호를 해제한 뒤 다시 선택하세요.':name+' 파일을 읽을 수 없습니다. 원본을 확인하세요.');
      }),signal,45000);
      count+=doc.numPages;
      if(doc.numPages<1||count>2000)throw new Error('구조자료 PDF는 총 2,000쪽까지 읽을 수 있습니다. 분량을 확인해 주세요.');
      const pages:EvidencePdf['pages']=[];
      progress?.(name,0,doc.numPages);
      for(let page=1;page<=doc.numPages;page++){
        signal.throwIfAborted();
        const text=await wait(doc.getPage(page).then(extract).catch(()=>null),signal,25000);
        signal.throwIfAborted();
        if(text===null)pages.push({page,text:'',issue:'글자 읽기 실패'});
        else{
          const issue=text.length>100000?'앞 10만 자만 대조':undefined;
          size+=Math.min(text.length,100000);
          if(size>12_000_000)throw new Error('구조자료 텍스트가 1,200만 자를 넘습니다. 원본을 나눠 대조하세요.');
          pages.push({page,text:text.slice(0,100000),issue});
        }
        progress?.(name,page,doc.numPages);
      }
      result.push({name,pages});
    }finally{await task.destroy().catch(()=>{});}
  }
  signal.throwIfAborted();
  return result;
}
