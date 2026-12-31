import { NextRequest, NextResponse } from 'next/server';
import { database, deviceKey, json, readPersonalPost, unavailable } from '../../_personal';
import { readCadastralMap } from '@/lib/overlay-provider';

export const runtime='nodejs';
export const preferredRegion='icn1';
export const maxDuration=40;

// Keep drawing coordinates on the client. Only look up an exact Seoul lot.
export async function POST(req:NextRequest){
  const body=await readPersonalPost(req);
  if(body instanceof NextResponse)return body;
  const key=deviceKey(req);
  const denied=()=>json({error:'업무대장에 연결된 대표자 기기에서 확인하세요.'},403);
  if(!key)return denied();
  if(!body||Object.keys(body).length!==1||typeof body.pnu!=='string'||!/^11\d{8}[12](?!0000)\d{8}$/.test(body.pnu))
    return json({error:'서울시 필지 고유번호를 확인하세요.'},400);
  try{
    const {data,error}=await database().rpc('lv_work_register',{p_key:key,p_action:'catalog',p_case:null,p_args:{}});
    if(error?.code==='42501')return denied();
    if(error||!Array.isArray(data?.templates))return unavailable();
  }catch{return unavailable();}
  try{
    const map=await readCadastralMap(body.pnu,AbortSignal.any([req.signal,AbortSignal.timeout(34000)]));
    return json({map});
  }catch{return json({error:'서울시 연속지적도의 필지 경계를 확인하지 못했습니다. 다시 조회하거나 원문을 확인하세요.'},502);}
}
