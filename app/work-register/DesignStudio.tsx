'use client';
import {useEffect,useRef,useState} from 'react';
import Image from 'next/image';
import {massSvg,type MassInput} from '@/lib/design-mass';
import {MAX_DESIGN_BYTES,parseDesignSource,type DesignSource} from '@/lib/design-source';
import {inspectPhoto,renderVisual,type RenderSpec,type PhotoAssessment} from '@/lib/visual-client';
import css from './DesignStudio.module.css';

type Entry={name:string;geometry?:DesignSource;file?:File;url?:string};
type Take={id:string;source:string;label:string;png:string;date:string;reason:string;chosen:boolean};
const styles={model:'건축 모형',perspective:'실사 투시도',diagram:'공모 다이어그램'} as const;
const finishes={stone:'석재',brick:'벽돌',metal:'금속',white:'백색 미장'} as const;
const tones={day:'주간',evening:'해질녘'} as const;
const fields:Record<keyof PhotoAssessment,string>={location:'위치',trade:'공종',part:'부위',description:'관찰 내용',action:'보완 요청 초안',uncertain:'추가 확인'};
const sample:DesignSource={title:'연습용 매스',variant:'가상 예제',outer:[[0,0],[9,0],[9,4],[5,4],[5,6],[0,6]],height:4,lower:0};
const entry=(g:DesignSource):Entry=>({name:g.title+' · '+g.variant,geometry:g});
const svgURL=(svg:string)=>'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
function save(text:string,name:string,type:string){
  const a=document.createElement('a');a.download=name;
  const url=URL.createObjectURL(new Blob([text],{type}));a.href=url;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function preview(src:string,alt:string){
  return <Image unoptimized src={src} width={1280} height={900} alt={alt}/>;
}
function options<T extends string>(items:Record<T,string>){
  return (Object.keys(items) as T[]).map(k=><option key={k} value={k}>{items[k]}</option>);
}
function shape(g:DesignSource|undefined,rise:string,view:MassInput['view'],spec:RenderSpec){
  if(!g)return {};
  try{
    const height=Number(rise);
    if(!Number.isFinite(height)||height<.01||height>g.height+.000001)throw new Error('증축부 높이는 전체 높이 안에서 입력하세요.');
    return {svg:massSvg({outer:g.outer,height,lower:0,view,material:spec.material,light:spec.light})};
  }catch(e){return {issue:(e as Error).message};}
}
function initialRise(g?:DesignSource){return g?.lower===undefined?'':String(Number((g.height-g.lower).toFixed(4)));}
const assessment=(a:PhotoAssessment)=>(Object.keys(fields) as (keyof PhotoAssessment)[]).map(k=>fields[k]+'  '+(a[k]||'미확인')).join('\n');
export default function DesignStudio({live}:{live?:DesignSource}){
  const [sources,setSources]=useState<Entry[]>([]),[index,setIndex]=useState(0);
  const [pasted,setPasted]=useState('');
  const [angle,setAngle]=useState<MassInput['view']>(0),[heights,setHeights]=useState<Record<string,string>>({});
  const [spec,setSpec]=useState<RenderSpec>({style:'model',material:'brick',light:'day'});
  const [error,setError]=useState(''),[busy,setBusy]=useState('');
  const [takes,setTakes]=useState<Take[]>([]),[photo,setPhoto]=useState<PhotoAssessment>();
  const work=useRef<AbortController|null>(null),urls=useRef(new Set<string>());
  const source=live?entry(live):sources[index],g=source?.geometry;
  const key=JSON.stringify(g??index);
  const rise=heights[key]??initialRise(g);
  const {svg,issue}=shape(g,rise,angle,spec);
  const src=svg?svgURL(svg):source?.url;
  const settings=[styles[spec.style],finishes[spec.material],tones[spec.light],g?'증축부 '+rise+'m · 시점 '+(angle+1):'입력 이미지'].join(' / ');
  const current=source?.name+' / '+settings;
  const fileName=(s:string)=>s.replace(/[\\/:*?"<>|\p{Cc}]/gu,'_').slice(0,110);
  useEffect(()=>{
    const all=urls.current;
    return ()=>{work.current?.abort();for(const u of all)URL.revokeObjectURL(u);};
  },[]);
  useEffect(()=>()=>work.current?.abort(),[key]);
  function choose(i:number){setIndex(i);setPhoto(undefined);setError('');}
  function release(){
    for(const u of urls.current)URL.revokeObjectURL(u);
    urls.current.clear();
  }
  async function open(files:File[],append=false){
    if(!files.length||busy)return;
    setBusy('선택한 자료를 확인하고 있습니다.');setError('');
    const next:Entry[]=[];
    try{
      const keep=append&&sources.every(x=>x.geometry!==sample)?sources:[];
      if(files.length+keep.length>4)throw new Error('자료를 최대 4개까지 비교할 수 있습니다. 목록을 비운 뒤 다시 추가하세요.');
      for(const f of files){
        if(/\.txt$/i.test(f.name)){
          if(f.size>MAX_DESIGN_BYTES)throw new Error('1MB 이하의 수정안 검토표를 선택하세요.');
          next.push(entry(parseDesignSource(await f.text())));
        }else{
          if(!['image/jpeg','image/png','image/webp'].includes(f.type)||f.size>32*1024*1024)
            throw new Error('수정안 검토표 TXT 또는 32MB 이하의 JPG·PNG·WebP를 선택하세요.');
          const url=URL.createObjectURL(f);
          next.push({name:f.name,file:f,url});
          const img=new window.Image();img.src=url;await img.decode().catch(()=>{throw new Error('이미지 파일을 열 수 없습니다.');});
        }
      }
      if(!keep.length){release();setHeights({});}
      next.forEach(x=>{if(x.url)urls.current.add(x.url);});
      setSources([...keep,...next]);choose(keep.length);setPasted('');
    }catch(e){next.forEach(x=>{if(x.url)URL.revokeObjectURL(x.url);});setError((e as Error).message);}
    finally{setBusy('');}
  }
  async function run(mode:'photo'|'render'){
    const original=svg||source?.file;
    if(!original||busy||work.current)return;
    const ctl=new AbortController();work.current=ctl;
    setError('');setBusy(mode==='photo'?'현장 기록 초안을 작성하는 중입니다.':'PC Codex가 시안을 만드는 중입니다. 수 분이 걸릴 수 있습니다.');
    try{
      if(mode==='photo'&&source.file){
        const result=await inspectPhoto(source.file,ctl.signal);
        ctl.signal.throwIfAborted();setPhoto(result);
      }else if(mode==='render'){
        const png=await renderVisual(original,spec,ctl.signal);
        ctl.signal.throwIfAborted();
        const record={id:crypto.randomUUID(),source:source.name,label:current,png,date:new Date().toLocaleString('ko-KR'),reason:'',chosen:false};
        setTakes(prev=>[record,...prev]);
      }
    }catch(e){if(!ctl.signal.aborted)setError((e as Error).message);}
    finally{if(work.current===ctl){work.current=null;setBusy('');}}
  }
  function update(id:string,value:Partial<Take>){
    setTakes(old=>old.map(v=>v.id===id?{...v,...value}:v));
  }
  return <section className={css.studio} aria-label="건축 시안 작업실">
    {!live&&<>
      <div className={css.open} onDragOver={e=>e.preventDefault()} onDrop={e=>{
        e.preventDefault();if(!busy)void open(Array.from(e.dataTransfer.files),true);
      }}>
        <div><b>04-5 검토표 또는 이미지 불러오기</b>
          <p>수정안 검토표 TXT, 모델 캡처 또는 현장사진을 최대 4개까지 선택하거나 이곳에 끌어 놓으세요.</p>
          <input aria-label="수정안 검토표 또는 사진" type="file" multiple accept=".txt,.jpg,.jpeg,.png,.webp" disabled={!!busy}
            onChange={e=>{const list=Array.from(e.currentTarget.files??[]);e.currentTarget.value='';void open(list,true);}}/>
        </div>
        {!sources.length?<button type="button" disabled={!!busy} onClick={()=>{setSources([entry(sample)]);choose(0);setHeights({});}}>가상 예제로 보기</button>:
          <button type="button" disabled={!!busy} onClick={()=>{release();setSources([]);setHeights({});setPasted('');choose(0);}}>입력 목록 비우기</button>}
      </div>
      <details className={css.paste}>
        <summary>검토표 본문 또는 이미지 붙여넣기</summary>
        <p>검토표 원문을 붙여넣고 추가하세요. 캡처한 이미지는 이 칸에 붙여넣으면 바로 목록에 들어갑니다. PC Codex는 별도 버튼으로 실행합니다.</p>
        <textarea aria-label="검토표 본문 또는 캡처 이미지" placeholder="여기에 붙여넣기 (Ctrl+V)" value={pasted} disabled={!!busy}
          onChange={e=>setPasted(e.target.value)} onPaste={e=>{
            const files=Array.from(e.clipboardData.files);
            if(files.length){e.preventDefault();void open(files,true);}
          }}/>
        <button type="button" disabled={!pasted.trim()||!!busy}
          onClick={()=>void open([new File([pasted],'검토표.txt',{type:'text/plain'})],true)}>검토표 추가</button>
      </details>
      {sources.length>1&&<div className={css.tabs}>{sources.map((s,i)=><button type="button" key={i} disabled={!!busy} aria-pressed={index===i}
        onClick={()=>choose(i)}>{i+1} · {s.geometry?.variant||s.name}</button>)}</div>}
    </>}
    {source&&<>
      <div className={css.layout}>
        <figure className={css.figure}>
          {src?preview(src,g?'선택한 외곽선으로 만든 증축부 입체도':'선택한 사진 또는 모델 이미지'):<p>{issue}</p>}
          <figcaption><strong>{source.name}</strong>
            {g&&<span>외곽 {g.outer.length}점{g.area?' · 증축 추정 '+g.area.toFixed(3)+'㎡':''} · 증축부만 표현</span>}
          </figcaption>
        </figure>
        <div className={css.controls}>
          <h3>{g?'증축부 입체도':'건축 이미지 시안'}</h3>
          {g&&<>
            <label>증축부 높이 (m)<input type="number" step="0.01" min="0.01" max={g.height} value={rise}
              disabled={!!busy} onChange={e=>setHeights({...heights,[key]:e.target.value})}/></label>
            <small>{g===sample?'검토용 가상 도형':g.lower===undefined?'도면에서 증축 높이를 확인해 입력하세요.':'전체 '+g.height+'m − 기존 '+g.lower+'m · 초기값 '+initialRise(g)+'m'}</small>
            <div className={css.tabs}>{[0,1,2,3].map(v=><button key={v} disabled={!!busy} type="button" aria-pressed={angle===v}
              onClick={()=>setAngle(v as MassInput['view'])}>시점 {v+1}</button>)}</div>
          </>}
          <label>외장재<select value={spec.material} disabled={!!busy} onChange={e=>setSpec({...spec,material:e.target.value as RenderSpec['material']})}>{options(finishes)}</select></label>
          <label>빛<select value={spec.light} disabled={!!busy} onChange={e=>setSpec({...spec,light:e.target.value as RenderSpec['light']})}>{options(tones)}</select></label>
          {svg&&<button type="button" onClick={()=>save(svg,fileName(current)+'.svg','image/svg+xml')}>입체도 SVG 저장</button>}
          <label>AI 표현<select value={spec.style} disabled={!!busy} onChange={e=>setSpec({...spec,style:e.target.value as RenderSpec['style']})}>{options(styles)}</select></label>
          <button className="primary" type="button" disabled={!!busy||!src||takes.length>=4} onClick={()=>void run('render')}>PC Codex 시안 생성</button>
          {source.file&&<button type="button" disabled={!!busy} onClick={()=>void run('photo')}>PC Codex 현장사진 분석</button>}
        </div>
      </div>
      {g&&sources.filter(s=>s.geometry).length>1&&<details className={css.paste}>
        <summary>같은 시점과 외장재로 입체도 비교</summary>
        <p>각 입체도는 화면에 맞춰 표시합니다. 크기는 치수와 면적으로 비교하세요.</p>
        <div className={css.gallery}>{sources.map(({geometry:m,name},i)=>{
          if(!m)return null;
          const h=heights[JSON.stringify(m)]??initialRise(m);
          const result=shape(m,h,angle,spec);
          return <figure key={i} className={css.figure}>
            {result.svg?preview(svgURL(result.svg),name+' 입체 비교'):<p>{result.issue}</p>}
            <figcaption><strong>{i+1} · {name}</strong>
              <span>{m.area?.toFixed(3)}㎡ 추정{result.svg?' · 높이 '+h+'m':''}</span></figcaption>
          </figure>;
        })}</div>
      </details>}
      <div className={css.info}>
        <b>{g?'입체도는 이 기기에서 만듭니다. ':'전송할 사진에서 개인정보와 기밀을 먼저 가려 주세요. '}</b>
        PC Codex 버튼을 누르면 화면의 {g?'입체도':'이미지'} 한 장을 축소해 연결된 ChatGPT 구독 계정으로 전송합니다. 구독 사용량이 차감될 수 있습니다.
        {g?' 전체 건물·층고·개구부는 별도 확인이 필요합니다.':' 현장사진을 프로젝트에 반영하려면 프로젝트 파일의 사진대지에서 분석하세요.'}
      </div>
    </>}
    {busy&&<div className={css.tabs}><span role="status">{busy}</span>{!busy.startsWith('선택한 자료')&&<button type="button" onClick={()=>work.current?.abort()}>취소</button>}</div>}
    {error&&<p role="alert" className={css.error}>{error}</p>}
    {photo&&<article className={css.draft}><h3>현장 기록 초안</h3>
      <p>사진과 대조해 확인하세요. 현장 상태와 보완 방법은 담당자가 판단합니다.</p>
      <dl>{(Object.keys(fields) as (keyof PhotoAssessment)[]).map(k=><div key={k}><dt>{fields[k]}</dt><dd>{photo[k]||'미확인'}</dd></div>)}</dl>
      <button type="button" onClick={()=>save('현장 기록 초안 · 담당자 검토 전\n'+source.name+'\n'+assessment(photo),'현장기록_초안.txt','text/plain;charset=utf-8')}>기록 초안 저장</button>
    </article>}
    {!!takes.length&&<>
      <h3>생성 시안 비교 · {takes.length} / 4</h3>
      <p>AI 시안은 구상용입니다. 치수·형태가 달라질 수 있어 법규 검토에 사용하지 않습니다. 화면을 나가기 전에 이미지와 채택 기록을 저장하세요.</p>
      <div className={css.gallery}>{takes.map(t=><article key={t.id}>
        {preview(t.png,'AI 시안 · '+t.label)}
        <strong>{t.label}</strong><small>{t.date}</small>
        <label>채택 또는 보류 사유<textarea value={t.reason} maxLength={400} onChange={e=>update(t.id,{reason:e.target.value})}/></label>
        <div className={css.tabs}>
          <button type="button" aria-pressed={t.chosen} onClick={()=>update(t.id,{chosen:!t.chosen})}>{t.chosen?'채택 취소':'시안 채택'}</button>
          <a href={t.png} download={fileName(t.label)+'_'+t.id.slice(0,6)+'.png'}>PNG 저장</a>
          <button type="button" onClick={()=>{if(window.confirm('이 화면에서 시안을 뺄까요? 저장하지 않은 시안과 메모가 사라집니다.'))setTakes(prev=>prev.filter(v=>v.id!==t.id));}}>목록에서 빼기</button>
        </div>
      </article>)}</div>
      <button type="button" onClick={()=>save(takes.map(t=>[t.chosen?'채택':'보류',t.label,t.date,t.reason||'사유 미기록',fileName(t.label)+'_'+t.id.slice(0,6)+'.png'].join('\n')).join('\n\n'),'건축시안_비교기록.txt','text/plain;charset=utf-8')}>시안 비교 기록 저장</button>
    </>}
  </section>;
}
