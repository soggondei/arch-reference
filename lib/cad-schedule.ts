import type { CadScan } from './cad-client';

export type Schedule = {
  title: string;
  footprint?: number;
  gross?: number;
  far?: number;
  notes: string[];
  tentative?: boolean;
};

type Metric = 'footprint' | 'gross' | 'far';
type Cell = CadScan['texts'][number] & { key: string };
type Located = Cell & { x: number; y: number };
type Revision = '변경 후' | '변경 전' | '';
type Entry = {
  metric: Metric; value: number; label: Cell; note: string; version: Revision;
  column?: {x: number; y: number; width: number};
};
const names = { footprint:'건축면적', gross:'연면적', far:'용적률 산정용 연면적' };
const limit = 300;
const labelPattern = /^(용적[률율](?:산정(?:용|시|기준)?)?(?:연|바닥)?면적|건축면적|(?:총|전체)?연면적)/;
const numberPattern = /^((?:\d{1,3}(?:,\d{3}){1,2}|\d{1,9})(?:\.\d{1,6})?)(㎡)?$/;
const versionPattern = /^(기존적법|기존|당초|기정|변경전|증축전|변경후|증축후|증축포함|최종안|변경안)/;

function compact(text: string) {
  return text.normalize('NFKC').replace(/제곱미터|m\s*\^?\s*2(?!\d)/gi,'㎡')
    .replace(/(\d)\s+(?=\d)/g,'$1?').replace(/\s/g,'');
}
function version(s: string): Revision {
  if (!s) return '';
  return /^(?:변경후|증축후|증축포함|최종안|변경안)$/.test(s) ? '변경 후' : '변경 전';
}
function quantity(s: string) {
  const match = numberPattern.exec(s);
  if (!match) return;
  const value = Number(match[1].replaceAll(',',''));
  if (value > 0) return {value, unit:!!match[2]};
}
function heading(s: string) {
  const revision = versionPattern.exec(s)?.[1] ?? '';
  const label = labelPattern.exec(s.slice(revision.length))?.[1];
  if (!label) return;
  const metric: Metric = label.startsWith('용적') ? 'far' : label==='건축면적' ? 'footprint' : 'gross';
  const rest = s.slice(revision.length+label.length).replace(/^[:=]/,'');
  const tail = rest.replace(/^(?:\(㎡\)|\[㎡\]|㎡)[:=]?/,'');
  return { metric, tail, unit:rest!==tail, version:version(revision) };
}

