import type { SiteBuilding, SiteResult } from './site-types';
import type { ExtensionPlan } from './extension-cad';

export const authorities = {
  planning:['서울시 도시계획 조례 제33·44·48·50조, 별표 12','https://www.law.go.kr/LSW/ordinInfoR.do?ordinSeq=2149501'],
  district:['서울시 고시 제2026-503호 · 성수 준공업지역 결정조서 28~37쪽, 시행지침 제18·45·46조','https://www.sd.go.kr/main/contents.do?key=1818'],
  envelope:['서울시 건축 조례 제30·33조','https://www.law.go.kr/LSW/ordinInfoR.do?ordinSeq=2171799'],
  measurement:['건축법 시행령 제119조','https://www.law.go.kr/LSW/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1033568955'],
  usage:['건축법 시행령 별표 1 제1·18호','https://www.law.go.kr/flDownload.do?flSeq=171205713'],
  permit:['건축법 제14조제1항제1호','https://www.law.go.kr/LSW/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1034173161'],
  decree:['건축법 시행령 제2·11·32·34·35·47·51·56·89조','https://www.law.go.kr/LSW/lsInfoR.do?efYd=20261112&lsiSeq=291715'],
  parking:['서울시 주차장 설치 및 관리 조례 제20·21조, 별표 2','https://www.law.go.kr/LSW/ordinInfoR.do?ordinSeq=2171833#J22740725'],
  structure:['건축법 시행령 제91조의3','https://www.law.go.kr/LSW/lsLinkCommonInfo.do?lsJoLnkSeq=1030361401'],
  fire:['소방시설법 시행령 제7·11·15조, 별표 2·4','https://www.law.go.kr/LSW/lsInfoR.do?efYd=20261002&lsiSeq=290451'],
  elevator:['건축법 제64조','https://www.law.go.kr/LSW/lsLinkCommonInfo.do?lsJoLnkSeq=1028915421'],
} as const;
export const categories={
  unknown:'미확정 · 도면 용도만 확인', storage:'독립 창고시설', auxiliary:'근린생활시설 부속창고',
  housing:'주택층에 산입하는 증축', other:'다른 용도',
};
export type Scenario={
  area?:number;footprint?:number;gross?:number;far?:number;above?:number;height?:number;
  category:keyof typeof categories;carried?:number;zone?:'street'|'other';
  coverageLimit?:number;farLimit?:number;heightLimit?:number;
};
export type Finding={
  name:string;state:'수치 이내'|'기준 초과'|'절차 확인'|'추가 확인'|'산정 보류'|'규모 미달';
  text:string;refs:(keyof typeof authorities)[];
};
export type Context={site:SiteResult;building:SiteBuilding;plan?:ExtensionPlan};
export const revision='2026.12.31';
export const format=(v?:number,digits=2)=>v===undefined||!Number.isFinite(v)?'미확인':
  v.toLocaleString('ko-KR',{minimumFractionDigits:digits,maximumFractionDigits:Math.max(digits,4)});
const show=(v:number,digits=2)=>v.toFixed(digits);
const near=(a:number,b:number)=>Math.abs(a-b)<1e-6;
const positive=(n?:number):n is number=>n!==undefined&&Number.isFinite(n)&&n>0;
const compact=(s:string)=>s.normalize('NFC').replace(/\s/g,'');
const measure=(n:number)=>Math.abs(n)<0.00000001?'0.00':Math.abs(n)<0.0001?'<0.0001':format(Math.abs(n));
const area=(n:number)=>measure(n)+'㎡';

