import type { SiteFinding } from './photo-sheet';

export const suggestionLabels = {
  location: '위치 · 층', part: '부위 · 공종', description: '현황 · 지적사항', action: '조치 내용',
};
export type SuggestedField = keyof typeof suggestionLabels;
export const suggestionFields = Object.keys(suggestionLabels) as SuggestedField[];
const limits: Record<SuggestedField, number> = { location: 50, part: 40, description: 160, action: 160 };
type Fields = Pick<SiteFinding, SuggestedField>;
export type PhotoDraft = { fileId:string; values: Fields; trade:string; uncertain:string };

function plain(value: unknown) {
  if (typeof value !== 'string' || value.length > 2000 || /[\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(value) ||
    /\p{Cc}/u.test(value.replace(/[\n\t\r]/g, ''))) throw new Error('사진 분석 결과를 읽지 못했습니다. 다시 시도해 주세요.');
  return value.replace(/\s+/g,' ').trim();
}

// Keep the original observations visible even when too long to fit a sheet.
// Never silently truncate a finding or turn a suggested action into a completed one.
export function photoDraft(fileId: string, value: unknown): PhotoDraft {
  if (!fileId || !value || typeof value !== 'object') throw new Error('분석할 사진과 결과를 확인해 주세요.');
  const fields = value as Record<string, unknown>;
  const trade = plain(fields.trade), part = plain(fields.part), action = plain(fields.action);
  const both = [trade,part].filter(Boolean).join(' · ');
  const label = part.includes(trade) || (part && both.length > limits.part) ? part : both;
  const values = {
    location: plain(fields.location), part: label, description: plain(fields.description),
    action: action ? '보완 제안 · ' + action : '',
  };
  return { fileId, values, trade, uncertain: plain(fields.uncertain) };
}

export function blockedField(row: SiteFinding, draft: PhotoDraft, key: SuggestedField) {
  if (row.before.fileId !== draft.fileId) return '사진 변경';
  if (row[key]) return '기존 입력 유지';
  if (!draft.values[key]) return '직접 확인';
  if (draft.values[key].length > limits[key]) return limits[key] + '자 초과 · 직접 요약';
  return '';
}

// Re-evaluate the current row at click time, including edits made while Codex was running.
export function selectedSuggestions(row: SiteFinding, draft: PhotoDraft, checked: SuggestedField[]) {
  const patch: Partial<Fields> = {};
  for (const key of suggestionFields) {
    if (checked.includes(key) && !blockedField(row, draft, key)) patch[key] = draft.values[key];
  }
  return patch;
}

export function sortFindings(rows: SiteFinding[]) {
  const collator = new Intl.Collator('ko-KR', { numeric: true });
  const compare = (a: string,b: string) => Number(!a.trim()) - Number(!b.trim()) || collator.compare(a.trim(),b.trim());
  return rows.slice().sort((a,b) => compare(a.location,b.location) || compare(a.part,b.part));
}
