const invalid = 'PDF 구조가 손상되었거나 쪽수를 확인할 수 없습니다. 원본 파일을 확인해 주세요.';
const encrypted = '암호화된 PDF는 점검할 수 없습니다. 암호가 없는 제출본을 선택해 주세요.';

export async function countPages(file: Blob): Promise<number> {
  try {
    const { PDFParser, PDFCatalog, PDFPageTree, PDFPageLeaf } = await import('pdf-lib');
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
    function visit(node: unknown, depth: number): number {
      if (depth > 64 || seen.size >= 20_000 || seen.has(node)) throw new Error(invalid);
      seen.add(node);
      if (node instanceof PDFPageLeaf) return 1;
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
    return visit(root, 0);
  } catch (error) {
    if (error instanceof Error && error.message === encrypted) throw error;
    throw new Error(invalid);
  }
}

if (typeof self !== 'undefined' && 'importScripts' in self) {
  self.onmessage = async ({ data }: MessageEvent<Blob>) => {
    try { self.postMessage({ pages: await countPages(data) }); }
    catch (error) { self.postMessage({ error: error instanceof Error ? error.message : invalid }); }
  };
}