function tableEntries(cells: Located[]): Entry[] {
  const amounts = cells.flatMap(c=>{
    const n=quantity(c.key);
    return n ? [{...c,...n}] : [];
  }).sort((a,b)=>a.x-b.x);
  const headers = cells.filter(c=>versionPattern.exec(c.key)?.[0]===c.key || /^(?:증축|금회증축|증축분|합계|총계)$/.test(c.key));
  const units = cells.filter(c=>/^(?:단위|면적)?:?[(\[]?㎡(?:[)\]]|[/·,]?(?:비율)?%)?$/.test(c.key));
  const entries: Entry[] = [];

  for (const label of cells) {
    if (entries.length>limit) break;
    const h = heading(label.key);
    if (!h || h.tail) continue;
    // Anchor row tolerance to the first numeric cell's horizontal offset.
    const row: typeof amounts = [];
    for (const cell of amounts) {
      const dx = cell.x-label.x;
      if (dx<=0) continue;
      const width = row.length ? row[0].x-label.x : dx;
      if (dx>width*2.7) break;
      if (Math.abs(cell.y-label.y)<=width*0.03) row.push(cell);
      if (row.length>3) break;
    }
    if (!row.length || row.length>3) continue;
    const width = row[0].x-label.x;
    const unit = units.find(c=>c.y>=label.y && c.y-label.y<=3*width && Math.abs(c.x-label.x)<3*width);
    const values = row.map(cell=>{
      const header = headers.filter(c=>c.y>label.y && c.y-label.y<=3*width && Math.abs(c.x-cell.x)<=width*0.32)
        .sort((a,b)=>a.y-b.y || Math.abs(a.x-cell.x)-Math.abs(b.x-cell.x))[0];
      const summed = header && /^(합계|총계)$/.test(header.key);
      const added = header && /^(증축|금회증축|증축분)$/.test(header.key);
      const revision: Revision = summed ? '변경 후' : header ? version(header.key) : h.version;
      return {cell,header,revision,summed,added};
    });
    // A change column is a delta, never a second building area.
    const added = values.find(v=>v.added);
    const prior = values.find(v=>v.header && !v.added && v.revision==='변경 전');
    const total = values.find(v=>v.summed || v.revision==='변경 후');
    if (values.length>1 && (!prior || !total || (values.length===3 && !added))) continue;
    if (values.some(v=>v.summed || v.added)) {
      if (!prior || !total || Math.abs(prior.cell.value+(added?.cell.value??0)-total.cell.value)>0.000001) continue;
      if (added && !added.cell.unit && !h.unit && !unit) continue;
    }
    for (const {cell,header,revision,added:isChange} of values) {
      if (isChange) continue;
      if (!h.unit && !cell.unit && !unit) continue;
      if (h.version && revision!==h.version) continue;
      const refs=[label,cell,...(header?[header]:[]),...(!h.unit&&!cell.unit&&unit?[unit]:[])];
      if (cell===total?.cell && added?.header && prior?.header) refs.push(prior.header,prior.cell,added.header,added.cell);
      entries.push({metric:h.metric,value:cell.value,label,version:revision,column:{x:cell.x,y:cell.y,width},
        note:names[h.metric]+' · '+refs.map(c=>'#'+c.handle+' '+c.text).join(' · ')});
    }
  }
  return entries;
}

function compatible(a: Entry, b: Entry) {
  if (a.version!==b.version) return false;
  if (a.column && b.column) {
    const width = Math.min(a.column.width,b.column.width);
    return Math.abs(a.column.x-b.column.x)<width*0.3 && Math.abs(a.column.y-b.column.y)<width*3;
  }
  if (a.column || b.column) return false;
  return a.label.handle===b.label.handle;
}

// Cross-check a separate, uniquely identifiable floor schedule. The two
// independent columns must reconcile both with their own subtotals and
// with the before/after summary. Never use this as a second area source.
function floorCheck(cells:Located[],groups:Entry[][]) {
  const only=<T,>(a:T[])=>a.length===1?a[0]:undefined;
  const before=only(groups.flat().filter(e=>e.metric==='gross' && e.version==='변경 전'));
  const after=only(groups.flat().filter(e=>e.metric==='gross' && e.version==='변경 후'));
  const title=only(cells.filter(c=>/^층별면적(?:개요|표)$/.test(c.key)));
  const old=only(cells.filter(c=>c.key==='기존면적'));
  if(!before||!after||!title||!old||old.y>=title.y||old.x<=title.x)return;
  const gap=title.y-old.y;
  const add=only(cells.filter(c=>c.key==='면적' && Math.abs(c.y-old.y)<gap*0.2 && c.x>old.x && c.x-old.x<gap*16));
  if(!add||!cells.some(c=>/^(증축건물|금회증축)$/.test(c.key)&&c.x>old.x&&c.x<add.x&&Math.abs(c.y-old.y)<gap))return;
  if(![old,add].every(h=>cells.some(c=>c.key==='㎡'&&Math.abs(c.x-h.x)<gap&&c.y<h.y&&h.y-c.y<gap*1.5)))return;
  const total=only(cells.filter(c=>/^(총계|합계)$/.test(c.key)&&Math.abs(c.x-title.x)<gap*2&&c.y<old.y));
  if(!total)return;
  const names=cells.filter(c=>/^(지상|지하)\d{1,3}층$/.test(c.key)&&Math.abs(c.x-total.x)<gap*0.5&&c.y>total.y&&c.y<old.y)
    .sort((a,b)=>b.y-a.y);
  if(!names.length||names.length>200||new Set(names.map(n=>n.key)).size!==names.length)return;
  const read=(column:Located,row:Located)=>only(cells.filter(c=>Math.abs(c.y-row.y)<gap*0.18&&Math.abs(c.x-column.x)<gap*0.8&&quantity(c.key)));
  const value=(c?:Located)=>c?quantity(c.key)!.value:0;
  const base=read(old,total), extra=read(add,total);
  if(!base||!extra||Math.abs(value(base)-before.value)>0.00001||Math.abs(value(extra)+before.value-after.value)>0.00001)return;
  let existing=0,added=0;
  const notes:string[]=[];
  for(const row of names){
    const a=read(old,row), b=read(add,row);
    if(!a&&!b)return;
    existing+=value(a);added+=value(b);
    notes.push(row.key+' · '+[a?'기존 '+a.text+' #'+a.handle:'',b?'증축 '+b.text+' #'+b.handle:''].filter(Boolean).join(' + '));
  }
  const match=Math.abs(existing-before.value)<0.00001&&Math.abs(added-value(extra))<0.00001;
  const line='층별 표 대조 #'+title.handle+' · 기존 '+Number(existing.toFixed(4))+' + 증축 '+Number(added.toFixed(4))+
    ' = '+Number((existing+added).toFixed(4))+' ㎡ · '+(match?'변경 후 연면적 일치':'불일치, 원본 확인 필요');
  return {match,notes:[line,...notes]};
}

