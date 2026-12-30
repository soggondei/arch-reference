type Label<T> = { value: T; source: string; text: string };
export type DrawingReadout = {
  areas: Label<number>[];
  numbers: Label<string>[];
  revisions: Label<string>[];
  notes: string[];
};

const maxCandidates = 150;
// Match an explicit metric unit. Never infer units from a table heading or
// promote the trailing digits of an invalid comma group to a separate value.
const area = /(?:^|[^\d.,+\-−±])((?:\d{1,3}(?:,\d{3}){1,3}|\d{1,12})(?:\.\d{1,6})?)\s*(?:m\s*\^?\s*2(?![a-z\d])|제곱미터)/gi;
const taggedNumber = /(?:도\s*면\s*(?:번\s*호|no)|\b(?:dwg|drawing|sheet)[\s_.-]*(?:no|number|#))[\s.:=#-]*([a-z0-9][a-z0-9._/-]{0,31})(?![a-z0-9._/-])/gi;
const sheetCode = /(?:^|[^a-z0-9])([a-z]{1,3}(?:\s*[-_.]\s*\d{2,5}|\d{3,5})(?:[-_.]\d{1,4})?[a-z]?)(?![a-z0-9])/gi;
const taggedRevision = /(?:개\s*정|수\s*정|버\s*전|\b(?:rev(?:ision)?|version|ver))(?:[\s_.-]*(?:번\s*호|no|number))?[\s.:=#-]*([a-z]|[a-z]{0,2}\d{1,5}(?:\.\d{1,4})?[a-z]?)(?![a-z0-9.]|-\d)/gi;
const version = /\b(v\d{1,4}(?:\.\d{1,4})?)\b/gi;

function excerpt(line: string, offset: number, length: number) {
  const start = Math.max(0, offset - 42);
  const end = offset + Math.min(length, 50) + 32;
  return (start ? '…' : '') + line.slice(start, end) + (end < line.length ? '…' : '');
}

/** Return evidence for the reviewer to select, never a verified sheet or quantity. */
export function extractDrawingLabels(lines: { text: string; source: string }[]): DrawingReadout {
  const result: DrawingReadout = { areas: [], numbers: [], revisions: [], notes: [] };
  const seen = new Set<string>();
  let chars = 0, limited = lines.length > 30_000, overflow = false;
  for (const { text, source } of lines.slice(0, 30_000)) {
    if (text.length > 4096) { limited = true; continue; }
    const line = text.normalize('NFKC').replace(/[‐‑–]/g, '-').replace(/\s+/g, ' ').trim();
    chars += line.length;
    if (chars > 2_000_000) { limited = true; break; }
    if (!line) continue;

    function add<T extends string | number>(list: Label<T>[], value: T, match: RegExpExecArray) {
      if (list.length >= maxCandidates) { overflow = true; return; }
      const sample = excerpt(line, match.index + match[0].indexOf(match[1]), match[1].length);
      const key = [list === result.areas ? 'area' : list === result.numbers ? 'drawing' : 'rev', source, value, sample].join('\n');
      if (seen.has(key)) return;
      seen.add(key);
      list.push({ value, source, text: sample });
    }

    for (const match of line.matchAll(area)) {
      const raw = match[1].replaceAll(',', '');
      if (raw.replace('.', '').length > 15) { limited = true; continue; }
      const value = Number(raw);
      if (value > 0 && !/[.,+\-−±]\s$/.test(line.slice(Math.max(0, match.index - 1), match.index + 1))) {
        add(result.areas, value, match);
      }
    }
    for (const match of line.matchAll(taggedNumber)) {
      if (/\d/.test(match[1])) add(result.numbers, match[1], match);
    }
    for (const match of line.matchAll(sheetCode)) {
      const code = match[1].replaceAll(' ', '');
      if (!/^(?:REV|VER|V)(?=[\d._-])/i.test(code)) add(result.numbers, code, match);
    }
    for (const match of line.matchAll(taggedRevision)) add(result.revisions, match[1], match);
    for (const match of line.matchAll(version)) add(result.revisions, match[1], match);
  }
  if (limited) result.notes.push('분량이 많거나 숫자·문장이 너무 긴 부분은 제외했습니다. 원문도 확인하세요.');
  if (overflow) result.notes.push('면적·도면번호·개정번호 후보는 종류별로 앞 150개까지만 표시합니다.');
  return result;
}
