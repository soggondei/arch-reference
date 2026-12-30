import type { CompetitionData } from './types';

// Only explicit team requirements are persisted in competition_data. Never put the
// operator's file inventory, measurements or signed URLs in this object.
export interface SubmissionRule {
  id: string;
  title: string;
  formats: string;
  filename: string;
  maxPages: string;
  drawing: string;
  revision: string;
  source: string;
  manual: string;
  a3Landscape?: boolean;
}
export type ArchiveSpec = { maxMB: number; pinName: boolean };
export type AmendmentRecord = {
  kind:'qa'|'correction'; issued:string; digest:string; pages:number; checkedAt:string;
  baseVersion:number; comparedOriginal:boolean;
  changes:{label:string; before:string; after:string; page:number}[];
};
export type CheckedArchive = { name: string; size: number };
export interface SubmissionPlan {
  /** Browser-only sandbox. Never serialize as shared criteria. */
  trialOnly?: true;
  version: number;
  basis: string;
  area: boolean;
  confirmed: boolean;
  rules: SubmissionRule[];
  codex?: { note: string; syncedAt: string; pc?:{ digest:string; pages:number; checkedAt:string } };
  archive?: ArchiveSpec;
  amendments?: AmendmentRecord[];
}
export interface Candidate {
  id: string;
  name: string;
  size: number;
  pages?: number;
  nonA3Landscape?: number[];
  error?: string;
  pending?: boolean;
}
export type ReviewInputs = {
  selected: Record<string, string>;
  verified: Record<string, boolean>;
  drawingArea: string;
  reportArea: string;
  drawingSource: string;
  reportSource: string;
};
export type CheckRow = {
  key: string; title: string; status: 'ok' | 'issue' | 'unknown';
  detail: string; file?: Candidate; rule?: SubmissionRule;
};

export function newRule(title = '', formats = ''): SubmissionRule {
  return { id: crypto.randomUUID(), title, formats, filename: '', maxPages: '', drawing: '', revision: '', source: '', manual: '' };
}
export function blankInputs(): ReviewInputs {
  return { selected: {}, verified: {}, drawingArea: '', reportArea: '', drawingSource: '', reportSource: '' };
}
export function newPlan(): SubmissionPlan {
  return { version: 0, basis: '', area: false, confirmed: false, rules: [] };
}
const norm = (s: string) => s.normalize('NFC').trim().toLowerCase();
const compact = (s: string) => norm(s).replace(/[\s_.()-]+/gu,'');
export const extension = (name: string) => norm(name).match(/^.+\.([a-z0-9]{1,12})$/)?.[1] ?? '';
export const formatsOf = (s: string) => [...new Set(norm(s).split(/[,/\s]+/).filter(Boolean).map(v => v.replace(/^\./,'')))];
function sameName(a: string, b: string) {
  return a.normalize('NFC') === b.normalize('NFC');
}
function token(value: string, wanted: string) {
  const parts = norm(value).split(/[^a-z0-9가-힣]+/).filter(Boolean);
  const request = norm(wanted).split(/[^a-z0-9가-힣]+/).filter(Boolean);
  return request.length > 0 && parts.some((_, i) => request.every((part, k) => part === parts[i+k]));
}

export function suggestions(data: CompetitionData) {
  const items = new Map<string, { title: string; source: string; manual: string; formats: string }>();
  function add(title: string, source: string, manual = '') {
    const key = compact(title);
    if (!key) return;
    const prior = items.get(key);
    const formats = title.match(/\b(pdf|dwg|dxf|jpg|png|jpeg|hwp|hwpx|xlsx|zip|pptx|docx|ifc)\b/i)?.[1].toUpperCase() ?? '';
    if (prior) {
      if (manual.trim() && !prior.manual.split(' / ').includes(manual.trim())) prior.manual = [prior.manual, manual.trim()].filter(Boolean).join(' / ');
      return;
    }
    items.set(key, {title: title.trim(), source, manual: manual.trim(), formats});
  }
  for (const raw of data.submissions?.split(/[,\n]/) ?? []) add(raw,'공고 원문');
  for (const task of data.schedules ?? []) {
    if (task.status === 'cancelled') continue;
    for (const item of task.deliverables ?? []) add(item.title,'업무 · '+task.taskName,item.criteria);
  }
  return [...items.values()];
}

