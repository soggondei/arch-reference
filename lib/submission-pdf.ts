import { MAX_PROJECT_FILE_BYTES } from './project-files';
import type { SubmissionInspection } from './submission-pdf.worker';

const unavailable = 'PDF 점검을 시작하지 못했습니다. 새로고침한 뒤 다시 시도해 주세요.';

export async function readSubmissionPdf(file: Blob): Promise<number> {
  return (await inspectSubmissionPdf(file)).pages;
}

/** The document stays in the browser. Never render, upload or send its contents to a model. */
export async function inspectSubmissionPdf(file: Blob): Promise<SubmissionInspection> {
  if (!file.size) throw new Error('빈 파일입니다. PDF 원본을 확인해 주세요.');
  if (file.size > MAX_PROJECT_FILE_BYTES) throw new Error('PDF 한 개당 50MB까지 점검할 수 있습니다.');

  // The test runner has no browser worker. Keep the same parser for both environments.
  if (typeof window === 'undefined') {
    const { inspectPages } = await import('./submission-pdf.worker');
    return inspectPages(file);
  }

  let worker: Worker;
  try {
    worker = new Worker(new URL('./submission-pdf.worker.ts', import.meta.url));
  } catch { throw new Error(unavailable); }

  // A stalled or malformed PDF must not freeze the application or count as a pass.
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<SubmissionInspection>((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('PDF 분석 시간이 초과되었습니다. 원본을 다시 확인해 주세요.')), 20_000);
      worker.onmessage = ({ data }) => {
        if (Number.isSafeInteger(data?.pages) && data.pages > 0 && Array.isArray(data.nonA3Landscape) &&
            data.nonA3Landscape.every((n:number) => Number.isSafeInteger(n) && n > 0 && n <= data.pages)) resolve(data);
        else reject(new Error(data?.error || unavailable));
      };
      worker.onerror = worker.onmessageerror = () => reject(new Error(unavailable));
      try { worker.postMessage(file); }
      catch { reject(new Error('PDF 데이터를 열 수 없습니다. 파일을 다시 선택해 주세요.')); }
    });
  } finally {
    clearTimeout(timeout);
    worker.terminate();
  }
}
