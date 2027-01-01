import type {PlanCommand,PlanOp} from './cad-plan-types';

const scope=/^(?:수정안)?(a안?(?:과|와|·|및|\/)b안|b안?(?:과|와|·|및|\/)a안|두안|양안|양쪽안|둘다|a안|b안)(?:모두|둘다|만)?(?:의|은|는|에서|에|:)?/;
const bath=/^(?:간이)?화장실(?:의|은|을|:)?/;
const wall=/^(서측|서쪽|서|왼쪽|좌측|북측|북쪽|북|위쪽|상단|상측)(?:의)?(?:벽체?|칸막이(?:벽체?)?)/;
const door=/^(?:출입문|출입구|문)(?:의?위치)?/;
const size=/^(?:실의?)?(크기|치수|규격|가로폭|가로길이|가로|너비|폭|깊이|세로길이|세로|안길이)/;
const particle=/^(?:을|를|은|는|:)/;
const length=/^((?:[1-9]\d{0,2},\d{3}|\d{1,6})(?:\.\d{1,6})?)(mm|밀리미터|밀리|cm|센티미터|센티|m|미터)/;
const direction=/^(왼쪽|좌측|서쪽|서측|오른쪽|우측|동쪽|동측|위쪽|위|상단|북쪽|북측|아래쪽|아래|하단|남쪽|남측)(?:방향)?(?:으로|로)?/;
const movement=/^(?:(?:이동|이설|조정)(?:해|하고|시켜|시키고)?|옮겨|옮기고|밀어|밀고)?$/;
const setting=/^(?:으로|로)?(?:(?:변경|조정|수정|설정|적용)?(?:해|하고)?|바꿔|바꾸고|맞춰|맞추고)$/;

function measure(body:string){
  const match=length.exec(body);
  if(!match)throw new Error('각 치수에 숫자와 단위(mm, cm, m)를 붙여 주세요. 예시 “화장실 크기 3m × 1.8m”');
  const [,value,unit]=match;
  const metres=Number(value.replace(',',''))/(/^(mm|밀리)/.test(unit)?1000:/^(cm|센티)/.test(unit)?100:1);
  if(!Number.isFinite(metres)||metres<=0)throw new Error('치수와 이동 거리는 양수로 입력하세요.');
  return {metres,rest:body.slice(match[0].length)};
}

// A distance can precede or follow its direction, but cannot be a target coordinate.
function move(kind:'door'|'wall',axis:'x'|'y',body:string):PlanOp{
  const prefix=direction.exec(body);
  const {metres,rest}=measure(prefix?body.slice(prefix[0].length):body);
  const tail=rest.replace(/^만큼/,'');
  const dir=prefix??direction.exec(tail);
  if(!dir||!movement.test(prefix?tail:tail.slice(dir[0].length)))
    throw new Error('이동 방향과 거리를 함께 지정하세요. 예시 “화장실 출입문을 왼쪽으로 200mm 옮겨줘”');
  const x=/^(왼|좌|서|오른|우|동)/.test(dir[1]);
  if(x!==(axis==='x'))throw new Error('서측 벽과 출입문은 좌우로, 북측 벽은 위아래로 이동할 수 있습니다.');
  return {kind,axis,delta:/^(왼|좌|서|아래|하|남)/.test(dir[1])?-metres:metres};
}

function parseClause(raw:string):PlanOp{
  const part=raw.replace(/(?:주고|주세요|주십시오|줘요|줘|요)$/,'');
  const target=part.replace(bath,'');
  const side=wall.exec(target);
  if(side)return move('wall',/^(서|왼|좌)/.test(side[1])?'x':'y',target.slice(side[0].length).replace(particle,''));
  if(door.test(target))return move('door','x',target.replace(door,'').replace(particle,''));
  const spec=size.exec(target);
  if(!spec&&!(target!==part&&/^\d/.test(target)))
    throw new Error('화장실 서측 벽, 북측 벽, 실 크기 또는 화장실 출입문만 수정할 수 있습니다.');
  const {metres,rest}=measure(target.replace(size,'').replace(particle,''));
  if(!spec||/^(크기|치수|규격)$/.test(spec[1])){
    if(!/^[×x*]/.test(rest))throw new Error('화장실 크기는 가로 × 세로 순으로 입력하세요. 예시 “3m × 1.8m”');
    const second=measure(rest.slice(1));
    if(!setting.test(second.rest))throw new Error('실 크기의 목표 치수와 변경 요청을 확인하세요.');
    return {kind:'size',width:metres,depth:second.metres};
  }
  if(!setting.test(rest))throw new Error('폭과 깊이는 목표 치수로 지정하세요. 이동량은 벽과 방향을 함께 적어 주세요.');
  return /^(깊이|세로|안길이)/.test(spec[1])?{kind:'size',depth:metres}:{kind:'size',width:metres};
}

/** Parse the entire instruction before applying anything. The west edge
 * controls width and the north edge controls depth, so a target size and
 * a translation of the same edge in one instruction are ambiguous. */
export function parsePlanCommand(text:string):PlanCommand{
  if(typeof text!=='string'||!text.trim()||text.length>240)
    throw new Error('수정 요청을 240자 이내의 한 문장으로 입력하세요.');
  const raw=text.replace(/[ＡＢａｂ０-９ｍＭｃＣｘＸ㎜㎝．，！]/g,c=>c.normalize('NFKC')).toLowerCase();
  if(/[\r\n]|\d\s+\d|\d\s+[,.]|[,.]\s+\d/.test(raw))
    throw new Error('한 줄로 입력하고 숫자는 띄어 쓰지 마세요.');
  const instruction=raw.replace(/[ \t]/g,'').replace(/[.!]$/,'');
  const who=scope.exec(instruction);
  if(!who)throw new Error('문장 처음에 A안, B안 또는 두 안을 지정하세요.');
  const body=instruction.slice(who[0].length);
  if(/[ab]안|두안|둘다|양안|양쪽안/.test(body))throw new Error('대상은 처음에 한 번만 지정하세요. A·B안의 서로 다른 변경은 따로 요청하세요.');
  if(/계단|방화문/.test(body))throw new Error('기존 계단실과 계단 연결 방화문은 고정됩니다. 화장실 출입문을 지정하세요.');
  if(/말고|하지마|지마|않|취소|제외|금지|대신|또는|거나/.test(body))
    throw new Error('반영할 변경만 입력하세요. 제외 조건이나 선택지는 한 문장에 넣을 수 없습니다.');
  const parts=body.replace(/,?(?:그리고|및)/g,',').replace(/고(?=[가-힣])/g,'고,')
    .replace(/(m|미터|밀리|센티)(?=세로|깊이|가로|너비|폭)/g,'$1,').split(/,(?!\d)/);
  if(parts.length>3||parts.some(p=>!p)||body.endsWith('고'))
    throw new Error('벽·실 크기·출입문에 관한 요청을 한 번에 최대 세 개까지 입력할 수 있습니다.');
  const ops=parts.map(parseClause);
  const changed=new Set<string>();
  for(const op of ops){
    const keys=op.kind==='size'?[op.width?'x':'',op.depth?'y':'']: [op.kind==='door'?'door':op.axis];
    for(const key of keys){
      if(!key)continue;
      if(changed.has(key))throw new Error('같은 벽의 이동과 실 치수를 중복 지정하거나 문을 두 번 이동할 수 없습니다.');
      changed.add(key);
    }
  }
  return {plan:who[1]==='a안'?'A':who[1]==='b안'?'B':'both',ops};
}
