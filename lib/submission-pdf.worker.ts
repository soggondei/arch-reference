const invalid = 'PDF 구조가 손상되었거나 쪽수를 확인할 수 없습니다. 원본 파일을 확인해 주세요.';
const encrypted = '암호화된 PDF는 점검할 수 없습니다. 암호가 없는 제출본을 선택해 주세요.';

export type SubmissionInspection = { pages: number; nonA3Landscape: number[] };

type Box = { x: number; y: number; width: number; height: number };
function bounds({ x, y, width, height }: Box) {
  return {
    left: Math.min(x, x + width), right: Math.max(x, x + width),
    bottom: Math.min(y, y + height), top: Math.max(y, y + height),
  };
}

// Measure the displayed sheet, accounting for inherited page boxes and page rotation.
function isA3Landscape(page: import('pdf-lib').PDFPageLeaf, unit: number) {
  const media = bounds(page.MediaBox().asRectangle());
  const cropBox = page.CropBox();
  const crop = cropBox ? bounds(cropBox.asRectangle()) : media;
  const angle = page.Rotate()?.asNumber() ?? 0;
  if (!Number.isSafeInteger(angle) || angle % 90 || !Number.isFinite(unit) || unit <= 0) throw new Error(invalid);
  const mm = unit * 25.4 / 72;
  const w = (Math.min(media.right, crop.right) - Math.max(media.left, crop.left)) * mm;
  const h = (Math.min(media.top, crop.top) - Math.max(media.bottom, crop.bottom)) * mm;
  if (!Number.isFinite(w + h) || w <= 0 || h <= 0) throw new Error(invalid);
  const [width, height] = angle % 180 ? [h, w] : [w, h];
  // ±1 mm allows for exporters that round PDF points to whole numbers.
  return Math.abs(width - 420) <= 1.000001 && Math.abs(height - 297) <= 1.000001;
}

export async function inspectPages(file: Blob): Promise<SubmissionInspection> {
  try {
    const { PDFParser, PDFCatalog, PDFPageTree, PDFPageLeaf, PDFName, PDFNumber } = await import('pdf-lib');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const decoder = new TextDecoder('latin1');
    // pdf-lib tolerates partial files. Require the signature and a final cross-reference pointer.
    const trailer = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(decoder.decode(bytes.subarray(-2048)));
    const start = Number(trailer?.[1]);
    if (!/^%PDF-\d\.\d/.test(decoder.decode(bytes.subarray(0, 8))) ||
        !Number.isSafeInteger(start) || start <= 0 || start >= bytes.length ||
        !/^(xref\b|\d+\s+\d+\s+obj\b)/.test(decoder.decode(bytes.subarray(start, start + 64)))) {
      throw new Error(invalid);
    }

    const ctx = await PDFParser.forBytesWithOptions(bytes, 500, true).parseDocument();
    if (ctx.trailerInfo.Encrypt) throw new Error(encrypted);
    const catalog = ctx.lookup(ctx.trailerInfo.Root);
    if (!(catalog instanceof PDFCatalog)) throw new Error(invalid);

    // Count reachable leaves, checking every declared count and rejecting cycles/duplicates.
    const seen = new Set();
    const nonA3Landscape: number[] = [];
    let pageNumber = 0;
    function visit(node: unknown, depth: number): number {
      if (depth > 64 || seen.size >= 20_000 || seen.has(node)) throw new Error(invalid);
      seen.add(node);
      if (node instanceof PDFPageLeaf) {
        pageNumber++;
        const unit = node.lookupMaybe(PDFName.of('UserUnit'), PDFNumber)?.asNumber() ?? 1;
        if (!isA3Landscape(node, unit)) nonA3Landscape.push(pageNumber);
        return 1;
      }
      if (!(node instanceof PDFPageTree)) throw new Error(invalid);
      const children = node.Kids();
      let pages = 0;
      for (let i = 0; i < children.size(); i++) {
        const child = children.lookup(i);
        if (!(child instanceof PDFPageTree || child instanceof PDFPageLeaf) || child.Parent() !== node) {
          throw new Error(invalid);
        }
        pages += visit(child, depth + 1);
      }
      if (!pages || node.Count().asNumber() !== pages) throw new Error(invalid);
      return pages;
    }
    const root = catalog.Pages();
    if (!(root instanceof PDFPageTree) || root.Parent()) throw new Error(invalid);
    return { pages: visit(root, 0), nonA3Landscape };
  } catch (error) {
    if (error instanceof Error && error.message === encrypted) throw error;
    throw new Error(invalid);
  }
}

if (typeof self !== 'undefined' && 'importScripts' in self) {
  self.onmessage = async ({ data }: MessageEvent<Blob>) => {
    try { self.postMessage(await inspectPages(data)); }
    catch (error) { self.postMessage({ error: error instanceof Error ? error.message : invalid }); }
  };
}
