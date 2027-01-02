import type {Category,Fact,Measure,Source,View} from './cad-cross-types';

type Text=Source['texts'][number];
type Context={floor:string;view?:View;sheet:string};
type Header=Context & {cell:Text};
type Amount={mm:number;hold?:string};
type Field=Pick<Fact,'category'|'member'|'metric'|'datum'> & Amount;

// A tag is a small, self-contained record. Never match numbers embedded in
// design prose, layer standards, alternative profiles or revision notes.
const normalize=(s:string)=>s.normalize('NFKC').toUpperCase().replace(/[−‐‑‒–—]/g,'-')
  .replace(/['’]/g,'′').replace(/\\P|[_\s|;]+/g,' ').replace(/\s+/g,' ').trim();
const floorPattern=/(?:^|\s)((?:B|PH)?\d{1,3}\s*F|(?:지상|지하|옥탑|B)?\s*\d{1,3}\s*층|옥상층?|지붕층?|옥탑층?|RF|ROOF|PH)(?=\s|$|평면|단면|상세)/g;
const viewPattern=/(?:^|\s)(평면도?|단면도?|상세도?|(?:FLOOR )?PLAN|SECTION|DETAIL)(?=\s|$)/g;
function asFloor(s:string){
  if(/^(RF|ROOF|옥상층?|지붕층?)$/.test(s))return 'RF';
  const n=+(s.match(/\d+/)?.[0]||1);
  if(!n)return '';
  return (/^(PH|옥탑)/.test(s)?'PH':/^(B|지하)/.test(s)?'B':'')+n+'F';
}
function context(raw:string){
  let text=' '+raw+' ';
  const floors=new Set<string>(),views=new Set<View>();
  text=text.replace(floorPattern,(_,s:string)=>{floors.add(asFloor(s.trim()));return ' ';})
    .replace(viewPattern,(_,s:string)=>{
      views.add(/^(평면|PLAN|FLOOR)/.test(s)?'평면':/^(단면|SECTION)/.test(s)?'단면':'상세');
      return ' ';
    }).trim();
  const match=text.match(/^(?:(?:도면번호|SHEET)\s*[:=]?\s*)?([A-Z]{1,3}-\d{3,4}[A-Z]?)(?:\s+|$)/);
  const sheet=match&&(/^(?:도면번호|SHEET)/.test(text)||/^(?:A|S|AR|ST)-/.test(match[1]))?match[1]:'';
  if(sheet&&match)text=text.slice(match[0].length).trim();
  if(floors.size>1||views.size>1||floors.has(''))return;
  return {text,ctx:{floor:[...floors][0]||'',view:[...views][0],sheet}};
}

// Use proximity only for sheet context, never for member dimensions or XY.
// Without a strong nearest header, do not assign a body label to a view.
function locate(cell:Text,ctx:Context,headers:Header[],fallback?:Context):Context|undefined{
  if(ctx.view&&ctx.floor)return ctx;
  let near:Header|undefined;
  if(headers.length===1)near=headers[0];
  else if(headers.length){
    if(!cell.position||headers.length>256)return;
    let d1=Infinity,d2=Infinity;
    for(const h of headers){
      if(!h.cell.position)return;
      const d=Math.hypot(h.cell.position[0]-cell.position[0],h.cell.position[1]-cell.position[1]);
      if(d<d1){d2=d1;d1=d;near=h;}
      else if(d<d2)d2=d;
    }
    if(d1*1.5>=d2)return;
  }
  const h=near??fallback;
  if(!h||(ctx.floor&&h.floor&&ctx.floor!==h.floor)||(ctx.view&&h.view&&ctx.view!==h.view)||
     (ctx.sheet&&h.sheet&&ctx.sheet!==h.sheet))return;
  return {floor:ctx.floor||h.floor,view:ctx.view||h.view,sheet:ctx.sheet||h.sheet};
}
const num=String.raw`([+±-]?(?:\d{1,3}(?:,\d{3})+|\d{1,8})(?:\.\d{1,6})?)\s*(MM|M)?`;
function amount(raw:string,unit:string|undefined,metric:Measure):Amount|undefined{
  const value=Number(raw.replaceAll(',','').replace('±',''));
  if(!Number.isFinite(value)||raw.startsWith('±')&&value!==0)return;
  const level=metric==='레벨',position=metric==='X'||metric==='Y'||metric==='Z';
  if(!position&&!level&&value<=0)return;
  // Explicit units always win. Decimal elevations are conventionally metres.
  // An ambiguous small integer elevation or unmarked small size is held.
  const metres=unit==='M'||(!unit&&level&&raw.includes('.')&&Math.abs(value)<1000);
  const mm=Math.round(value*(metres?1e6:1e3))/1e3;
  if(Math.abs(mm)>1e8||(!position&&!level&&!mm))return;
  if(!unit&&value!==0&&!metres&&(level&&Math.abs(value)<100||!level&&Math.abs(value)<10)){
    return {mm,hold:'단위 미표기. 원도의 m 또는 mm 단위를 확인하세요.'};
  }
  return {mm};
}
const height=new RegExp('^(?:층고|FLOOR HEIGHT|STOREY HEIGHT|STORY HEIGHT|FLOOR TO FLOOR)\\s*[:=]?\\s*'+num+'$');
const elevation=new RegExp('^(?:바닥\\s*)?([EGF])\\.?\\s*L\\.?\\s*[:=]?\\s*'+num+'$');
const axisPair=new RegExp('^(?:(?:축선?|GRID)\\s*)?([A-Z]\\d{0,3}|\\d{1,3})\\s*[-~↔]\\s*([A-Z]\\d{0,3}|\\d{1,3})(?:\\s*(?:축선?|GRID))?(?:\\s+(?:간격|SPACING|거리))?(?:\\s*[:=]\\s*|\\s+)'+num+'$');
const aliases:Record<string,Category>={COLUMN:'기둥',COL:'기둥',기둥:'기둥',BEAM:'보',GIRDER:'보',보:'보',창:'창호',창호:'창호',문:'창호',WINDOW:'창호',DOOR:'창호',축:'축선',축선:'축선',GRID:'축선'};
const measure:Record<string,Measure>={X:'X',Y:'Y',Z:'Z',폭:'폭',너비:'폭',WIDTH:'폭',W:'폭',B:'폭',높이:'높이',춤:'높이',HEIGHT:'높이',H:'높이',두께:'두께',THK:'두께',T:'두께',길이:'길이',LENGTH:'길이',L:'길이',간격:'간격',SPACING:'간격'};
const idPattern=/^(?:(기둥|창호?|문|보|축선?|COLUMN|COL|BEAM|GIRDER|WINDOW|DOOR|GRID)\s*[:=]?\s*)?([A-Z]{1,5}-?\d{1,4}[A-Z]?′?|[A-Z]|\d{1,3})(?:\s+(기둥|창호?|문|보|축선?|COLUMN|COL|BEAM|GIRDER|WINDOW|DOOR|GRID))?(?:\s+|:\s*|$)/;
function categoryOf(id:string):Category|undefined{
  if(/^(?:RC|SC|C)-?\d/.test(id))return '기둥';
  if(/^(?:B|G|SB|RG|SG|RB)-?\d/.test(id))return '보';
  if(/^(?:AW|AD|PD|PW|W|WD|SD|DW|D|SW)-?\d/.test(id))return '창호';
  if(/^[XY]\d/.test(id))return '축선';
}
const dim=new RegExp('^('+Object.keys(measure).join('|')+')\\s*[:=]?\\s*'+num+'(?=\\s|$|[,/])');
const pair=new RegExp('^(?:규격\\s*[:=]?\\s*|SIZE\\s*[:=]?\\s*)?(?:[WB]\\s*=?\\s*)?'+num+'\\s*[X×*]\\s*(?:H\\s*=?\\s*)?'+num+'(?=\\s|$|[,/])');
function dimensions(text:string):Field[]{
  const h=height.exec(text),z=elevation.exec(text),a=axisPair.exec(text);
  if(h||z||a){
    const metric=h?'층고':z?'레벨':'간격';
    const v=h?amount(h[1],h[2],metric):z?amount(z[2],z[3],metric):a&&amount(a[3],a[4],metric);
    if(!v)return [];
    if(a){
      if(a[1]===a[2]||a[1].replace(/\d+$/,'').length!==a[2].replace(/\d+$/,'').length||
        (/^[A-Z]\d/.test(a[1])||/^[A-Z]\d/.test(a[2]))&&a[1][0]!==a[2][0])return [];
      return [{category:'축선',member:[a[1],a[2]].sort().join('-'),metric,datum:'축간',...v}];
    }
    return [{category:'층고',member:z?'바닥':'층고',metric,datum:z?z[1]+'L':'층간',...v}];
  }
  const bases=new Set<string>();
  text=text.replace(/(?:^|\s)(?:(?:기준|원점|DATUM|ORIGIN)\s*[:=]\s*([A-Z0-9가-힣][A-Z0-9가-힣′.-]{0,20})|([A-Z0-9][A-Z0-9′.-]{0,20})\s+기준|WCS)(?=\s|$)/g,
    (_,a,b)=>{bases.add(a||b||'WCS');return ' ';}).trim();
  const tag=idPattern.exec(text);
  if(!tag)return [];
  const member=tag[2],category=aliases[tag[1]||tag[3]]||categoryOf(member);
  if(!category||(tag[1]&&tag[3])||(category!=='축선'&&!/\d/.test(member)))return [];
  let rest=text.slice(tag[0].length).trim();
  const fields=new Map<Measure,Field>();
  function push(metric:Measure,s:string,unit?:string){
    const v=amount(s,unit,metric);
    if(!v||fields.has(metric))return false;
    const position=metric==='X'||metric==='Y'||metric==='Z';
    const datum=position?(bases.size===1?[...bases][0]:'기준 미확인'):metric==='간격'?'축간':'단면치수';
    if(position&&bases.size!==1)v.hold='좌표 기준점이 없거나 둘 이상입니다.';
    fields.set(metric,{category:category!,member,metric,datum,...v});
    return true;
  }
  while(rest){
    const p=pair.exec(rest),d=p?null:dim.exec(rest);
    if(p){
      if(category==='축선'||!push('폭',p[1],p[2]||p[4])||!push('높이',p[3],p[4]||p[2]))return [];
    }else if(d){
      if(!push(measure[d[1]],d[2],d[3]))return [];
    }else return [];
    rest=rest.slice((p||d)![0].length).replace(/^[\s,·/]+/,'');
  }
  return [...fields.values()];
}
export function extractCrossText(scan:Source):Fact[]{
  const cells=scan.texts.filter(cell=>cell.text.length<=300&&!/^LV61\d-/i.test(cell.layer))
    .map(cell=>({cell,tag:context(normalize(cell.text))}));
  const headers:Header[]=[];
  for(const {cell,tag} of cells){
    if(tag&&!tag.text&&tag.ctx.view)headers.push({cell,...tag.ctx});
  }
  const file=context(normalize(scan.name.replace(/\.dwg$/i,'')));
  const fallback=file&&!file.text?file.ctx:undefined;
  const out:Fact[]=[];
  for(const {cell,tag} of cells){
    if(!tag?.text)continue;
    const values=dimensions(tag.text);
    if(!values.length)continue;
    const ctx=locate(cell,tag.ctx,headers,fallback);
    if(!ctx?.floor||!ctx.view)continue;
    const {sheet,floor,view}=ctx;
    for(const value of values){
      out.push({...value,file:scan.name,sheet:sheet||scan.name,floor,view,handle:cell.handle,note:cell.text.trim()});
    }
  }
  return out;
}
