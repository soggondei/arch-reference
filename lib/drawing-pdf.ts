import { extractDrawingLabels, type DrawingReadout } from './drawing-labels';
import { readGuidelinePdf } from './guideline-pdf';

/** Reuse the same-origin PDF.js worker, Korean fonts and visual row grouping.
 * Only read the text layer. No page images, model calls or document uploads. */
export async function readDrawingPdf(file: File): Promise<DrawingReadout> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(
    new Error('PDF를 읽는 시간이 초과되었습니다. 검토할 쪽만 나눠 저장해 주세요.'),
  ), 60_000);
  try {
    const pdf = await readGuidelinePdf(file, controller.signal, () => {});
    try {
      const lines: { text: string; source: string }[] = [];
      const empty: number[] = [];
      for (const { page, text } of pdf.pages) {
        if (!text.trim()) { empty.push(page); continue; }
        if (lines.length > 30_000) continue;
        for (const row of text.split('\n')) {
          lines.push({ text: row, source: page + '쪽' });
          // One extra line lets the shared extractor flag an incomplete read.
          if (lines.length > 30_000) break;
        }
      }
      const result = extractDrawingLabels(lines);
      result.notes.push(...pdf.warnings);
      if (empty.length) {
        result.notes.push((empty.length === pdf.pages.length ? '전체' : empty.join(', ') + '쪽') +
          '에서 문자를 찾지 못했습니다. 스캔 이미지와 선으로 그린 표기는 직접 확인하세요.');
      }
      return result;
    } finally {
      pdf.close();
    }
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason;
    if (error instanceof Error) throw new Error(error.message.replaceAll('공모 지침서', '도면 또는 설명서').replaceAll('지침서', '문서'));
    throw new Error('PDF를 읽지 못했습니다. 원본을 다시 확인해 주세요.');
  } finally {
    window.clearTimeout(timeout);
  }
}
