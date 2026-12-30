import { readGuidelinePdf } from './guideline-pdf';
import { extractGuidelineLocally } from './guideline-local';
import { pageBatches, consolidate, validateFindings, type Page, type Findings } from './guideline';

function needsImage(text:string) {
  return text.replace(/\s/g,'').length<65 || /[\uFFFD\uE000-\uF8FF]{2,}/.test(text);
}
function pageLabel(batch:Page[]) {
  return batch[0].page+(batch.length>1?'~'+batch[batch.length-1].page:'')+'쪽';
}

export async function analyzeGuide(file:File,ai:boolean,signal:AbortSignal,progress:(s:string)=>void){
  const doc=await readGuidelinePdf(file,signal,(n,t)=>progress('PDF 읽는 중 · '+n+' / '+t+'쪽'));
  const total=doc.pages.length;
  const warnings=new Set(doc.warnings);
  const items:Findings['items']=[];
  const receipts:{model:string;via:string;tokens:number}[]=[];
  let analyzed=0;
  try {
    const pages=doc.pages.map(p=>({...p,...(needsImage(p.text)?{image:'pending'}:{})}));
    const batches=pageBatches(pages);
    let stopped=false;
    for(const batch of batches){
      signal.throwIfAborted();
      const label=pageLabel(batch);
      let ok=false;
      if(ai&&!stopped){
        progress('Codex 분석 중 · '+label+' / 전체 '+total+'쪽');
        try{
          for(const p of batch)if(p.image){
            try{p.image=await doc.render(p.page);}
            catch{
              signal.throwIfAborted();
              delete p.image;
              warnings.add(p.page+'쪽 이미지를 읽지 못했습니다. 원문을 직접 대조하세요.');
            }
          }
          const readable=batch.filter(p=>p.text.trim()||p.image);
          if(!readable.length)continue;
          const res=await fetch('/api/guideline-analysis',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({pages:readable}),signal,cache:'no-store'});
          const value=await res.json().catch(()=>null);
          if(!res.ok || !value){
            if([401,402,403,429,503].includes(res.status))stopped=true;
            throw new Error(value?.error || '분석 서버의 응답을 받지 못했습니다.');
          }
          // Reject anything outside this batch, including unexpected API responses.
          const result=validateFindings(value,readable);
          if(typeof value.receipt?.model==='string'&&typeof value.receipt?.via==='string')receipts.push(value.receipt);
          items.push(...result.items);
          for(const w of result.warnings)warnings.add(w);
          analyzed+=readable.length;
          ok=true;
        }catch(e){
          signal.throwIfAborted();
          warnings.add(label+' · '+(e instanceof Error?e.message:'Codex 분석 실패'));
        }
      }
      if(!ok){
        const local=validateFindings(extractGuidelineLocally(batch),batch.map(({page,text})=>({page,text})));
        items.push(...local.items);
        for(const warning of local.warnings)warnings.add(warning);
        const scans=batch.filter(p=>p.image).map(p=>p.page);
        if(scans.length)warnings.add(scans.join(', ')+'쪽은 글자가 적거나 스캔된 쪽입니다. 기기 추출에서 빠진 내용이 있는지 확인하세요.');
      }
      for(const p of batch)delete p.image;
    }
    if(analyzed<total)warnings.add((total-analyzed)+'쪽은 Codex가 분석하지 못했거나 기기 추출만 사용했습니다. 원문의 표, 스캔 이미지와 예외 조건은 직접 대조하세요.');
    const unique=consolidate(items);
    if(unique.length>80)warnings.add('후보가 많아 처음 80개만 표시합니다. 자료를 나눠서 확인하세요.');
    return {items:unique.slice(0,80),warnings:[...warnings],total,analyzed,receipts};
  }finally{doc.close();}
}
