import { load } from 'cheerio';
import { hubQuery } from './hub-ledger';
import type { Lot } from './korea-lots';
import { parseSeoulLot } from './seoul-lot';
import type { SiteBuilding, SiteFloor, SiteLand, SiteResult, SiteSource } from './site-types';

const maxBytes = 3 * 1024 * 1024;
type Row = Record<string,unknown>;
function object(v:unknown):v is Row { return !!v&&typeof v==='object'&&!Array.isArray(v); }
function text(v:unknown) {
  if(typeof v!=='string'&&typeof v!=='number')return '';
  return String(v).replace(/\s+/g,' ').trim().slice(0,250);
}
function num(v:unknown) {
  const s=text(v);
  return /^\d{1,12}(\.\d+)?$/.test(s)?Number(s):undefined;
}

// Never forward provider bodies, addresses from unrelated rows, or errors
// containing credentials. Only the normalized parcel identifiers leave LV LAB.
async function download(url:URL,signal:AbortSignal,encoding='utf-8') {
  const r=await fetch(url,{cache:'no-store',redirect:'error',signal});
  if(!r.ok||!r.body||Number(r.headers.get('content-length'))>maxBytes)throw new Error('source');
  const reader=r.body.getReader();
  const decoder=new TextDecoder(encoding,{fatal:true});
  let size=0,content='';
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>maxBytes)throw new Error('limit');
      content+=decoder.decode(value,{stream:true});
    }
    return content+decoder.decode();
  }finally{await reader.cancel().catch(()=>{});}
}
export function parseEum(html:string,lot:Lot):SiteLand|undefined {
  const $=load(html);
  const address=$('#present_addr').closest('td').text().replace(/\s/g,'');
  const suffix=lot.address.split(' ').slice(-2).join('');
  if($('#pnu').length!==1 || $('#pnu').attr('value')!==lot.pnu || !address.endsWith(suffix))return;
  const category=text($('#present_class_val').attr('value'));
  const match=$('#present_area').text().trim().match(/^((?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?)\s*(?:㎡|m²)$/);
  const area=match?num(match[1].replaceAll(',','')):undefined;
  if(!category||!area)return;
  const lines=(selector:string)=>$(selector+' > a').toArray().map(a=>$(a).text().trim())
    .filter(Boolean).join(', ').slice(0,4500)||undefined;
  return {area,category,zones:lines('#present_mark1'),restrictions:lines('#present_mark2'),
    other:$('#present_mark3').text().replace(/\s+/g,' ').trim().slice(0,4500)||undefined};
}
async function eum(lot:Lot,signal:AbortSignal){
  const url=new URL('https://www.eum.go.kr/web/ar/lu/luLandDet.jsp');
  url.search=new URLSearchParams({add:'land',isNoScr:'script',mode:'search',pnu:lot.pnu,s_type:'1'}).toString();
  return parseEum(await download(url,signal,'euc-kr'),lot);
}
async function seoul(lot:Lot,signal:AbortSignal) {
  const url=new URL('https://virtual.seoul.go.kr/3Dsmap/landinfo/total_info.do;');
  url.searchParams.set('pnu',lot.pnu);
  return parseSeoulLot(JSON.parse(await download(url,signal)),lot.pnu);
}

function matches(row:Row,lot:Lot){
  const code=(v:unknown,len:number)=>/^\d+$/.test(text(v))?text(v).padStart(len,'0'):'';
  return code(row.sigunguCd,5)===lot.sigunguCd&&code(row.bjdongCd,5)===lot.bjdongCd&&
    code(row.platGbCd,1)===lot.platGbCd&&code(row.bun,4)===lot.bun&&code(row.ji,4)===lot.ji;
}
export function hubPage(data:unknown,lot:Lot) {
  const invalid=()=>new Error('ledger');
  if(!object(data)||!object(data.response))throw invalid();
  const {header,body}=data.response;
  if(!object(header)||!/^0{1,4}$/.test(text(header.resultCode))||!object(body))throw invalid();
  const total=num(body.totalCount);
  const rows=object(body.items)?body.items.item:body.items;
  const items:unknown[]=Array.isArray(rows)?rows:rows?[rows]:[];
  if(total===undefined || !Number.isSafeInteger(total) || total<items.length || (!items.length&&total) || items.length>100 ||
    !items.every((v):v is Row=>object(v)&&matches(v,lot)))throw invalid();
  return {items,total};
}

export function hubBuildings(titles:Row[],floors:Row[],notes:string[]):SiteBuilding[]{
  const tags=new Map<string,number>();
  const tag=(r:Row)=>text(r.mgmBldrgstPk);
  for(const t of titles)if(tag(t))tags.set(tag(t),(tags.get(tag(t))??0)+1);
  const group=new Map<string,SiteFloor[]>();
  for(const r of floors){
    if(tags.get(tag(r))!==1)continue;
    const items=group.get(tag(r))??[];
    items.push({label:[text(r.flrGbCdNm),text(r.flrNoNm)||(text(r.flrNo)?text(r.flrNo)+'층':'')].filter(Boolean).join(' ')||'층 미확인',
      area:num(r.area),use:text(r.etcPurps)||text(r.mainPurpsCdNm),structure:text(r.strctCdNm)||text(r.etcStrct),
      excluded:text(r.areaExctYn)==='1'||text(r.areaExctYn)==='Y'});
    group.set(tag(r),items);
  }
  if(floors.some(f=>tags.get(tag(f))!==1))notes.push('동과 일치하는 대장 번호가 없는 층은 제외했습니다.');
  return titles.filter(r=>{
    const valid=[r.archArea,r.totArea,r.platArea].some(v=>num(v)!==undefined)||!!text(r.mainPurpsCdNm)||!!text(r.etcPurps);
    if(!valid&&!notes.includes('비어 있는 표제부를 제외했습니다.'))notes.push('비어 있는 표제부를 제외했습니다.');
    return valid;
  }).map(r=>{
    const park=[r.indrMechUtcnt,r.oudrMechUtcnt,r.indrAutoUtcnt,r.oudrAutoUtcnt].map(num);
    const date=text(r.useAprDay);
    return {
      name:[text(r.bldNm),text(r.dongNm)].filter(Boolean).join(' '),road:text(r.newPlatPlc),
      purpose:text(r.etcPurps)||text(r.mainPurpsCdNm),structure:text(r.strctCdNm)||text(r.etcStrct),
      roof:text(r.roofCdNm)||text(r.etcRoof),approved:date.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1.$2.$3'),
      lotArea:num(r.platArea),footprint:num(r.archArea),gross:num(r.totArea),farArea:num(r.vlRatEstmTotArea),
      coverage:num(r.bcRat),far:num(r.vlRat),above:num(r.grndFlrCnt),below:num(r.ugrndFlrCnt),height:num(r.heit),
      parking:park.every(v=>v!==undefined)?park.reduce((s,v)=>s+v,0):undefined,
      floors:group.get(tag(r))??[],
    };
  });
}

async function ledger(lot:Lot,key:string,signal:AbortSignal,notes:string[]){
  async function read(kind:'표제부'|'층별개요'){
    const query=hubQuery({...lot,kind,pageNo:'1'});
    if(!query)throw new Error('input');
    const url=new URL('https://apis.data.go.kr/1613000/BldRgstHubService/'+query.operation);
    url.search=new URLSearchParams({...query.params,serviceKey:decodeURIComponent(key)}).toString();
    return hubPage(JSON.parse(await download(url,signal)),lot);
  }
  const titles=await read('표제부');
  if(!titles.items.length){notes.push('건축HUB 표제부 검색 결과가 없습니다. 부속 지번과 대표 지번을 확인하세요.');return [];}
  const floors=await read('층별개요').catch(()=>undefined);
  if(!floors?.items.length)notes.push('건축HUB 층별개요를 가져오지 못했습니다.');
  if(titles.total>titles.items.length||(floors&&floors.total>floors.items.length))
    notes.push('건축HUB에서 각 항목의 첫 100행만 표시합니다. 전체 대장을 별도로 확인하세요.');
  return hubBuildings(titles.items,floors?.items??[],notes);
}

export async function lookupSite(lot:Lot,serviceKey:string,signal:AbortSignal):Promise<SiteResult>{
  const sources:SiteSource[]=[],notes:string[]=[];
  const bound=(ms:number)=>AbortSignal.any([signal,AbortSignal.timeout(ms)]);
  const inSeoul=lot.sigunguCd.startsWith('11');
  const local=inSeoul?await seoul(lot,bound(10500)).catch(()=>undefined):undefined;
  if(local){sources.push('서울시 S-Map');notes.push(...local.notes);}
  const [parcel,record]=await Promise.all([
    local?.land?.area&&local.land.zones?undefined:eum(lot,bound(11000)).catch(()=>undefined),
    local?.buildings.length||!serviceKey?undefined:ledger(lot,serviceKey,bound(13500),notes).catch(()=>undefined),
  ]);
  if(parcel)sources.push('토지이음');
  if(record)sources.push('건축HUB');
  const land=local?.land?{...local.land}:parcel;
  if(land&&parcel&&local?.land){
    if(land.area&&parcel.area!==land.area)notes.push('두 기관의 토지면적이 달라 서울시 자료를 표시했습니다. 원문을 확인하세요.');
    else {
      land.area??=parcel.area;land.category??=parcel.category;land.zones??=parcel.zones;
      land.restrictions??=parcel.restrictions;land.other??=parcel.other;
    }
  }
  if(!land?.area)notes.push('토지 정보를 확인하지 못했습니다. 필지번호와 토지이음 원문을 확인하세요.');
  const buildings=local?.buildings.length?local.buildings:record??[];
  if(!buildings.length&&!record){
    if(inSeoul&&!local)notes.push('서울시 자료를 받지 못했거나 요청한 필지와 일치하지 않습니다.');
    if(!serviceKey)notes.push('전국 건축HUB 직접 조회 키가 설정되어 있지 않습니다. 서울시 외 지역은 토지 정보만 조회됩니다.');
    else notes.push('건축HUB 응답을 확인하지 못했습니다. 서비스 이용 승인과 지번을 확인하세요.');
  }
  return {lot,sources,land,buildings,notes,checkedAt:new Date().toISOString(),ledgerAvailable:!!serviceKey};
}
