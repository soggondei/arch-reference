import type { PhotoSheet } from './photo-sheet';

export type PhotoImage = { blob: Blob; width: number; height: number };
export type PhotoOutput = { sheet: PhotoSheet; projectTitle: string; images: Map<string, PhotoImage> };

// Canvas rasterization normalizes phone orientation and removes GPS/EXIF from exported copies.
export async function toPhoto(blob: Blob, maxEdge = 1500): Promise<PhotoImage> {
  const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const signature = String.fromCharCode(...header);
  const raster = header[0] === 255 && header[1] === 216 || header[0] === 137 && signature.slice(1, 4) === 'PNG' ||
    signature.startsWith('GIF8') || signature.startsWith('BM') || signature.slice(8, 12) === 'WEBP' ||
    signature.slice(4, 8) === 'ftyp' && /^(avif|avis|heic|heix|mif1|msf1)$/.test(signature.slice(8, 12));
  if (!raster) throw new Error('지원하지 않는 이미지입니다. JPG 또는 PNG 사진을 선택해 주세요.');
  const source = await createImageBitmap(blob).catch(() => {
    throw new Error('브라우저에서 이 사진을 열지 못했습니다. JPG 또는 PNG로 변환해 주세요.');
  });
  try {
    const ratio = Math.min(1, maxEdge / Math.max(source.width, source.height));
    const canvas = document.createElement('canvas');
    const width = canvas.width = Math.max(1, Math.round(source.width * ratio));
    const height = canvas.height = Math.max(1, Math.round(source.height * ratio));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('사진을 처리할 수 없습니다.');
    ctx.fillStyle = 'white'; ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
    const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', .88));
    if (!jpeg) throw new Error('사진 변환에 실패했습니다.');
    return { blob: jpeg, width, height };
  } finally { source.close(); }
}

// This dedicated document contains no workspace navigation, signed links, task data or filenames.
export async function printPhotos({ sheet, projectTitle, images }: PhotoOutput) {
  const frame = document.createElement('iframe');
  frame.title = '현장사진대지 인쇄';
  frame.style.cssText = 'position:fixed;top:0;left:-240mm;width:210mm;height:297mm;border:0';
  document.body.appendChild(frame);
  const urls: string[] = [];
  function close() { frame.remove(); urls.forEach(url => URL.revokeObjectURL(url)); }
  try {
    const page = frame.contentDocument;
    const win = frame.contentWindow;
    if (!page || !win) throw new Error('인쇄 창을 열 수 없습니다.');
    page.documentElement.lang = 'ko'; page.title = sheet.title;
    const style = page.createElement('style');
    style.textContent = [
      '@page {size:A4 portrait; margin:14mm}',
      'body{margin:0;font:10pt/1.45 "Malgun Gothic",sans-serif;color:#152f2d;overflow-wrap:anywhere}',
      'header,section{display:flex;gap:4mm;align-items:baseline;justify-content:space-between}',
      'header{border-bottom:2px solid #21524c;padding-bottom:3mm;margin-bottom:3mm}',
      'h1{font-size:17pt;margin:0 0 1mm}h2{font-size:11pt;margin:0 0 1.8mm}',
      'main+main{break-before:page}article{break-inside:avoid;margin:0 0 6mm;border-bottom:1px solid #b5c6c3;padding:2mm 0 3mm}',
      'figure{margin:0;flex:1;min-width:0}figure div{display:grid;place-items:center;height:65mm;border:1px solid #bccac5;color:#607470}',
      'img{width:100%;height:65mm;object-fit:contain}figcaption{font-size:9pt;text-align:center;margin:1.3mm 0 2mm}',
      'p{margin:.7mm 0;white-space:pre-line}small{white-space:nowrap}strong{color:#19584b}',
    ].join('');
    page.head.appendChild(style);
    function node<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, label = '') {
      const el = page!.createElement(tag); el.textContent = label; parent.appendChild(el); return el;
    }
    const pending: Promise<void>[] = [];
    for (let n = 0; n < sheet.rows.length; n += 2) {
      const main = node(page.body, 'main');
      const header = node(main, 'header');
      const name = node(header, 'div');
      node(name, 'h1', sheet.title); node(name, 'div', projectTitle + (sheet.author ? '  ·  작성 ' + sheet.author : ''));
      node(header, 'small', (n / 2 + 1) + ' / ' + Math.ceil(sheet.rows.length / 2));
      sheet.rows.slice(n, n + 2).forEach((row, i) => {
        const article = node(main, 'article');
        node(article, 'h2', String(n + i + 1).padStart(2, '0') + '　' + row.location + '  ·  ' + row.part);
        const pair = node(article, 'section');
        for (const phase of ['before','after'] as const) {
          const cell = row[phase];
          const figure = node(pair, 'figure');
          const slot = node(figure, 'div');
          if (cell.fileId) {
            const image = images.get(cell.fileId);
            if (!image) throw new Error('출력할 사진이 누락되었습니다.');
            const img = node(slot, 'img');
            const url = URL.createObjectURL(image.blob); urls.push(url);
            img.src = url; pending.push(img.decode());
          } else slot.textContent = '조치 후 사진 미등록';
          node(figure, 'figcaption', (phase === 'before' ? '현황 · 조치 전' : '조치 후') + (cell.date ? '　' + cell.date : ''));
        }
        for (const [label, value] of [['현황',row.description], ['조치',row.action || '미기재']]) {
          const p = node(article, 'p'); node(p, 'strong', label + '　'); p.append(value.trim().replace(/\s+/g,' '));
        }
      });
    }
    await Promise.all(pending);
    await page.fonts.ready;
    win.addEventListener('afterprint', close, { once: true });
    win.focus(); win.print();
    window.setTimeout(close, 180000);
  } catch (e) { close(); throw e; }
}