function text(value: unknown, max: number) {
  if (typeof value !== 'string' || value.length > max) throw new Error('점검 기준의 입력값과 글자 수를 확인해 주세요.');
  return value.trim();
}
// Keep the trusted, already stored history when a draft from an older tab omits it.
// One save may append at most one structured record. Never persist page text or quotes.
function historyFor(current: SubmissionPlan | undefined, draft: SubmissionPlan) {
  const previous=current?.amendments??[];
  const all=draft.amendments??previous;
  if(!Array.isArray(all)||all.length<previous.length||all.length>previous.length+1)
    throw new Error('추가 문서 이력을 다시 확인하세요.');
  if(all.length===previous.length)return previous;
  const entry=all[previous.length];
  if(!current || !entry || entry.baseVersion!==current.version || draft.confirmed ||
    previous.some(r=>r.issued>entry.issued) ||
    !['qa','correction'].includes(entry.kind) || typeof entry.comparedOriginal!=='boolean' ||
    !/^[0-9a-f]{64}$/.test(entry.digest)||previous.some(v=>v.digest===entry.digest)||
    entry.digest===current.codex?.pc?.digest||!Number.isInteger(entry.pages)||entry.pages<1||entry.pages>120||
    !Number.isFinite(Date.parse(entry.checkedAt))||!/^\d{4}-\d{2}-\d{2}$/.test(entry.issued)||
    !Number.isFinite(Date.parse(entry.issued))||new Date(entry.issued).toISOString().slice(0,10)!==entry.issued||
    !Array.isArray(entry.changes)||entry.changes.length>80)throw new Error('추가 문서의 판본, 근거 또는 중복 여부를 확인하세요.');
  const next:AmendmentRecord={
    baseVersion:current.version,kind:entry.kind,issued:text(entry.issued,10),pages:entry.pages,
    digest:text(entry.digest,64),checkedAt:text(entry.checkedAt,32),comparedOriginal:entry.comparedOriginal,
    changes:entry.changes.map(item=>{
      if(!Number.isInteger(item.page)||item.page<1||item.page>entry.pages||!item.label.trim()||!item.after.trim())
        throw new Error('변경 내용과 근거 쪽을 확인하세요.');
      if([item.label,item.before,item.after].some(v=>/@|:\/\/|[a-z]{2}-?\d{5}(?!\d)|01[016789][.-]?\d{3,4}[.-]?\d{4}|Bearer|API_KEY|[<>\\]/i.test(v.normalize('NFKC').replace(/\s/g,''))))
        throw new Error('변경 이력에 비공개 문구를 포함할 수 없습니다.');
      return {label:text(item.label,200),before:text(item.before,500),after:text(item.after,500),page:item.page};
    }),
  };
  return [...previous,next];
}
export function ruleError(r: SubmissionRule) {
  const formats = formatsOf(r.formats);
  if (!r.title.trim()) return '제출물 이름을 입력하세요.';
  if (!formats.length || formats.some(x => !/^[a-z0-9]{1,12}$/.test(x))) return '허용 형식을 PDF 또는 JPG, PNG처럼 입력하세요.';
  if (r.a3Landscape && (formats.length!==1 || formats[0]!=='pdf')) return 'A3 가로 검사는 PDF 단일 형식에만 적용됩니다.';
  if (r.filename.trim() && (/[\\/:*?"<>|\x00-\x1f]/.test(r.filename) || !formats.includes(extension(r.filename)))) {
    return '지정 파일명은 경로 없이 허용한 확장자까지 입력하세요.';
  }
  if (r.maxPages && (formats.length !== 1 || formats[0] !== 'pdf' || !/^[1-9]\d{0,4}$/.test(r.maxPages))) {
    return '쪽수 제한은 PDF 단일 형식에만 1~99999 사이의 정수로 입력하세요.';
  }
  if (r.revision.trim() && !r.drawing.trim()) return '승인 버전과 함께 도면번호를 입력하세요.';
  if ([r.drawing,r.revision].some(s=>s.trim() && !token(s,s))) return '도면번호와 버전에 문자나 숫자가 필요합니다.';
  return '';
}
export function planError(plan: SubmissionPlan) {
  if (!plan.basis.trim()) return '점검 근거로 사용한 지침서나 정정 공고의 판본을 입력하세요.';
  if (!plan.rules.length) return '필수 제출물을 1개 이상 추가하세요.';
  if (plan.rules.length > 80) return '제출물은 최대 80개까지 등록할 수 있습니다.';
  if (plan.archive && (!Number.isSafeInteger(plan.archive.maxMB) || plan.archive.maxMB<0 || plan.archive.maxMB>99999 || typeof plan.archive.pinName!=='boolean')) return 'ZIP 용량은 MB 단위의 정수로 입력하세요.';
  const files = new Set<string>();
  const ids = new Set<string>();
  for (const r of plan.rules) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(r.id) || r.id in Object.prototype || ids.has(r.id)) return '제출물 식별자가 중복되거나 잘못되었습니다.';
    ids.add(r.id);
    const message = ruleError(r);
    if (message) return (r.title.trim() || '제출물') + ' · ' + message;
    const name = norm(r.filename);
    if (name && files.has(name)) return '같은 지정 파일명은 하나의 기준으로 합쳐 주세요.';
    if (name) files.add(name);
  }
  return '';
}