export function planningScope({site,building}:Context){
  const seoul=site.lot.sigunguCd.startsWith('11');
  const zones=compact(site.land?.zones??'');
  const quasi=seoul&&/(^|[,·])준공업지역(?=[(,·]|$)/.test(zones)&&
    !/주거지역|상업지역|녹지지역|일반공업지역|전용공업지역|관리지역/.test(zones);
  const local=quasi&&site.lot.sigunguCd==='11200'&&/성수동[12]가\s/.test(site.lot.address)&&
    /지구단위계획구역\(2026[.-]0?9[.-]0?3\.?\)/.test(zones)&&!/(특별계획|정비구역|재정비촉진)/.test(zones);
  const uses=[building.purpose,...building.floors.map(f=>f.use)].filter(Boolean).join(' ');
  const special=!uses||/공동주택|오피스텔|노인복지주택|다중생활시설|고시원|다세대|아파트|연립주택|기숙사/.test(compact(uses));
  const multi=/다중주택/.test(compact(uses));
  return {seoul,quasi,local,special,multi};
}

export function discrepancies({site,building:b,plan:p}:Context) {
  const errors:string[]=[];
  const compare=(title:string,a?:number,c?:number)=>{
    if(a!==undefined&&c!==undefined&&!near(a,c))errors.push(title+' 불일치 · '+a+' ↔ '+c);
  };
  compare('토지와 표제부 대지면적',site.land?.area,b.lotArea);
  if(site.buildings.length!==1)errors.push('같은 필지의 전체 건축물과 공용 대지 범위를 합산해 확인하세요.');
  if(!p)return errors;
  if(p.address&&compact(p.address)!==compact(site.lot.address))errors.push('도면 주소 불일치 · '+p.address);
  compare('도면과 대장 대지면적',p.lotArea,b.lotArea??site.land?.area);
  compare('기존 연면적',p.before.gross,b.gross);
  compare('기존 용적률 산정용 면적',p.before.far,b.farArea);
  compare('기존 건축면적',p.before.footprint,b.footprint);
  compare('기존 층수',p.before.above,b.above);
  compare('기존 높이',p.before.height,b.height);
  return errors.concat(p.warnings);
}

export function evaluateExtension(ctx:Context,s:Scenario){
  const {building:b,plan:p}=ctx;
  const {seoul,local,quasi,special,multi}=planningScope(ctx);
  const {area:land,footprint,gross,far,above,height,category}=s;
  const errors=discrepancies(ctx);
  if(!positive(b.gross)||!positive(b.above))errors.push('기존 표제부의 연면적과 지상층수를 확인하세요.');
  if(!positive(land)||!positive(footprint)||!positive(gross)||!positive(above)||!Number.isInteger(above))errors.push('산정 대지면적, 계획 건축면적·연면적, 지상층수에 양수를 입력하세요.');
  if(positive(gross)&&positive(b.gross)&&gross<=b.gross)errors.push('기존 건물 철거 없이 연면적이 증가하는 증축만 검토합니다.');
  if(positive(above)&&positive(b.above)&&above<b.above)errors.push('기존 층수보다 작은 계획은 증축 전용 검토에서 제외합니다.');
  if(far!==undefined&&(!Number.isFinite(far)||far<0||far>(gross??0)))errors.push('용적률 산정용 면적은 0 이상, 계획 연면적 이하여야 합니다.');
  if(positive(gross)&&positive(footprint)&&footprint>gross)errors.push('건축면적이 연면적보다 큽니다. 수평투영 범위를 별도로 확인하세요.');
  if((height!==undefined&&!positive(height))||[s.coverageLimit,s.farLimit,s.heightLimit].some(v=>v!==undefined&&!positive(v))||
      (s.coverageLimit??0)>100||(s.carried!==undefined&&(!Number.isFinite(s.carried)||s.carried<0||s.carried>=.5)))
    errors.push('높이와 기준은 양수, 건폐율 기준은 100% 이하, 주차 미반영분은 0 이상 0.5대 미만으로 입력하세요.');
  const rows:Finding[]=[];
  const add=(name:string,state:Finding['state'],text:string,...refs:Finding['refs'])=>rows.push({name,state,text,refs});
  if(errors.length||!land||!gross||!footprint||!above||!b.gross||!b.above)
    return {errors,rows,summary:'입력 자료 대조 필요',metrics:undefined};
  const delta=Number((gross-b.gross).toFixed(6));
  const ratio=delta/b.gross*100;
  const coverage=footprint/land*100;
  const farRate=far===undefined?undefined:far/land*100;
  const capCoverage=s.coverageLimit??(quasi?60:undefined);
  const specialPlan=category==='unknown'&&/공동주택|오피스텔|노인복지주택|다중생활시설|고시원|다세대|아파트|연립주택|기숙사/.test(compact(p?.use??''));
  const capFar=s.farLimit??(quasi&&!special&&!specialPlan&&category!=='other'?400:undefined);
  const coverageSpare=capCoverage===undefined?undefined:land*capCoverage/100-footprint;
  const farSpare=capFar===undefined||far===undefined?undefined:land*capFar/100-far;
  const metrics={delta,coverage,farRate,coverageSpare,farSpare,capCoverage,capFar};
  const base=local?'성수 준공업 일반구역':quasi?'서울 준공업지역 기본':'지역 미확정';
  const densityRefs:Finding['refs']=local?['district','planning','measurement']:quasi?['planning','measurement']:['measurement'];
  function density(name:string,n:number|undefined,cap:number|undefined,manual:boolean,spare:number|undefined,isFar:boolean){
    const label=isFar?'용적률 산정용 면적':'건축면적';
    if(n===undefined||cap===undefined||spare===undefined){
      add(name,'산정 보류',(n===undefined?label+'을 확인하세요.':format(n)+'㎡ ÷ '+format(land)+'㎡ · '+show(n/land!*100)+'%. ')+
        (isFar&&special&&quasi?'공동주택 등 별도 적용 여부와 용도별 상한을 확인하세요.':'필지에 적용할 기준을 확인하세요.'),...densityRefs);
      return;
    }
    const exceeded=spare < -1e-8;
    add(name,exceeded?'기준 초과':'수치 이내',format(n)+'㎡ ÷ '+format(land)+'㎡ = '+show(n/land!*100)+'% · '+(manual?'직접 입력':base)+' '+cap+'%. '+
      label+' 한도 '+area(land!*cap/100)+' 대비 '+area(spare)+(exceeded?' 초과.':' 여유.')+
      (isFar?' 기존 대비 산정용 증가 한도 '+(b.farArea===undefined?'미확인':format(land!*cap/100-b.farArea)+'㎡')+
        '. 실제 증축 가능 면적은 배치·구조 등으로 달라집니다.':
        ' 필요한 산정 대지면적 '+format(n*100/cap)+'㎡ 이상. 처마·돌출부의 수평투영을 확인하세요.'),...densityRefs);
  }
  density('건폐율',footprint,capCoverage,s.coverageLimit!==undefined,coverageSpare,false);
  density('용적률',far,capFar,s.farLimit!==undefined,farSpare,true);
  const capHeight=s.heightLimit??(local&&s.zone?(s.zone==='street'?100:70):undefined);
  if(height===undefined)add('최고높이','산정 보류','계획 단면에서 지표면과 지붕·옥탑 높이를 확인하세요.','measurement');
  else if(capHeight!==undefined)add('최고높이',height>capHeight?'기준 초과':'수치 이내',height+'m · '+(s.heightLimit!==undefined?'직접 입력':'선택 구역')+' 기준 '+capHeight+'m. 지표면·지붕·옥탑 산정 및 별도 고도제한을 확인하세요.',...(local?['district','envelope','measurement'] as const:['measurement'] as const));
  else if(local)add('최고높이',height>100?'기준 초과':height<=70?'수치 이내':'추가 확인',height+'m · 일반구역 아차산로 100m, 그 외 70m. '+
    (height<=70?'두 기준 모두 이내입니다. ':'')+'결정도 구역과 지붕 상단·지표면 산정, 별도 고도제한을 확인하세요.','district','envelope','measurement');
  else add('최고높이','산정 보류',height+'m · 지구단위계획, 가로구역 및 별도 규제상 높이 기준을 입력하세요.','measurement',...(seoul?['envelope'] as const:[]));
  const noticeLimit=above>=3?Math.min(85,b.gross/10):85;
  const rise=height!==undefined&&b.height!==undefined?height-b.height:undefined;
  add('증축 신고·허가','절차 확인','증축 '+area(delta)+' · 기존 연면적의 '+show(ratio)+'%. '+(above>=3?'3층 이상은 85㎡와 기존 연면적의 10%를 모두 적용합니다. ':'')+
    '신고 면적 한도 '+area(noticeLimit)+'. '+(delta>noticeLimit+1e-8?'제14조제1항제1호 범위 초과. 건축허가를 우선 검토하세요.':'면적 조건 이내. 신고 가능 여부를 확인하세요.')+
    (rise!==undefined?' 높이 증감 '+format(rise)+'m.':'')+' 시행령 제11조 등 다른 신고 사유는 별도 확인하세요.','permit','decree');

  const floors=b.floors.filter(f=>!f.excluded);
  const floorNumber=(s:string)=>Number(/^(?:지상)?(\d+)층$/.exec(compact(s))?.[1]);
  const homes=floors.filter(f=>/다중주택/.test(compact(f.use??'')));
  const homeCount=new Set(homes.map(f=>floorNumber(f.label)).filter(Number.isFinite)).size;
  const knownHomes=homeCount>0&&homes.every(f=>floorNumber(f.label)&&positive(f.area));
  const housingArea=homes.reduce((v,f)=>v+(f.area??0),0);
  const newFloor=above>b.above;
  const useLabel=p?.use?'DWG '+(p.floor?p.floor+'층 ':'')+p.use+' · ':'';
  if(multi){
    const excess=knownHomes&&category==='housing'&&((newFloor&&homeCount>=3)||housingArea+delta>660+1e-8);
    add('다중주택과 증축 용도',excess?'기준 초과':'추가 확인',useLabel+(knownHomes?'다중주택 '+homeCount+'개 층 '+area(housingArea)+'. ':'주택층 집계 미확인. ')+
      '주택으로 쓰는 층은 3개 층, 면적은 660㎡ 이내입니다. '+
      (knownHomes&&newFloor&&homeCount>=3?'새 층이 주택층에 산입되면 '+(homeCount+1)+'개 층 이상으로 초과합니다. ':'')+
      '독립 창고시설과 주택·근생 부속용도를 구분해 이용자, 보관물, 출입 동선 및 용도 허용 여부를 확인하세요.','usage','decree',...(seoul?['planning'] as const:[]));
  }else add('증축 용도','추가 확인',useLabel+'기존 허가용도, 실제 운영 형태, 부속용도 및 용도지역·지구단위계획의 허용 조건을 확인하세요.','usage','decree',...(quasi?['planning'] as const:[]));

  if(seoul){
    const warehouse=category==='storage'||(category==='unknown'&&/창고/.test(p?.use??''));
    const units=delta/267;
    const carry=s.carried;
    add('부설주차장','추가 확인','대장 '+(b.parking===undefined?'미확인':b.parking+'대')+'. '+
      (warehouse?'독립 창고시설 가정 시 '+area(delta)+' ÷ 267 = '+show(units,3)+'대. '+
        (carry===undefined?'기존 미반영 누계 미확인. 이번 증축분만으로는 '+(units<.5?'0.5대 미만입니다.':'0.5대 이상입니다.'):
          '미반영 '+format(carry,3)+'대 합산 시 '+format(units+carry,5)+'대 → 추가 '+Math.floor(units+carry+.5+1e-9)+'대 추정.'):'해당 용도별 기준으로 재산정하세요.')+
      ' 기존 주차구획 유지, 과거 증축 이력, 설치제한 및 별표 2 비고 4~6을 확인하세요.','parking');
  }else add('부설주차장','산정 보류','소재지 조례의 용도별 기준, 기존 대수와 미반영 누계를 확인하세요.');
  if(local){
    add('건축한계선·기존 건물','추가 확인','결정도에서 적용 선형을 확인하고 증축 외벽·기둥의 수직투영과 대조하세요. 4m 이상 이면도로는 1m, 주요보행가로 2m, 간선가로변·성수이로 3m 기준을 확인하세요. '+
      '지침 제45조 검토서와 제46조의 동별 철거·증축 누계를 확인하세요. '+
      (delta>500||ratio>50?'금회분만으로도 기존 부적합 건축물의 신축 기준 적용 범위를 검토해야 합니다.':
       delta>50?'기존 부적합으로 완화가 필요하다면 50㎡ 이하 자문 생략 범위를 넘습니다.':'기존 부적합에 따른 완화 및 자문 생략 요건은 별도 확인하세요.'),'district','envelope');
  }else add('건축선·개별 계획','추가 확인','건축선과 대지 안의 공지, 지구단위계획 및 필지별 규제를 배치도와 대조하세요.',...(seoul?['envelope'] as const:[]));
  if(b.floors.some(f=>f.excluded)||newFloor)add('계단실·옥탑 면적','추가 확인',
    (b.floors.filter(f=>f.excluded).map(f=>f.label+' '+(positive(f.area)?area(f.area):'면적 미확인')).join(', ')||'옥탑')+
    ' · 기존 제외 내역의 증축층 편입, 계단실 바닥면적과 새 옥상 구조물의 높이·층수 산정을 각각 검토하세요.','measurement');
  add('구조안전','절차 확인',above+'층 · '+(above>=6?'구조안전 확인 시 건축구조기술사 협력 대상입니다. ':'규모·구조에 따른 구조안전 확인 요건을 검토하세요. ')+
    '기존 골조·기초, 증축부 접합과 적재하중, 내진 검토 및 착공 시 제출 자료를 확인하세요.','structure','decree');
  if(above>=6)add('소방·진입창','절차 확인','6층 이상 · 소방동의와 특정소방대상물 분류, 전 층 스프링클러·자동화재탐지설비 대상 여부를 확인하세요. 기존층 적용 특례는 증축부와의 내화구획·방화문 등 요건을 대조하세요. 소방관 진입창도 입면에서 확인하세요.','fire','decree');
  else add('소방','추가 확인','용도와 면적, 수용 인원, 방화구획에 따른 소방시설과 동의 대상을 확인하세요.','fire');
  const known=floors.length>0&&floors.every(f=>positive(f.area)&&(floorNumber(f.label)||/^지하/.test(compact(f.label))))&&
    near(floors.reduce((n,f)=>n+(f.area??0),0),b.gross);
  const upper=known&&p?.floor&&p.floor>=5&&p.floor===above&&p.added!==undefined&&near(p.added,delta)?
    floors.filter(f=>floorNumber(f.label)>=5).reduce((n,f)=>n+f.area!,delta):undefined;
  add('피난·내화','추가 확인',(upper!==undefined?'5층 이상 합계 '+area(upper)+' · 피난계단 예외의 200㎡ 조건 '+(upper<=200?'이내. ':'초과. '):'5층 이상 및 지하층의 피난계단 적용 여부를 확인하세요. ')+
    '제35조 예외에는 주요구조부 내화구조 또는 불연재료 등 조건이 있습니다. 제56조 내화구조 의무, 지붕 성능, 직통계단 수·보행거리·유효폭과 방화문을 별도 확인하세요.','decree');
  const lift=above>=6&&gross>=2000;
  add('승강기',lift||height===undefined||height>31?'추가 확인':'규모 미달',
    '승용 기준은 6층 이상이면서 연면적 2,000㎡ 이상입니다. '+(lift?'해당 규모로 예외 조건을 검토하세요.':'기본 규모 미만입니다.')+
    (height===undefined?' 비상용은 높이 확인 필요.':height>31?' 31m 초과로 비상용 규정도 확인하세요.':' 높이 31m 이하입니다.')+' 장애인 편의시설 기준은 별도입니다.','elevator','decree');
  const exceeded=rows.filter(r=>r.state==='기준 초과').length;
  const summary=exceeded?'검토 기준 '+exceeded+'건 초과 · 계획 재검토':'종합 판단 보류 · 추가 확인 필요';
  return {rows,metrics,summary,errors};
}
