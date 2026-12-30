import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const worker = fileURLToPath(new URL('zyxcad.ps1',import.meta.url));
const isName = name => typeof name==='string' && name.length<=260 && !/[/\\:\u0000-\u001f]/.test(name) && /^.+\.dwg$/i.test(name);
export function validCadJob(job) {
  if (!job || typeof job!=='object' || Array.isArray(job)) return false;
  if (job.op==='list') return Object.keys(job).length===1;
  return job.op==='scan' && Object.keys(job).length===3 && isName(job.name) &&
    (job.scope==='selection' || job.scope==='model');
}

// Only forward typed records from the bundled reader. Never expose raw COM
// exceptions, command lines, local paths or stderr to the site.
const known = new Set(['offline','busy','missing','empty','selection','changed','limit','read']);
const failure = code => ({kind:'error',code});
export async function streamCad(job,signal,emit) {
  if (process.platform!=='win32' || !validCadJob(job)) return emit(failure('offline'));
  const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const safe=/^(SystemRoot|windir|SystemDrive|USERPROFILE|LOCALAPPDATA|APPDATA|TEMP|TMP|ProgramFiles|ProgramW6432|ProgramData|PROCESSOR_ARCHITECTURE|OS)$/i;
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>safe.test(key)));
  // Neither filenames nor any other data supplied by the browser enter the
  // command line. A stopped scan terminates only this read-only child process.
  const child = spawn(exe,['-NoLogo','-NoProfile','-NonInteractive','-STA','-File',worker],
    {env,shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
  const close = new Promise(resolve=>{
    child.once('error',()=>resolve(-1));
    child.once('close',resolve);
  });
  const lines = createInterface({input:child.stdout,crlfDelay:Infinity});
  let stopped,final,begin=false,size=0;
  function stop(reason) {
    if (stopped) return;
    stopped=reason;
    child.kill();
  }
  const abort=()=>stop('cancel');
  signal.addEventListener('abort',abort,{once:true});
  if (signal.aborted) abort();
  const idle=setTimeout(()=>stop('timeout'),45000);
  const hard=setTimeout(()=>stop('timeout'),job.op==='list'?25000:15*60000);
  child.stdin.on('error',()=>{});
  child.stdin.end(JSON.stringify(job)+'\n','utf8');
  child.stdout.on('data',chunk=>{
    size+=Buffer.byteLength(chunk);
    if (size>24*1024*1024) stop('limit');
  });
  try {
    for await(const line of lines) {
      if(stopped) break;
      idle.refresh();
      if(final) {stop('read');break;}
      const record=JSON.parse(line.replace(/^\uFEFF/,''));
      if(record.kind==='error') final=failure(known.has(record.code)?record.code:'read');
      else if(job.op==='list'&&record.kind==='list'&&Array.isArray(record.documents)){
        const documents=record.documents.filter(d=>isName(d?.name)).map(d=>({name:d.name}));
        final={kind:'list',documents,active:documents.some(d=>d.name===record.active)?record.active:''};
      } else if(job.op==='scan' && record.kind==='begin' && !begin && record.name===job.name && record.scope===job.scope){
        begin=true;
        emit({kind:'begin',name:job.name,total:record.total,units:record.units});
      } else if(begin&&record.kind==='progress') {
        emit({kind:'progress',processed:record.processed});
      } else if(begin&&record.kind==='result'&&record.name===job.name&&record.scope===job.scope) {
        const {name,scope,total,units,shapes,texts,skippedOpen,failed,omitted}=record;
        final={kind:'result',name,scope,total,units,shapes,texts,skippedOpen,failed,omitted,readAt:new Date().toISOString()};
      } else { stop('read'); break; }
    }
  } catch {stop('read');}
  finally {
    const status=await close;
    clearTimeout(idle);clearTimeout(hard);
    signal.removeEventListener('abort',abort);
    if(!signal.aborted) emit(stopped?failure(stopped):final&&(status===0||final.kind==='error')?final:failure('read'));
  }
}
