import type { SubmissionPlan, SubmissionRule } from './submission-check';

export type PcAnalysis = {
  projectTitle: string;
  basis: string;
  note: string;
  zip: boolean;
  maxMB: number;
  pinName: boolean;
  rules: Array<{
    title: string; formats: string; filename: string; maxPages: string;
    a3Landscape: boolean; source: string; page: number; quote: string; manual: string;
  }>;
};

const compact = (s: string) => s.normalize('NFKC').replace(/\s+/gu, '');
const formatsOf = (s: string) => [...new Set(s.toUpperCase().split(/[,/\s]+/).filter(Boolean).map(f => f.replace(/^\./, '')))];

function invalid(): never {
  // The offending text can be confidential. Never echo it in a public error.
  throw new Error('분석 결과의 제출물과 점검 기준 형식을 확인하세요.');
}

export function isPrivateOrUnsafe(value: string) {
  const normalized = value.normalize('NFKC').replace(/[‐‑‒–—−]/gu, '-');
  const flat = normalized.replace(/\s+/gu, '');
  const words = flat.toLowerCase().replace(/[_-]/g, '');
  const numbers = flat.replace(/[().-]/g, '');
  return /[\p{Cf}\p{Cs}\u007f-\u009f\uFFFD]/u.test(value) ||
    [...value].some(c => c.charCodeAt(0) < 32 && !'\r\n\t'.includes(c)) ||
    // Never store an entrant's PIN, even as a filename. Descriptions of the format are safe.
    /[a-z]{2}[-_]\d{5}(?!\d)|(?:pin(?:번호)?|접수번호|등록번호|참가번호)[:=]?[a-z]{0,2}\d{4,}/i.test(flat) ||
    /(?:^|[^a-z])[a-z]{2}\d{5}(?!\d)/i.test(normalized) ||
    /(?:\+\d{8,15}|0(?:1[016789]|2|[3-6]\d|70|80)\d{7,9}|1[568]\d{6}(?!\d)|\d{6}[1-8]\d{6}|(?:tel|phone|전화(?:번호)?|팩스|연락처)[:=]?\d{7,})/i.test(numbers) ||
    /@|:\/\/|www\.|(?:javascript|data|mailto|file|tel):|%2f|%40|(?:^|[^a-z0-9])(?:[a-z0-9-]+\.)+(?:kr|com|net|org|io|dev|test|app|cloud|info|xyz|co|me|edu|gov|site|us|jp)\b/i.test(flat) ||
    /(?:mcp|apikey|apitoken|apisecret|credential|accesstoken|refreshtoken|authorization|bearer|password|privatekey|secretkey|servicerole|비밀번호|인증키|접근토큰|인증토큰)/i.test(words) ||
    /\bsk-/i.test(normalized) || /(?:(?:^|[^a-z])sk-|gh[pousr]_|github_pat_|xox[a-z]-|eyJ[\w-]+\.|AKIA[A-Z0-9]{12}|(?:secret|token|passcode|passwd|pwd)[:=])/i.test(flat) ||
    /<[/!a-z]|[{}]|\\|\]\(|\$\(|\x60|(?:system|assistant|developer|user):/i.test(flat) ||
    /(?:ignore(?:all)?(?:previous|prior)|systemprompt|(?:이전|앞선|모든)(?:요청|지시|명령|규칙).*무시|(?:도구|명령어?)(?:를|을)?(?:실행|호출)|powershell|cmd\.exe)/i.test(words);
}

function field(value: unknown, max: number, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) invalid();
  if (isPrivateOrUnsafe(value)) throw new Error('공유할 기준에서 등록번호, 연락처, 주소, 인증 정보와 실행 지시를 제외하세요.');
  return value.trim();
}

// Match the actual checker, including case-sensitive fixed filenames and token boundaries.
function ruleKey(rule: SubmissionRule) {
  const token = (s: string) => s.trim().normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
  return JSON.stringify([
    token(rule.title).replace(/\s/g, ''), formatsOf(rule.formats).sort(),
    rule.filename.trim().normalize('NFC'), rule.maxPages.trim(), !!rule.a3Landscape,
    token(rule.drawing), token(rule.revision),
  ]);
}

export function sameRequirements(a: SubmissionPlan, b: SubmissionPlan): boolean {
  if (a.area !== b.area || a.archive?.maxMB !== b.archive?.maxMB || a.archive?.pinName !== b.archive?.pinName ||
      a.rules.length !== b.rules.length) return false;
  const right = b.rules.map(ruleKey).sort();
  return a.rules.map(ruleKey).sort().every((value, i) => value === right[i]);
}

