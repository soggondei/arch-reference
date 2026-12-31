// Extract 법정동코드 전체자료 locally before running this script.
// See docs/site-lookup.md. Only the two public code columns are kept.
import { readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync } from 'node:zlib';

const path=process.argv[2];
if(!path)throw new Error('법정동코드 전체자료 TXT 경로가 필요합니다.');
const txt=new TextDecoder('euc-kr',{fatal:true}).decode(readFileSync(path));
const [header,...rows]=txt.replace(/\r/g,'').trim().split('\n');
if(header!=='법정동코드\t법정동명\t폐지여부')throw new Error('법정동코드 형식을 확인하세요.');
const codes=new Map();
for(const line of rows){
  const [code,name,state]=line.split('\t');
  if(state==='폐지')continue;
  if(!/^\d{10}$/.test(code)||state!=='존재'||!name?.trim()||codes.has(code))throw new Error('법정동 행 오류');
  codes.set(code,name.trim());
}
if(codes.size<15000)throw new Error('전체자료인지 확인하세요.');
const raw=Array.from(codes,([code,name])=>code+' '+name+'\n').join('');
const out=JSON.stringify(brotliCompressSync(Buffer.from(raw)).toString('base64'))+'\n';
writeFileSync(new URL('../lib/legal-dong.br.json',import.meta.url),out);
console.log('법정동코드 '+codes.size+'건. 출처 기준일을 갱신하고 주소 변환을 확인하세요.');
