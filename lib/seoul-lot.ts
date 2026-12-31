import type { SiteBuilding, SiteData, SiteFloor, SiteLand } from './site-types';

// S-Map's public parcel summary includes fields that must never leave the
// server. Only construct the site fields below, including in error cases.
type Row = Record<string,unknown>;
const record = (v:unknown):Row => v && typeof v==='object' && !Array.isArray(v) ? v as Row : {};
const list = (v:unknown):unknown[] => Array.isArray(v) ? v : [];
function field(v:unknown, limit=240) {
  if(typeof v!=='string' || v.length>limit)return;
  const value=v.replace(/\s+/g,' ').trim();
  if(value && !/^(?:-+|null|undefined|해당없음|\[해당없음\])$/i.test(value))return value;
}
function decimal(v:unknown) {
  if(typeof v==='number')return Number.isFinite(v)&&v>=0&&v<=1e12?v:undefined;
  const s=field(v,32);
  if(!s || !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s))return;
  const n=Number(s.replaceAll(',',''));
  return n<=1e12?n:undefined;
}
function digits(v:unknown,width:number) {
  const s=typeof v==='number'?String(v):field(v,width);
  return s && s.length<=width && /^\d+$/.test(s) ? s.padStart(width,'0') : '';
}
function lotNumber(row:Row) {
  return digits(row.ADM_SECT_CD,5)+digits(row.LAND_LOC_CD,5)+digits(row.LEDG_GBN,1)+
    digits(row.BOBN,4)+digits(row.BUBN,4);
}
function districtNotes(rows:Row[],keys:string[]) {
  const notes=new Set<string>();
  for(const r of rows)for(const key of keys){
    const s=field(r[key],5000);
    if(s)notes.add(s);
  }
  return Array.from(notes).join(' · ')||undefined;
}
function readLand(row:Row, response:Row):SiteLand {
  const laws=list(record(response.kras000030_uselaw).land_use).map(record);
  const price=record(list(response.koreps00011)[0]);
  const current=decimal(row.PANN_JIGA);
  const date=current!==undefined?field(row.JIGA_BASE_MON,7):digits(price.BASE_YEAR,4)+'-'+digits(price.BASE_MON,2);
  return {
    category:field(row.JIMOK_NM),area:decimal(row.PAREA),
    zones:districtNotes(laws,['USELAW_A']),restrictions:districtNotes(laws,['USELAW_B']),
    other:districtNotes(laws,['USELAW_C','USELAW_D']),
    unitPrice:current??decimal(price.PANN_JIGA),
    priceDate:date&&/^\d{4}-(?:0[1-9]|1[012])$/.test(date)?date:undefined,
  };
}

function readFloor(raw:unknown):SiteFloor[] {
  const row=record(raw);
  const use=field(row.MAIN_USE_NM);
  const label=field(row.DONG_FLR_HO);
  const area=decimal(row.GAREA);
  if(!label&&!use&&area===undefined)return [];
  // A rooftop or underground level is not automatically excluded. A FAR
  // exemption alone must also never be read as a gross floor area exemption.
  const excluded=/(?:^|[(（\[,·/])연면적(?:산정|산입)?(?:제외|불산입|미산입)(?:$|[)）\],·/])/.test((use||'').replace(/\s/g,''));
  return [{label:label||'층 미확인',use,area,structure:field(row.STRU_NM),...(excluded?{excluded:true}:{})}];
}
function readBuilding(entry:unknown, pnu:string, notes:Set<string>):SiteBuilding|undefined {
  const [summary,details]=list(entry);
  const header=record(summary), body=record(details);
  const base=record(list(body.land_base)[0]);
  const id=field(base.UNQ_NO,22);
  if(lotNumber(header)!==pnu || !id || !/^(?:\d{19}|\d{10}-[12]-\d{4}-\d{4})$/.test(id) || id.replaceAll('-','')!==pnu){
    notes.add('요청한 필지와 고유번호가 일치하지 않거나 확인되지 않는 건물은 제외했습니다.');
    return;
  }
  const buildings=list(body.bldg_info);
  const data=record(buildings[0]);
  if(buildings.length!==1 || ![data.BAREA,data.GAREA,data.MAIN_USE_NM,data.LAREA].some(v=>field(v)||decimal(v)!==undefined)){
    notes.add('건물별 표제부를 구분할 수 없는 항목은 제외했습니다.');
    return;
  }
  const name=[field(base.BLDG_NM)??field(header.BLDG_NM),field(base.DONG_NM)??field(header.DONG_NM)].filter(Boolean).join(' ');
  const floors=list(body.dfhs).flatMap(readFloor);
  if(!floors.length || floors.length!==list(body.dfhs).length)notes.add('층별개요가 없거나 일부 누락되었습니다. 원본 대장에서 확인하세요.');
  const levels=/^(\d{1,3})\s*\/\s*(\d{1,3})$/.exec(field(data.FLR)||'');
  return {
    name:name||undefined,purpose:field(data.MAIN_USE_NM),structure:field(data.STRU_NM),roof:field(data.ROOF_NM),
    lotArea:decimal(data.LAREA),footprint:decimal(data.BAREA),gross:decimal(data.GAREA),
    farArea:decimal(data.FSI_CALC_GAREA),coverage:decimal(data.BLR),far:decimal(data.FSI),
    above:levels?Number(levels[1]):undefined,below:levels?Number(levels[2]):undefined,
    height:decimal(data.HGT),parking:decimal(data.TOT_PARK_CNT),approved:field(data.USE_APRV_YMD,20),floors,
  };
}

export function parseSeoulLot(raw:unknown,pnu:string):SiteData|undefined {
  if(!/^11\d{8}[12]\d{8}$/.test(pnu)||pnu.slice(11,15)==='0000')return;
  const response=record(raw);
  const parcel=record(response.kras000002);
  const rows=list(response.kras000030_total);
  if(rows.length>500)return;
  const land=lotNumber(parcel)===pnu?readLand(parcel,response):undefined;
  const notes=new Set<string>();
  const buildings:SiteBuilding[]=[];
  for(const row of rows){
    const building=readBuilding(row,pnu,notes);
    if(building)buildings.push(building);
  }
  if(!buildings.length && (!land||!Object.values(land).some(v=>v!==undefined)))return;
  if(!land)notes.add('토지대장의 필지 번호를 확인할 수 없어 토지 정보는 제외했습니다.');
  if(!buildings.length)notes.add('이 필지의 건축물대장을 확인하지 못했습니다. 대장이 없다는 뜻은 아닙니다.');
  return {land,buildings,notes:[...notes]};
}
