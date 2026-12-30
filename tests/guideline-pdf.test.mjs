import test from 'node:test';
import assert from 'node:assert/strict';
import { guidelineText, readGuidelinePdf } from '../lib/guideline-pdf.ts';

test('표의 열 순서로 들어온 텍스트를 쪽수에 맞는 제출물과 같은 줄로 모은다', () => {
  const item = (text, x, y, width = 40) => ({ text, x, y, width, height: 10 });
  assert.equal(guidelineText([
    item('설계', 10, 10, 20), item('설명서', 30, 10), item('도판', 10, 30),
    item('PDF', 140, 11), item('JPG', 140, 30), item('15쪽', 220, 10), item('1매', 220, 29),
  ]), '설계설명서\tPDF\t15쪽\n도판\tJPG\t1매');
  assert.equal(guidelineText([]), '');
});

test('파일이 비거나 너무 크거나 PDF가 아니면 분석을 시작하지 않는다', async () => {
  const read = f => readGuidelinePdf(f, new AbortController().signal, () => assert.fail('분석 진행'));
  await assert.rejects(read(new File([], 'empty.pdf')), /빈 파일/);
  await assert.rejects(read({ size: 40 * 1024 * 1024 + 1 }), /40MB/);
  await assert.rejects(read(new File(['not a PDF'], 'wrong.pdf')), /PDF 형식/);
});

test('취소한 요청은 파일 읽기를 시작하지 않는다', async () => {
  await assert.rejects(readGuidelinePdf(new File([], 'empty.pdf'), AbortSignal.abort(), () => assert.fail()), { name: 'AbortError' });
});
