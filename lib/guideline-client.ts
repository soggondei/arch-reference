import { readGuidelinePdf } from './guideline-pdf';
import { extractGuidelineLocally } from './guideline-local';
import { consolidate, validateFindings } from './guideline';

// Only the text layer is used. Do not render or send pages, even if the PDF is scanned.
export async function analyzeGuide(file: File, signal: AbortSignal, progress: (message: string) => void) {
  const doc = await readGuidelinePdf(file, signal, (n, total) => progress('PDF 읽는 중 · '+n+' / '+total+'쪽'));
  try {
    signal.throwIfAborted();
    const pages = doc.pages.map(({ page, text }) => ({ page, text }));
    const warnings = new Set(doc.warnings);
    const sparse = pages.filter(({ text }) => text.replace(/\s/g, '').length < 30 || /[\uFFFD\uE000-\uF8FF]{2,}/.test(text));
    if (sparse.length) {
      const where = sparse.length === pages.length ? '전체' : sparse.map(p => p.page).join(', ')+'쪽';
      warnings.add(where+'에서 읽을 수 있는 글자가 적습니다. 스캔한 부분은 원문에서 직접 확인하세요.');
    }
    const local = extractGuidelineLocally(pages);
    const result = validateFindings({ items: local.items, warnings: [] }, pages);
    for (const warning of [...local.warnings, ...result.warnings]) warnings.add(warning);
    return { items: consolidate(result.items), warnings: [...warnings], total: pages.length };
  } finally {
    doc.close();
  }
}