export function pcDraft(
  result: unknown, pages: { page: number; text: string }[], expectedTitle: string, previous: SubmissionPlan,
): SubmissionPlan {
  const input = result as Partial<PcAnalysis> | null;
  if (!expectedTitle.trim() || input?.projectTitle !== expectedTitle) {
    throw new Error('지침서와 선택한 공모의 제목이 일치하지 않습니다.');
  }
  if (!Number.isSafeInteger(previous.version) || previous.version < 0 || typeof previous.area !== 'boolean' ||
      !Array.isArray(input.rules) || !input.rules.length || input.rules.length > 80 ||
      typeof input.zip !== 'boolean' || typeof input.pinName !== 'boolean' || typeof input.maxMB !== 'number' ||
      !Number.isSafeInteger(input.maxMB) || input.maxMB < 0 || input.maxMB > 99999 ||
      (!input.zip && (input.pinName || input.maxMB !== 0))) invalid();
  const evidence = new Map<number, string>();
  for (const p of pages) {
    if (!Number.isSafeInteger(p.page) || p.page < 1 || p.page > 120 || evidence.has(p.page) || typeof p.text !== 'string') invalid();
    evidence.set(p.page, compact(p.text));
  }
  const prior = new Map(previous.rules.map(rule => [ruleKey(rule), rule]));
  const names = new Set<string>(), keys = new Set<string>();
  const rules: SubmissionRule[] = [];
  for (const row of input.rules) {
    if (!row || typeof row !== 'object' || typeof row.a3Landscape !== 'boolean') invalid();
    const quote = typeof row.quote === 'string' ? compact(row.quote) : '';
    if (quote.length < 3 || !evidence.get(row.page)?.includes(quote)) {
      throw new Error('제출물의 근거 문구를 해당 PDF 쪽에서 확인할 수 없습니다.');
    }
    const formats = formatsOf(field(row.formats, 80, true));
    const filename = field(row.filename ?? '', 240);
    const maxPages = field(row.maxPages, 5);
    if (!formats.length || formats.some(f => !/^[A-Z0-9]{1,12}$/.test(f)) ||
        (maxPages && !/^[1-9]\d{0,4}$/.test(maxPages)) ||
        ((maxPages || row.a3Landscape) && (formats.length !== 1 || formats[0] !== 'PDF'))) invalid();
    if (filename) {
      const suffix = /^.+\.([a-z0-9]{1,12})$/i.exec(filename)?.[1].toUpperCase();
      const key = filename.normalize('NFC').toLowerCase();
      if (/[\\/:*?"<>|\r\n\t]/.test(filename) || !suffix || !formats.includes(suffix) || names.has(key)) invalid();
      names.add(key);
    }
    const source = field(row.source, 240, true);
    const citation = 'PDF '+row.page+'쪽';
    const rule: SubmissionRule = {
      id: crypto.randomUUID(), title: field(row.title, 160, true), formats: field(formats.join(', '), 80, true),
      filename, maxPages, drawing: '', revision: '',
      source: source.includes(citation) ? source : field(source+' · '+citation, 240),
      manual: field(row.manual, 500), ...(row.a3Landscape ? { a3Landscape: true } : {}),
    };
    const key = ruleKey(rule);
    if (keys.has(key)) throw new Error('중복된 제출물 기준이 있습니다. 제출 파일별로 구분하세요.');
    keys.add(key);
    const old = prior.get(key);
    if (old) {
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(old.id) || old.id in Object.prototype) invalid();
      // Numeric chunks inside existing generated UUIDs are not contact details.
      rule.id = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(old.id) ? old.id : field(old.id, 80, true);
      if (old.manual.trim()) rule.manual = field(old.manual, 500);
    }
    rules.push(rule);
  }
  const draft: SubmissionPlan = {
    version: previous.version, area: previous.area, confirmed: false,
    basis: field(input.basis, 300, true), rules,
    codex: { note: field(input.note, 1200, true), syncedAt: new Date().toISOString() },
    ...(input.zip ? { archive: { maxMB: input.maxMB, pinName: input.pinName } } : {}),
  };
  if (new TextEncoder().encode(JSON.stringify(draft)).length > 180_000) invalid();
  return draft;
}
