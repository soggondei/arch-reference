import type { PDFPageProxy } from 'pdfjs-dist';

const maxBytes = 40 * 1024 * 1024;
const maxPages = 120;
const maxChars = 40_000;
type Piece = { x: number; y: number; height: number; width: number; text: string };

// A table's cells may be emitted in column order. Group by visual baseline before
// sorting along each row so a page limit stays next to its submission name.
export function guidelineText(pieces: Piece[]) {
  const lines: string[] = [];
  const row: Piece[] = [];
  function flush() {
    let line = '';
    let prev: Piece | undefined;
    for (const p of row.sort((a, b) => a.x - b.x)) {
      if (prev) {
        const gap = p.x - prev.x - prev.width;
        const size = Math.min(p.height, prev.height);
        if (gap > size * 1.4) line += '\t';
        else if (gap > size * 0.17 && !/\s$/.test(line) && !/^\s/.test(p.text)) line += ' ';
      }
      line += p.text;
      prev = p;
    }
    if (line.trim()) lines.push(line.trim());
    row.length = 0;
  }
  for (const part of pieces.sort((a, b) => a.y - b.y)) {
    if (row.length && part.y - row[0].y > Math.max(1, Math.min(part.height, row[0].height) * 0.45)) flush();
    row.push(part);
  }
  flush();
  return lines.join('\n').normalize('NFC');
}

async function extract(page: PDFPageProxy) {
  const viewport = page.getViewport({ scale: 1 });
  const { items } = await page.getTextContent();
  const pieces: Piece[] = [];
  for (const item of items) {
    if (!('str' in item) || !item.str) continue;
    const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
    pieces.push({ x, y, width: item.width, height: item.height || 10, text: item.str });
  }
  return guidelineText(pieces);
}

async function jpeg(page: PDFPageProxy, signal: AbortSignal) {
  const viewport = page.getViewport({ scale: 1 });
  const scale = 1560 / Math.max(viewport.width, viewport.height);
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('페이지 크기를 확인할 수 없습니다.');
  const view = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(view.width);
  canvas.height = Math.ceil(view.height);
  const task = page.render({ canvas, viewport: view, background: 'white' });
  const cancel = () => task.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await task.promise;
    for (const quality of [0.84, 0.7, 0.53, 0.35]) {
      const image = canvas.toDataURL('image/jpeg', quality).split(',')[1];
      if (image && image.length <= 390_000) return image;
    }
    throw new Error('페이지 이미지가 너무 큽니다.');
  } finally {
    signal.removeEventListener('abort', cancel);
    canvas.width = canvas.height = 0;
    page.cleanup();
  }
}

async function bounded<T>(promise: Promise<T>, signal: AbortSignal, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  try {
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('PDF를 읽는 시간이 초과되었습니다. 파일을 나눠 다시 시도하세요.')), ms);
      cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
    });
    return await Promise.race([promise, limit]);
  } finally {
    clearTimeout(timer);
    if (cancel) signal.removeEventListener('abort', cancel);
  }
}

export async function readGuidelinePdf(file: File, signal: AbortSignal, progress: (current: number, total: number) => void) {
  signal.throwIfAborted();
  if (!file.size) throw new Error('빈 파일입니다. 지침서 원본을 확인하세요.');
  if (file.size > maxBytes) throw new Error('지침서 PDF는 40MB까지 분석할 수 있습니다. 파일을 나눠 주세요.');
  if (!(await file.slice(0, 1024).text()).includes('%PDF-')) throw new Error('PDF 형식의 공모 지침서를 선택하세요.');

  // Build-time copies keep the parser, worker and Korean CMaps on this origin.
  const base = window.location.origin + '/pdfjs/';
  const url = base + 'pdf.min.mjs';
  const lib: typeof import('pdfjs-dist') = await bounded(
    import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url).catch(() => {
      throw new Error('PDF 읽기 도구를 불러오지 못했습니다. 새로고침 후 다시 시도하세요.');
    }), signal, 20_000);
  const bytes = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  lib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
  const loading = lib.getDocument({
    data: bytes, cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/', iccUrl: base + 'iccs/', isEvalSupported: false, stopAtErrors: true,
    maxImageSize: 32_000_000, canvasMaxAreaInBytes: 32 * 1024 * 1024, verbosity: 0,
  });
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', close);
    void loading.destroy().catch(() => {});
  }
  signal.addEventListener('abort', close, { once: true });
  try {
    const doc = await bounded(loading.promise.catch(error => {
      if (error?.name === 'PasswordException') throw new Error('암호가 걸린 지침서입니다. 암호를 해제한 PDF를 선택하세요.');
      throw new Error('지침서를 열 수 없습니다. 손상 여부를 확인하거나 PDF로 다시 저장하세요.');
    }), signal, 30_000);
    if (doc.numPages < 1 || doc.numPages > maxPages) throw new Error('한 번에 1~120쪽의 PDF를 분석할 수 있습니다. 지침서를 나눠 주세요.');
    const pages: { page: number; text: string }[] = [];
    const warnings: string[] = [];
    const failed: number[] = [], trimmed: number[] = [];
    progress(0, doc.numPages);
    for (let n = 1; n <= doc.numPages; n++) {
      signal.throwIfAborted();
      const text = await bounded(doc.getPage(n).then(async page => {
        try { return await extract(page); } finally { page.cleanup(); }
      }).catch(() => { failed.push(n); return ''; }), signal, 15_000);
      if (text.length > maxChars) trimmed.push(n);
      pages.push({ page: n, text: text.slice(0, maxChars) });
      progress(n, doc.numPages);
    }
    if (failed.length) warnings.push(failed.join(', ') + '쪽의 글자를 읽지 못했습니다. 원문을 대조해 주세요.');
    if (trimmed.length) warnings.push(trimmed.join(', ') + '쪽은 앞 4만 자만 읽었습니다. 뒷부분을 직접 확인하세요.');
    async function render(page: number) {
      signal.throwIfAborted();
      if (closed || !Number.isInteger(page) || page < 1 || page > doc.numPages) throw new Error('해당 PDF 페이지를 열 수 없습니다.');
      return bounded(doc.getPage(page).then(p => jpeg(p, signal)), signal, 20_000).catch(() => {
        signal.throwIfAborted();
        throw new Error(page + '쪽을 이미지로 읽지 못했습니다. 원문을 직접 확인하세요.');
      });
    }
    signal.throwIfAborted();
    return { pages, warnings, render, close };
  } catch (error) {
    close();
    signal.throwIfAborted();
    throw error;
  }
}