/** Read explicit square metres only. These are schedule references, never geometry
 * or inferred values from building coverage / floor area percentages. */
export function cadSchedule(scan: CadScan): Schedule[] {
  const cells: Cell[] = scan.texts.map(t=>({...t,key:compact(t.text)}));
  const located = cells.flatMap(t=>t.position ? [{...t,x:t.position[0],y:t.position[1]}] : []);
  const entries = tableEntries(located);
  const tentative: Schedule[] = [];
  for (const label of cells) {
    if (entries.length+tentative.length>limit) break;
    const hint = /^면적표기준증축([\d.,]+㎡)[,·/]전체([\d.,]+㎡)\.?$/.exec(label.key);
    if (hint) {
      const addition = quantity(hint[1]), total = quantity(hint[2]);
      if (addition && total && total.value>=addition.value) {
        tentative.push({title:'면적표 인용 · 전체 면적 #'+label.handle,gross:total.value,tentative:true,
          notes:['#'+label.handle+' '+label.text,'‘전체’가 연면적인지 원 면적표에서 확인하세요. 증축분을 다시 더하지 않았습니다.']});
      }
      continue;
    }
    for (const part of label.key.split(/[·/;|,](?!\d)|(?<=㎡)(?=건축면적|연면적|용적[률율])/)) {
      const h = heading(part.replace(/\.$/,''));
      if (!h) continue;
      const amount = quantity(h.tail);
      if (amount && (h.unit || amount.unit)) {
        entries.push({metric:h.metric,value:amount.value,label,version:h.version,
          note:names[h.metric]+' · #'+label.handle+' '+label.text});
      }
    }
  }

  const groups: Entry[][] = [];
  for (const entry of entries) {
    const group = groups.find(g=>g.every(item=>item.metric!==entry.metric && compatible(item,entry)));
    if (group) group.push(entry);
    else groups.push([entry]);
  }
  const rank = {'변경 후':0,'':1,'변경 전':2};
  const check=floorCheck(located,groups);
  return groups.sort((a,b)=>rank[a[0].version]-rank[b[0].version] || b.length-a.length).map(group=>{
    const first=group[0];
    const schedule: Schedule={title:'도면 기재값 · '+(first.version || '면적')+' #'+first.label.handle,notes:[]};
    for (const item of group) {
      schedule[item.metric]=item.value;
      schedule.notes.push(item.note);
    }
    if(check&&first.version==='변경 후'&&schedule.gross!==undefined){
      schedule.notes.push(...check.notes);
      if(!check.match)schedule.tentative=true;
    }
    if (entries.length+tentative.length>limit) schedule.notes.push('면적표 후보가 많아 일부만 표시합니다. 필요한 표만 선택해 다시 읽으세요.');
    return schedule;
  }).concat(tentative);
}
