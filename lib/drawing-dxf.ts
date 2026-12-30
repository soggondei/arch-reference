import { extractDrawingLabels, type DrawingReadout } from './drawing-labels';
import { MAX_PROJECT_FILE_BYTES } from './project-files';

export type { DrawingReadout } from './drawing-labels';

const badFormat = 'DXF 구조가 손상되었거나 지원하지 않는 형식입니다. CAD에서 문자 형식(ASCII) DXF로 다시 저장하세요.';
const limitNote = '문자 수가 많거나 긴 표기가 있어 일부를 제외했습니다. 도면을 나누어 확인하세요.';
const chunkBytes = 256 * 1024;
class EncodingError extends Error {}

// Walk alternating group codes and values in small chunks, keeping blank values in place.
async function* batches(file: File, encoding: string) {
  const decoder = new TextDecoder(encoding, { fatal: true });
  let rest = '', line = 0, code: number | undefined;
  for (let offset = 0; offset < file.size; offset += chunkBytes) {
    const more = offset + chunkBytes < file.size;
    const bytes = new Uint8Array(await file.slice(offset, offset + chunkBytes).arrayBuffer());
    if (bytes.includes(0)) throw new Error(badFormat);
    let chunk: string;
    try { chunk = rest + decoder.decode(bytes, { stream: more }); }
    catch { throw new EncodingError(); }
    // The CR and LF of a single terminator may land in different chunks.
    const tail = more && chunk.endsWith('\r') ? '\r' : '';
    const lines = (tail ? chunk.slice(0, -1) : chunk).split(/\r\n?|\n/);
    rest = more ? lines.pop()! + tail : '';
    if (rest.length > 16384) throw new Error(badFormat);
    const pairs: { code: number; raw: string; line: number }[] = [];
    for (const raw of lines) {
      line++;
      if (raw.length > 16384) throw new Error(badFormat);
      if (code === undefined) {
        const field = raw.trim();
        if (!field) continue;
        if (!/^\d{1,4}$/.test(field)) throw new Error(badFormat);
        code = Number(field);
      } else {
        pairs.push({ code, raw, line });
        code = undefined;
      }
    }
    yield pairs;
  }
  if (code !== undefined) throw new Error(badFormat);
}

function unescapeCad(s: string) {
  return s.replace(/\\U\+([\da-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function plainText(s: string) {
  // Do not interpret dynamic fields, stacked fractions, or unknown formatting as measurements.
  const text = unescapeCad(s)
    .replace(/\\S2\^\s*;/g, '²')
    .replace(/\\[AaCcFfHhQqTtWwp][^;\\]{0,255};/g, '')
    .replace(/\\[LlOoKk]|%%[uUoO]|[{}]/g, '')
    .replace(/\\[PX~]/g, ' ')
    .trim();
  return text.includes('%<') || text.includes('\\') || text.includes('%%') ? '' : text;
}

type Entity = {
  kind: string; layer: string; handle: string; line: number; tag: string;
  text: string; hidden: boolean; tooLong: boolean;
};

async function readEntities(file: File, encoding: string) {
  const rows: { text: string; source: string }[] = [];
  const notes = new Set<string>();
  let chars = 0, section = '', found = false, eof = false;
  let entity: Entity | undefined;

  function collect(e: Entity) {
    if (e.hidden || (!e.tooLong && !e.text.trim())) return;
    if (e.tooLong || rows.length >= 30_000 || chars >= 2_000_000) {
      notes.add(limitNote);
      return;
    }
    const value = plainText(e.text);
    if (!value) {
      notes.add('필드 또는 특수 서식이 있는 일부 문자는 원본에서 확인하세요.');
      return;
    }
    const text = e.tag ? unescapeCad(e.tag) + ': ' + value : value;
    if (text.length > 4096 || chars + text.length > 2_000_000) {
      notes.add(limitNote);
      return;
    }
    chars += text.length;
    const layer = unescapeCad(e.layer).slice(0, 64) || '0';
    const location = e.handle ? '#' + e.handle : e.line + '행';
    rows.push({ text, source: '레이어 ' + layer + ' · ' + e.kind + ' ' + location });
  }

  for await (const batch of batches(file, encoding)) for (const { code, raw, line } of batch) {
    if (code === 999) continue;
    if (eof) throw new Error(badFormat);
    if (section === '?') {
      if (code !== 2 || !raw.trim()) throw new Error(badFormat);
      section = raw.trim().toUpperCase();
      if (section === 'ENTITIES') {
        if (found) throw new Error(badFormat);
        found = true;
      }
      continue;
    }
    if (code === 0) {
      if (entity) collect(entity);
      entity = undefined;
      const kind = raw.trim().toUpperCase();
      if (kind === 'SECTION' && !section) section = '?';
      else if (kind === 'ENDSEC' && section) section = '';
      else if (kind === 'EOF' && !section) eof = true;
      else if (!section || !kind || ['SECTION', 'EOF'].includes(kind)) throw new Error(badFormat);
      // ATTDEF and BLOCKS describe template defaults, not the inserted drawing's actual values.
      else if (section === 'ENTITIES' && ['TEXT', 'MTEXT', 'ATTRIB'].includes(kind)) {
        entity = { kind, layer: '', handle: '', line, tag: '', text: '', hidden: false, tooLong: false };
      }
      continue;
    }
    if (!section) throw new Error(badFormat);
    if (!entity) continue;
    if (code === 5 && /^[\da-f]{1,16}$/i.test(raw.trim())) entity.handle = raw.trim();
    if (code === 8) entity.layer = raw.trim();
    if (code === 60 && Number(raw) === 1) entity.hidden = true;
    if (entity.kind === 'ATTRIB') {
      if (code === 2) entity.tag = raw.trim().slice(0, 128);
      if (code === 70 && (Number(raw) & 1)) entity.hidden = true;
      if (code === 101) { collect(entity); entity = undefined; continue; } // Embedded MTEXT duplicate.
    }
    if (code === 1 || (code === 3 && entity.kind === 'MTEXT')) {
      if (entity.text.length + raw.length > 4096) entity.tooLong = true;
      else entity.text += raw;
    }
  }
  if (!eof || !found) throw new Error(badFormat);
  const result = extractDrawingLabels(rows);
  result.notes.push(...notes, 'DXF의 문자와 속성 표기만 읽었습니다. 블록 내부 문자와 외부 참조는 제외하며, 레이어 표시 여부는 원본에서 확인하세요.');
  return result;
}

/** Read only the selected file. Never evaluate CAD fields, load external references or derive geometry. */
export async function readDrawingDxf(file: File): Promise<DrawingReadout> {
  if (!file.size) throw new Error('빈 DXF 파일입니다.');
  if (file.size > MAX_PROJECT_FILE_BYTES) throw new Error('DXF 한 개당 50MB까지 읽을 수 있습니다.');
  for (const encoding of ['utf-8', 'euc-kr']) {
    try { return await readEntities(file, encoding); }
    catch (error) { if (!(error instanceof EncodingError)) throw error; }
  }
  throw new Error('DXF 문자를 읽지 못했습니다. UTF-8 또는 한글(CP949) DXF로 다시 저장하세요.');
}
