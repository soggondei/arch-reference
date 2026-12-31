import { brotliDecompressSync } from 'node:zlib';
import { NextRequest, NextResponse } from 'next/server';
import { database, deviceKey, json, readPersonalPost, unavailable } from '../../_personal';
import { lotByPnu, resolveLots } from '@/lib/korea-lots';
import { lookupSite } from '@/lib/site-providers';
import packed from '@/lib/legal-dong.br.json';

export const runtime='nodejs';
export const preferredRegion='icn1';
export const maxDuration=35;

// 행정안전부 행정표준코드관리시스템 · 법정동코드 전체자료 2026-12-28.
// https://www.code.go.kr/stdcode/regCodeL.do — 현존 코드와 법정동명만 압축.
const codes=brotliDecompressSync(Buffer.from(packed,'base64')).toString('utf8');

export async function POST(req:NextRequest){
  const body=await readPersonalPost(req);
  if(body instanceof NextResponse)return body;
  const key=deviceKey(req);
  const denied=()=>json({error:'업무대장에 연결된 대표자 기기에서 조회하세요.'},403);
  if(!key)return denied();
  if(typeof body.address!=='string'||body.address.length>160||body.address.trim().length<2)
    return json({error:'상세 동·호수를 제외한 지번 주소를 입력하세요.'},400);
  try{
    const {data,error}=await database().rpc('lv_work_register',{p_key:key,p_action:'catalog',p_case:null,p_args:{}});
    if(error?.code==='42501')return denied();
    if(error||!Array.isArray(data?.templates))return unavailable();
  }catch{return unavailable();}
  const address=body.address.trim();
  const direct=lotByPnu(address,codes);
  const matches=direct?[direct]:resolveLots(address,codes);
  if(!matches.length)return json({error:'지번을 확인하세요. 동·리 이름과 본번, 필요한 경우 부번까지 입력하거나 도로명 검색에서 지번을 선택하세요.'},400);
  if(matches.length>1 && !body.pnu)return json({candidates:matches});
  const lot=body.pnu?matches.find(m=>m.pnu===body.pnu):matches[0];
  if(!lot)return json({error:'선택한 필지와 주소가 일치하지 않습니다. 다시 조회하세요.'},400);
  try{
    const result=await lookupSite(lot,process.env.DATA_GO_KR_SERVICE_KEY?.trim()||'',req.signal);
    return json({result});
  }catch{return json({error:'공공자료를 조회할 수 없습니다. 잠시 후 다시 시도하세요.'},502);}
}
