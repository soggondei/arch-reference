import type { SiteBuilding, SiteResult, SiteSource } from './site-types';

export const amount=(n?:number,unit=' ㎡')=>n===undefined?'미확인':
  n.toLocaleString('ko-KR',{minimumFractionDigits:unit===' ㎡'?2:0,maximumFractionDigits:5})+unit;

export function sourceLinks(pnu:string){
  return {
    '토지이음':'https://www.eum.go.kr/web/ar/lu/luLandDet.jsp?add=land&isNoScr=script&mode=search&pnu='+pnu+'&s_type=1',
    '서울시 S-Map':'https://smap.seoul.go.kr/smap/landinfo.do?pnu='+pnu,
    '건축HUB':'https://www.data.go.kr/data/15134735/openapi.do',
  } satisfies Record<SiteSource,string>;
}
export const retrieved=(data:SiteResult)=>new Date(data.checkedAt).toLocaleString('ko-KR',{
  timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'medium',
})+' KST';

export function floorCheck(b:SiteBuilding){
  const excluded=b.floors.filter(f=>f.excluded);
  const included=b.floors.filter(f=>!f.excluded);
  if(!included.length||included.some(r=>r.area===undefined)||b.gross===undefined)return;
  const sum=included.reduce((a,r)=>a+r.area!,0);
  const diff=Math.abs(b.gross-sum);
  return '표시된 층 면적 합계 '+amount(sum)+(excluded.length?' · 제외 표기 '+excluded.length+'건':'')+
    (diff<0.00001?' · 표제부 연면적과 일치':' · 표제부와 '+amount(diff)+' 차이, 산입 범위 및 누락 확인');
}

export function buildingInfo(b:SiteBuilding){
  return [
    ['주용도',b.purpose],['주구조',b.structure],['지붕',b.roof],['사용승인일',b.approved],
    ['규모','지상 '+amount(b.above,'층')+' · 지하 '+amount(b.below,'층')],
    ['높이',amount(b.height,' m')],['주차',amount(b.parking,'대')],
    ['표제부 대지면적',amount(b.lotArea)],['건폐율',amount(b.coverage,'%')],['용적률',amount(b.far,'%')],
    ['건축면적',amount(b.footprint)],['연면적',amount(b.gross)],['용적률 산정용 연면적',amount(b.farArea)],
  ].map(([key,val])=>[key,val||'미확인']);
}
export function siteReport(data:SiteResult,building?:SiteBuilding){
  const {lot,land,notes,sources}=data;
  const links=sourceLinks(lot.pnu);
  const rows=[
    'LV LAB   /   대지·건축물대장 조회','',lot.address,'필지 고유번호  '+lot.pnu,
    '조회일시  '+retrieved(data),'','01   토지 정보',
    '지목  '+(land?.category||'미확인'),'토지면적  '+amount(land?.area),
    '용도지역·지구  '+(land?.zones||'미확인'),
    '다른 법령에 따른 지정  '+(land?.restrictions||'미확인'),
    ...(land?.other?['기타 지정  '+land.other]:[]),
    '개별공시지가  '+amount(land?.unitPrice,' 원/㎡')+(land?.priceDate?' ('+land.priceDate+' 기준)':''),
    '','02   건축물대장  /  '+(building?(building.name||'건물명 미표기'):'자료 미확인'),
  ];
  if(building){
    if(building.road)rows.push(building.road);
    rows.push(...buildingInfo(building).map(r=>r.join('  ')),'','03   층별개요');
    if(!building.floors.length)rows.push('층별개요 미확인');
    for(const f of building.floors)rows.push([f.label,f.use,f.structure,amount(f.area),f.excluded?'연면적 제외 표기':''].filter(Boolean).join('  /  '));
    rows.push(floorCheck(building)||'전체 면적 대조 보류');
  }
  rows.push('','조회 근거',...sources.map(s=>s+'  '+links[s]),
    '행정안전부 법정동코드  https://www.code.go.kr/stdcode/regCodeL.do',...notes,
    '공개 열람용 자료입니다. 발급본과 현장, 적용 기준은 별도로 확인하세요. 건폐율·용적률은 대장 기재값입니다.');
  return rows.join('\r\n');
}
