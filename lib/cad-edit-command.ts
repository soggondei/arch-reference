import type {Facade} from './building-types';
import type {Pattern} from './facade-design';

type Distance={mode:'set'|'delta';m:number};
type Dimension='sill'|'height'|'width';
export type CadCommand={
  plan?:'A'|'B'|'both';
  finish?:Facade;
  pattern?:Pattern;
  sill?:Distance;
  height?:Distance;
  width?:Distance;
};

const materials:Record<string,Facade>={징크:'metal',벽돌:'brick',석재:'stone',백색미장:'white',흰색미장:'white'};
const windows:Record<string,Pattern>={
  가로연속창:'ribbon',연속창:'ribbon',세로분절창:'vertical',분절창:'vertical',수직루버창:'screen',루버창:'screen'
};
const dimensions:[Dimension,RegExp][]=[
  ['sill',/^(?:창턱|창대|창(?:호|문)?(?:의)?하단)(?:높이)?/],
  ['height',/^창(?:호|문)?(?:의)?(?:높이|세로길이)/],
  ['width',/^창(?:호|문)?(?:의)?(?:폭|너비|가로폭|가로길이)/]
];
const units:Record<string,number>={mm:1000,밀리미터:1000,밀리:1000,cm:100,센티미터:100,센티:100,m:1,미터:1};
const positive:Record<Dimension,RegExp>={
  sill:/^(올려|높여|(?:올리|높이)[고기]|상향)$/,
  height:/^(늘려|높여|키워|(?:늘리|높이|키우)[고기]|증가|확대)$/,
  width:/^(늘려|넓혀|키워|(?:늘리|넓히|키우)[고기]|증가|확대)$/
};
const negative:Record<Dimension,RegExp>={
  sill:/^(내려|낮춰|(?:내리|낮추)[고기]|하향)$/,
  height:/^(줄여|낮춰|(?:줄이|낮추)[고기]|감소|축소)$/,
  width:/^(줄여|좁혀|(?:줄이|좁히)[고기]|감소|축소)$/
};
const setting=/^(?:으로|로)?(?:(?:변경|설정|조정|수정|교체|적용)?(?:해|하[고기])?|바꿔|맞춰|(?:바꾸|맞추)[고기])$/;
const particle=/^(?:을|를|은|는|:)/;

function distance(key:Dimension,body:string):Distance{
  const match=/^((?:[1-9]\d{0,2},\d{3}|\d{1,6})(?:\.\d{1,6})?)(mm|밀리미터|밀리|cm|센티미터|센티|m|미터)(.*)$/.exec(body);
  if(!match)throw new Error('치수마다 숫자와 단위(mm, cm, m)를 함께 입력하세요. 예시 “창 폭을 100mm 줄여줘”');
  const [,number,unit,verb]=match;
  const m=Number(number.replace(',',''))/units[unit];
  const absolute=setting.test(verb);
  if(!Number.isFinite(m)||!(m>0||(key==='sill'&&absolute&&m===0)))
    throw new Error('치수는 양수로 입력하세요. 창턱을 지정할 때만 0을 사용할 수 있습니다.');
  if(absolute)return {mode:'set',m};
  const direction=verb.replace(/^씩/,'').replace(/(?:해|하[고기])$/,'');
  if(positive[key].test(direction))return {mode:'delta',m};
  if(negative[key].test(direction))return {mode:'delta',m:-m};
  throw new Error('목표 치수와 변경량을 구분하세요. 예시 “창 높이 2m” 또는 “창 높이를 200mm 줄여줘”');
}

// Match the entire clause. A known instruction followed by unknown words
// must never silently perform only the recognised part of an edit.
function clause(text:string):CadCommand{
  const part=text.replace(/(?:주고|주세요|주십시오|줘요|줘|요)$/,'');
  for(const [key,pattern] of dimensions){
    const target=pattern.exec(part);
    if(target)return {[key]:distance(key,part.slice(target[0].length).replace(particle,''))};
  }
  const target=/^(외장재|외장마감재?|외장|외벽마감재?|외벽|마감재|창호(?:유형|형식|패턴)?|창문|창)/.exec(part);
  if(target){
    const body=part.slice(target[0].length).replace(particle,'');
    const isWindow=target[0].startsWith('창');
    for(const name of Object.keys(isWindow?windows:materials)){
      if(body.startsWith(name)&&setting.test(body.slice(name.length)))
        return isWindow?{pattern:windows[name]}:{finish:materials[name]};
    }
    throw new Error(isWindow?'창호는 가로 연속창, 세로 분절창, 수직 루버창 중에서 선택하세요.':
      '외장재는 징크, 벽돌, 석재, 백색 미장 중에서 선택하세요.');
  }
  throw new Error('외장재, 창호 유형, 창턱, 창 높이, 창 폭을 지정하세요. 예시 “A안 창턱을 100mm 올려줘”');
}

/** Pure, bounded parser. An omitted plan leaves selection to the UI.
 * Distances are metres. The caller checks geometry against each storey. */
export function parseCadCommand(text:string):CadCommand{
  if(typeof text!=='string'||!text.trim()||text.length>240)
    throw new Error('변경 요청을 240자 이내의 한 문장으로 입력하세요.');
  // Expand width and unit forms without silently turning superscripts or
  // circled digits into extra distance digits through general NFKC folding.
  const raw=text.replace(/[ＡＢａｂ０-９ｍＭｃＣ㎜㎝．，！]/g,c=>c.normalize('NFKC')).trim().toLowerCase();
  if(/[\r\n]|\d\s+\d|말고|하지마|않|취소|제외|금지/.test(raw))
    throw new Error('원하는 변경만 한 줄에 입력하세요. 숫자는 띄어 쓰지 마세요.');
  let body=raw.replace(/[ \t]/g,'').replace(/[.!]$/,'');
  const result:CadCommand={};
  const scope=/^(?:수정안)?(a안?(?:과|와|·|및)b안|b안?(?:과|와|·|및)a안|두안|양쪽안|둘다|양안|a안|b안)(?:모두|둘다|만)?(?:의|은|는|에서|에|:)?/.exec(body);
  if(scope){
    result.plan=scope[1]==='a안'?'A':scope[1]==='b안'?'B':'both';
    body=body.slice(scope[0].length);
  }
  if(/[ab]안|두안|둘다|양안|양쪽안/.test(body))
    throw new Error('문장 처음에 대상을 한 번만 지정하세요. A안과 B안에 다른 변경을 하려면 따로 입력하세요.');
  const parts=body.replace(/,?(?:그리고|및)/g,',').replace(/고(?=창|외|마감재)/g,'고,').split(/,(?!\d)/);
  if(parts.some(p=>!p)||body.endsWith('고'))throw new Error('연결한 요청의 대상과 변경 내용을 확인하세요.');
  for(const part of parts){
    const change=clause(part);
    if(Object.keys(change).some(key=>Object.hasOwn(result,key)))
      throw new Error('같은 항목의 치수나 사양은 한 번만 지정하세요.');
    Object.assign(result,change);
  }
  return result;
}