export function updateSubmissionPlan(current: CompetitionData, draft: SubmissionPlan): CompetitionData {
  if(draft.trialOnly)throw new Error('시험 기준은 저장할 수 없습니다.');
  if (current.workspaceKind) throw new Error('설계공모에서만 점검 기준을 저장할 수 있습니다.');
  if (draft.version !== (current.submissionPlan?.version ?? 0)) throw new Error('다른 사용자가 점검 기준을 변경했습니다. 새로고침 후 다시 확인하세요.');
  if (!Number.isSafeInteger(draft.version) || !Array.isArray(draft.rules) || typeof draft.area !== 'boolean' || typeof draft.confirmed !== 'boolean') {
    throw new Error('점검 기준 형식이 올바르지 않습니다.');
  }
  const pc=draft.codex?.pc;
  const history=historyFor(current.submissionPlan,draft);
  if(pc && (!/^[0-9a-f]{64}$/.test(pc.digest)||!Number.isInteger(pc.pages)||pc.pages<1||pc.pages>120||!Number.isFinite(Date.parse(pc.checkedAt))))throw new Error('지침서 대조 정보를 확인하세요.');
  const plan: SubmissionPlan = {
    version: draft.version + 1, basis: text(draft.basis, 300), area: draft.area, confirmed: draft.confirmed,
    ...(history.length?{amendments:history}:{}),
    ...(draft.codex ? {codex:{note:text(draft.codex.note,1200),syncedAt:text(draft.codex.syncedAt,32),
      ...(pc?{pc:{digest:text(pc.digest,64),pages:pc.pages,checkedAt:text(pc.checkedAt,32)}}:{})}} : {}),
    ...(draft.archive ? {archive:{maxMB:draft.archive.maxMB,pinName:draft.archive.pinName}} : {}),
    rules: draft.rules.map(r=>({
      id:text(r.id,80), title:text(r.title,160), formats:text(r.formats,80), filename:text(r.filename,240),
      maxPages:text(r.maxPages,5), drawing:text(r.drawing,64), revision:text(r.revision,32),
      source:text(r.source,240), manual:text(r.manual,500),
      ...(r.a3Landscape===true ? {a3Landscape:true} : {}),
    })),
  };
  const error = planError(plan);
  if (error) throw new Error(error);
  return { ...current, submissionPlan:plan };
}

