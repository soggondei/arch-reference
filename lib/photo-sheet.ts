import type { ProjectFile } from './project-files';

export type PhotoSlot = 'before' | 'after';
export type PhotoCell = { fileId: string; date: string };
export type SiteFinding = {
  id: string; location: string; part: string; description: string; action: string;
  taskId: string; before: PhotoCell; after: PhotoCell;
};
export type PhotoSheet = {
  format: 'lv-photo-1'; projectId: string; title: string; author: string; rows: SiteFinding[];
};

export const sheetExtension = '.lvphoto.json';
export const MAX_SHEET_BYTES = 1024 * 1024;
export const photoSlots: PhotoSlot[] = ['before', 'after'];

export function newFinding(): SiteFinding {
  return { id: crypto.randomUUID(), location: '', part: '', description: '', action: '', taskId: '',
    before: { fileId: '', date: '' }, after: { fileId: '', date: '' } };
}

export function newSheet(projectId: string): PhotoSheet {
  return { format: 'lv-photo-1', projectId, title: '현장사진대지', author: '', rows: [newFinding()] };
}

export function isSitePhoto(file: ProjectFile, projectId: string) {
  return file.projectId === projectId && file.archived === false && file.kind === 'image' &&
    /\.(jpe?g|png|webp|avif|heic|heif|gif|bmp)$/i.test(file.name);
}

export function isSheet(file: ProjectFile, projectId: string) {
  return file.projectId === projectId && file.archived === false && file.kind === 'document' &&
    file.name.endsWith(sheetExtension) && file.size <= MAX_SHEET_BYTES;
}

export function fileBase(title: string) {
  return title.replace(/[\\/:*?"<>|]/g, '-').replace(/[. ]+$/g, '').trim() || '현장사진대지';
}

export function localDay(timestamp: number) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(timestamp);
}

function validDate(v: string) {
  const date = new Date(v + 'T00:00:00Z');
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === v;
}

function invalid(): never { throw new Error('LV LAB 사진대지 파일 형식과 내용을 확인해 주세요.'); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}
function field(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.length > max || /[\p{Cc}\p{Cs}]/u.test(value.replace(/[\t\n\r]/g, ''))) return invalid();
  return value;
}
function cell(value: unknown): PhotoCell {
  const c = record(value);
  const date = field(c.date, 10);
  if (date && !validDate(date)) return invalid();
  return { fileId: field(c.fileId, 64), date };
}

// A user may upload a hand-written JSON file. Never restore arbitrary fields, URLs or image data.
export function readSheet(value: unknown, projectId: string): PhotoSheet {
  const raw = record(value);
  if (raw.format !== 'lv-photo-1' || !Array.isArray(raw.rows) || !raw.rows.length) return invalid();
  if (!projectId || raw.projectId !== projectId) throw new Error('현재 프로젝트의 사진대지만 열 수 있습니다.');
  const ids = new Set<string>();
  const rows = raw.rows.map((item: unknown) => {
    const row = record(item);
    const id = field(row.id, 64);
    if (!id || ids.has(id)) return invalid();
    ids.add(id);
    return {
      id, location: field(row.location, 50), part: field(row.part, 40),
      description: field(row.description, 160), action: field(row.action, 160),
      taskId: field(row.taskId, 300), before: cell(row.before), after: cell(row.after),
    };
  });
  return { format: 'lv-photo-1', projectId, title: field(raw.title, 60), author: field(raw.author, 30), rows };
}

// Check against the freshly loaded, private owner listing, not only cached preview data.
// Pending actions may have only the first photo. Never label a missing photo as completed.
export function checkSheet(sheet: PhotoSheet, projectId: string, files: readonly ProjectFile[],
    tasks: readonly { id: string }[], forPrint: boolean) {
  const clean = readSheet(sheet, projectId);
  const photos = new Set(files.filter(f => isSitePhoto(f, projectId)).map(f => f.id));
  const used = new Set<string>();
  if (!clean.title.trim()) throw new Error('사진대지 제목을 입력해 주세요.');
  clean.rows.forEach((row, index) => {
    const label = (index + 1) + '번 항목 · ';
    if (row.taskId && !tasks.some(t => t.id === row.taskId)) throw new Error(label + '연결 업무를 다시 선택해 주세요.');
    if (forPrint && (!row.location.trim() || !row.part.trim() || !row.description.trim() || !row.before.fileId)) {
      throw new Error(label + '위치, 부위, 현황 설명과 첫 사진이 필요합니다.');
    }
    for (const slot of photoSlots) {
      const { fileId, date } = row[slot];
      if (!fileId) continue;
      if (!photos.has(fileId)) throw new Error(label + '보관되었거나 사용할 수 없는 사진입니다. 사진을 다시 선택해 주세요.');
      if (used.has(fileId)) throw new Error(label + '같은 사진이 중복되었습니다. 다른 사진을 선택해 주세요.');
      if (forPrint && !date) throw new Error(label + '사진 촬영일을 확인해 주세요.');
      used.add(fileId);
    }
    if (row.after.fileId && row.before.fileId && row.before.date && row.after.date && row.after.date < row.before.date) {
      throw new Error(label + '조치 후 사진은 첫 사진보다 이른 날짜일 수 없습니다.');
    }
  });
  return clean;
}
