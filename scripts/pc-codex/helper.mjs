import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, lstat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { analyze, validJob, validAmendment, PcError } from './analysis.mjs';
import { streamCad, validCadJob } from './cad.mjs';
import { visualJob, visual } from './visual.mjs';

const origin='https://arch-reference.vercel.app';
const port=43877;
const address='127.0.0.1';
const localPairing=new URL('paired-browser',import.meta.url);
// An optional file deliberately placed next to the program by its Windows user.
// Never accept a path, URL or executable name from a web page.
const pending=new URL('guideline.pdf',import.meta.url);
async function hasPdf(){
  const f=await lstat(pending).catch(()=>null);
  return !!f?.isFile() && f.nlink===1 && f.size>0 && f.size<=40*1024*1024;
}
const validKey=/^[a-f0-9]{64}$/;
async function paired(key){
  // First use on the exact allowed origin pairs one browser on the same PC.
  // No subscription credentials are ever accessed by the helper.
  try {await writeFile(localPairing,key,{flag:'wx',mode:0o600});return true;}
  catch(e){if(e.code!=='EEXIST')throw e;}
  return (await readFile(localPairing,'utf8'))===key;
}

export function helperServer({run=analyze,check=paired,runVisual=visual}={}){
  let locked=false;
  let readingCad=false;
  const rate=[];
  return createServer({headersTimeout:10000,requestTimeout:20000,maxHeaderSize:8192},async(req,res)=>{
    const h=req.headers;
    const send=(status,json)=>{
      if(res.destroyed||res.writableEnded)return;
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"});
      res.end(json===undefined?'':JSON.stringify(json));
    };
    const media=req.url==='/v1/visual';
    const limit=media?2401024:600000;
    if(h.host!==address+':'+port || h.origin!==origin || !media&&!['/v1/analyze','/v1/amend','/v1/status','/v1/pending','/v1/cad'].includes(req.url))
      return send(403,{error:'허용된 기기에서 회사 사이트로 접속하세요.'});
    res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Vary','Origin');
    if(req.method==='OPTIONS'){
      res.setHeader('Access-Control-Allow-Methods','POST');
      res.setHeader('Access-Control-Allow-Headers','content-type,x-lv-browser');
      res.setHeader('Access-Control-Allow-Private-Network','true');
      res.setHeader('Access-Control-Max-Age','600');
      return send(204);
    }
    const key=h['x-lv-browser'];
    if(req.method!=='POST'||h['content-type']!=='application/json'||!validKey.test(key??''))return send(403);
    if(!h['content-length']||h['transfer-encoding'])return send(413);
    if(+h['content-length']>limit){
      // Drain a near-limit request without buffering. Closing mid-write can
      // cause a reset on Windows before the browser receives the HTTP error.
      if(+h['content-length']<=2*limit){
        req.on('end',()=>send(413));req.resume();return;
      }
      return send(413);
    }
    const ac=new AbortController();
    res.on('close',()=>{if(!res.writableEnded)ac.abort();});
    let job;
    try{
      const data=[];
      for await(const chunk of req)data.push(chunk);
      job=JSON.parse(Buffer.concat(data).toString('utf8'));
      if(media&&!visualJob(job))return send(400,{error:'사진 크기 또는 렌더링 조건을 확인하세요.'});
      if(req.url==='/v1/cad'&&(+h['content-length']>2048||!validCadJob(job)))return send(400,{error:'열려 있는 DWG와 검토 범위를 확인하세요.'});
      if(req.url==='/v1/analyze'&&!validJob(job))return send(400,{error:'읽을 수 있는 지침서 본문과 공모명을 확인하세요.'});
      if(req.url==='/v1/amend'&&!validAmendment(job))return send(400,{error:'추가 문서 본문과 기존 제출물 점검 기준을 확인하세요.'});
      if(!await check(key))return send(403,{error:'다른 브라우저가 이 PC와 연결되어 있습니다. 처음 연결한 브라우저를 사용하세요.'});
    }catch{return send(400,{error:'기기 연결이나 요청 형식을 확인하세요.'});}
    if(req.url==='/v1/status')return send(200,{version:1,amendments:true,cad:1,visual:1,busy:locked,pending:await hasPdf()});
    if(req.url==='/v1/cad'){
      if(readingCad)return send(409,{error:'도면을 읽고 있습니다. 완료 후 다시 시도하세요.'});
      readingCad=true;
      const emit=record=>{if(!res.destroyed&&!res.writableEnded)res.write(JSON.stringify(record)+'\n');};
      try{
        res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store',
          'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"});
        res.flushHeaders();
        await streamCad(job,ac.signal,emit);
      }catch{emit({kind:'error',code:'read'});}
      finally{readingCad=false;res.end();}
      return;
    }
    if(req.url==='/v1/pending'){
      if(!await hasPdf())return send(404);
      const pdf=await readFile(pending).catch(()=>null);
      if(!pdf||!pdf.subarray(0,1024).includes('%PDF-'))return send(422);
      res.writeHead(200,{'Content-Type':'application/pdf','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      res.end(pdf);return;
    }
    if(locked)return send(409,{error:'이 PC에서 분석 중인 문서가 있습니다. 완료 후 다시 시도하세요.'});
    const now=Date.now();
    while(rate.length&&rate[0]<now-3600000)rate.shift();
    if(rate.length>=20)return send(429,{error:'이 PC의 시간당 분석 보호 한도에 도달했습니다. 잠시 후 다시 시도하세요.'});
    locked=true;rate.push(now);
    try{
      const result=media?await runVisual(job,ac.signal):await run(job,ac.signal,req.url==='/v1/amend'?'amend':'analyze');
      return send(200,{id:randomUUID(),result});
    }catch(e){
      const safe=e instanceof PcError;
      return send(422,{error:safe?e.message:'PC Codex 실행에 실패했습니다. 연결 프로그램과 로그인을 확인하세요.'});
    }finally{locked=false;}
  });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const server=helperServer();
  server.listen(port,address);
}