export function areaValue(s: string) {
  if (!/^(?:\d{1,10}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d{1,4})?$/.test(s.trim())) return;
  const n = Number(s.trim().replaceAll(',',''));
  return n>0 ? Math.round(n*10000) : undefined;
}
function resolve(r: SubmissionRule, files: Candidate[], id?: string) {
  if (id) return files.filter(f => f.id === id);
  if (r.filename.trim()) return files.filter(f=>norm(f.name) === norm(r.filename));
  if (r.drawing.trim()) return files.filter(f=>token(f.name.replace(/\.[^.]+$/,''), r.drawing));
  const key = compact(r.title.replace(/\s*\b(pdf|dwg|jpg|png|zip|dxf|xlsx|hwpx?)\b$/i,''));
  return key ? files.filter(f=>compact(f.name.replace(/\.[^.]+$/,'')).includes(key)) : [];
}
export function evaluateSubmission(plan: SubmissionPlan, files: Candidate[], input: ReviewInputs, archive?: CheckedArchive): CheckRow[] {
  const rows: CheckRow[] = [];
  const error = planError(plan);
  if (error || !plan.confirmed) rows.push({key:'basis',title:'점검 기준',status:'unknown',detail:error || '지침과 정정 사항을 확인하고 기준을 확정하세요.'});
  if (error) return rows;
  if (plan.archive) {
    const row={key:'archive',title:'제출 ZIP'};
    if (!archive) rows.push({...row,status:'unknown',detail:'최종 ZIP 1개를 선택해 파일명·용량·구성을 확인하세요.'});
    else {
      const issues:string[]=[];
      const spec=plan.archive;
      if (!/\.zip$/i.test(archive.name)) issues.push('ZIP 형식 필요');
      else if (spec.pinName && !/^[A-Z]{2}-\d{5}\.zip$/.test(archive.name)) issues.push('PIN 파일명 형식 확인 · 영문 대문자 2자-숫자 5자리.zip');
      if (!Number.isSafeInteger(archive.size) || archive.size<=0) issues.push('크기 오류');
      else if (spec.maxMB && archive.size>spec.maxMB*1000000) issues.push(spec.maxMB+'MB 초과');
      if (files.length!==plan.rules.length) issues.push('내부 파일 '+files.length+'개 / 기준 '+plan.rules.length+'개');
      rows.push({...row,status:issues.length?'issue':'ok',detail:[
        archive.size.toLocaleString('ko-KR')+' B', ...issues,
        ...(issues.length?[]:['내부 파일 '+files.length+'개',spec.pinName?'PIN 형식 일치 · 등록번호 대조는 직접 확인':'ZIP 확인']),
      ].join(' · ')});
    }
  }
  const matched = plan.rules.map(r=>resolve(r,files,input.selected[r.id]));
  const count = new Map<string, number>();
  for (const hits of matched) if (hits.length===1) count.set(hits[0].id,(count.get(hits[0].id) ?? 0)+1);
  for (const [index,rule] of plan.rules.entries()) {
    const row = {key:'rule-'+rule.id, title:rule.title, rule};
    const hits = matched[index];
    if (!hits.length) {
      rows.push({...row,status:'issue',detail:input.selected[rule.id] ? '연결 파일이 사라졌습니다.' : '일치하는 파일 없음 · 누락 또는 파일명 확인'});
      continue;
    }
    if (hits.length!==1) {
      rows.push({...row,status:'unknown',detail:'파일 '+hits.length+'개가 일치합니다. 대상 파일을 지정하세요.'});continue;
    }
    const file=hits[0], ext=extension(file.name);
    const problems:string[]=[], pending:string[]=[], checks:string[]=[];
    if (file.pending) pending.push('파일 확인 중');
    if (file.error) pending.push(file.error);
    if (!Number.isSafeInteger(file.size) || file.size<=0) problems.push('빈 파일 또는 크기 오류');
    if (count.get(file.id)! > 1) problems.push('같은 파일을 여러 제출물에 연결함');
    if (files.some(other=>other.id!==file.id && norm(file.name)===norm(other.name))) problems.push('동일한 파일명 중복');
    if (rule.filename.trim() && !sameName(file.name,rule.filename.trim())) problems.push('지정 파일명 불일치');
    if (!formatsOf(rule.formats).includes(ext)) problems.push('허용 형식 '+rule.formats);
    else checks.push(ext.toUpperCase());
    if (ext==='pdf') {
      if (!Number.isSafeInteger(file.pages) || !file.pages || file.pages < 1) {
        if (!file.error && !file.pending) pending.push('PDF 쪽수 미확인');
      } else if (rule.maxPages && file.pages > +rule.maxPages) problems.push(file.pages+'쪽 / '+rule.maxPages+'쪽 제한 · '+(file.pages - +rule.maxPages)+'쪽 초과');
      else checks.push(file.pages+'쪽');
      if (rule.a3Landscape) {
        const bad=file.nonA3Landscape;
        if (!bad || !file.pages) pending.push('용지 미확인');
        else if (bad.length) problems.push('A3 가로 불일치 · '+bad.slice(0,16).join(', ')+'쪽'+(bad.length>16?' 외 '+(bad.length-16)+'쪽':''));
        else checks.push('전 페이지 A3 가로');
      }
    }
    const stem=file.name.replace(/\.[^.]+$/,'');
    if (rule.drawing.trim() && !token(stem,rule.drawing)) problems.push('도면번호 '+rule.drawing+' 미일치');
    if (rule.revision.trim()) {
      if (!token(stem,rule.revision)) problems.push('승인본 '+rule.revision+' 불일치');
      else if (/^r\d+$/i.test(rule.revision.trim()) && stem.split(/[^a-z0-9가-힣]+/i).some(v=>/^r\d+$/i.test(v) && norm(v)!==norm(rule.revision))) pending.push('두 개 이상의 버전 표기');
      else checks.push(rule.revision);
    }
    if (rule.manual.trim() && !input.verified[rule.id]) pending.push('직접 확인 필요');
    rows.push({...row,file,status:problems.length?'issue':pending.length?'unknown':'ok',
      detail:problems.length || pending.length ? [...checks,...problems,...pending].join(' · ') : checks.join(' · ')+' 확인'});
  }
  for (const file of files) if (!count.has(file.id)) rows.push({key:'extra-'+file.id,title:'미연결 파일',file,status:'unknown',detail:file.error || '기준에 연결하거나 점검 대상에서 제외하세요.'});
  if (plan.area) {
    const a=areaValue(input.drawingArea), b=areaValue(input.reportArea);
    const row={key:'area',title:'연면적 대조'};
    if (!a || !b || !input.drawingSource.trim() || !input.reportSource.trim()) rows.push({...row,status:'unknown',detail:'두 문서의 출처와 양수 면적을 입력하세요. 소수점은 네 자리까지 허용합니다.'});
    else rows.push({...row,status:a===b?'ok':'issue',detail:a===b?'입력값 일치 · '+a/10000+'㎡':'도면과 설명서 '+Math.abs(a-b)/10000+'㎡ 차이'});
  }
  return rows;
}
