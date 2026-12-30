import { areaValue } from './submission-check';
import type { DrawingReadout } from './drawing-labels';
import type { CadScan } from './cad-client';

export type DrawingField = { value: string; source: string; text?: string; details?:string[] };
export type ReviewDocument = {
  name: string; readout?: DrawingReadout; cad?: CadScan;
  fields: Record<'number'|'version'|'area', DrawingField>;
};
export type Approval = { number: string; version: string; source: string };
export function blankDocument(): ReviewDocument {
  const blank = () => ({ value: '', source: '' });
  return { name:'', fields: { number:blank(), version:blank(), area:blank() } };
}

export function provenance(doc: ReviewDocument, key: keyof ReviewDocument['fields']) {
  const field = doc.fields[key];
  if (doc.readout && !field.source.trim()) return '';
  return [doc.name.trim(), field.source.trim()].filter(Boolean).join(' · ');
}

export type Comparison = { label:string; status:'unknown'|'issue'|'ok'; detail:string };
const token = (s:string) => s.normalize('NFKC').trim().replace(/[‐‑–]/g,'-').replace(/\s*([_.-])\s*/g,'$1').toUpperCase();

export function compareDrawing(approval: Approval, drawing:ReviewDocument, report:ReviewDocument, sameBasis:boolean) {
  const compare = (key:'number'|'version', label:string):Comparison => {
    const normalize = (raw:string) => key==='version'
      ? token(raw).replace(/^(?:REVISION|REV|개정번호|개정)\.?\s*(?=[0-9A-Z])/,'') : token(raw);
    const expected = normalize(approval[key]);
    const current = normalize(drawing.fields[key].value);
    if (!/[\p{L}\p{N}]/u.test(expected) || !approval.source.trim())
      return { label, status:'unknown', detail:'승인값과 근거 필요' };
    if (!/[\p{L}\p{N}]/u.test(current) || !provenance(drawing,key))
      return { label, status:'unknown', detail:'검토 도면의 값과 출처 필요' };
    const equal = expected === current;
    return { label, status:equal?'ok':'issue', detail:'승인 '+expected+' · 도면 '+current };
  };
  const number = compare('number','도면번호');
  const version = compare('version','개정번호');
  if (number.status !== 'ok') {
    version.status = 'unknown';
    version.detail = '같은 도면번호인지 먼저 확인하세요.';
  }
  const a = areaValue(drawing.fields.area.value), b = areaValue(report.fields.area.value);
  const area: Comparison = {label:'연면적',status:'unknown',detail:'두 자료의 값과 출처 필요'};
  if (a && b && provenance(drawing,'area') && provenance(report,'area')) {
    if (!sameBasis) area.detail = '같은 산정 기준인지 확인 필요';
    else {
      area.status = a === b ? 'ok' : 'issue';
      area.detail = a === b ? (a / 10000)+' ㎡' : '도면이 설명서보다 '+(Math.abs(a-b)/10000)+' ㎡ '+(a>b?'큼':'작음');
    }
  }
  return [number,version,area];
}

export const statusName = {ok:'일치',issue:'불일치',unknown:'미확인'};
export function reviewText(rows:Comparison[], approval:Approval, drawing:ReviewDocument, report:ReviewDocument) {
  function evidence(doc:ReviewDocument, field:keyof ReviewDocument['fields']) {
    const item=doc.fields[field];
    return item.value.trim() ? [item.value,provenance(doc,field)||'출처 미입력',item.text||'직접 입력'].join(' / ') : '미입력';
  }
  return [
    ...rows.map(r=>r.label+' · '+statusName[r.status]+' · '+r.detail),
    '', '승인 근거 · '+(approval.source||'미입력'),
    '승인 도면번호 · '+(approval.number||'미입력')+' / 개정번호 · '+(approval.version||'미입력'),
    '도면번호 · '+evidence(drawing,'number'), '개정번호 · '+evidence(drawing,'version'),
    '도면 연면적(㎡) · '+evidence(drawing,'area'), '설명서 연면적(㎡) · '+evidence(report,'area'),
    ...[drawing,report].flatMap(doc=>(doc.readout?.notes??[]).map(note=>doc.name+' · '+note)),
    ...(drawing.fields.area.details?['',...drawing.fields.area.details]:[]),
    '', drawing.fields.area.details
      ? 'ZYXCAD 도면 검토값입니다. 기재값과 도형 산출의 구분, 중첩과 공제 범위, 축척과 층을 확인하세요.'
      : '선택한 문자 표기와 입력값만 대조했습니다. 산정 범위와 원본 도면의 형상은 별도로 확인하세요.',
  ].join('\r\n');
}
