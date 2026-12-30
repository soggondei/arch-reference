import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { POST } from '../app/api/guideline-analysis/route.ts';
import { addFindings } from '../lib/guideline.ts';
import { blankInputs, evaluateSubmission, newPlan } from '../lib/submission-check.ts';

// Only mock the browser PDF reader. Keep the real extraction, validation and
// phase-one checks, and fail if the obsolete network path is ever reintroduced.
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === './guideline-pdf') return { shortCircuit: true, url: 'mock:local-reader' };
    if (name === './guideline' || name === './guideline-local') return next(name+'.ts', context);
    return next(name, context);
  },
  load(url, context, next) {
    return url === 'mock:local-reader'
      ? { shortCircuit: true, format: 'module', source: 'export const readGuidelinePdf = async doc => doc;' }
      : next(url, context);
  },
});
const { analyzeGuide } = await import('../lib/guideline-client.ts');
hooks.deregister();

test('기기에서 추출한 기준으로 초안 오류 두 건과 수정본을 확인하며 파일을 전송하지 않는다', async t => {
  const network = t.mock.method(globalThis, 'fetch', async () => assert.fail('외부 요청'));
  const doc = {
    pages: [
      { page: 1, text: '설계공모 지침서' },
      { page: 2, text: '설계설명서 PDF 최대 15쪽 (표지 포함) 지정 파일명 설계설명서.pdf\n설계도판 PDF 최대 1쪽 지정 파일명 설계도판.pdf' },
    ],
    warnings: [], render: () => assert.fail('스캔 이미지 생성'), close: t.mock.fn(),
  };
  const result = await analyzeGuide(doc, new AbortController().signal, () => {});
  assert.equal(network.mock.callCount(), 0);
  assert.equal(doc.close.mock.callCount(), 1);
  assert.equal(result.total, 2);
  assert.deepEqual(result.items.map(r => [r.filename, r.maxPages]), [['설계설명서.pdf', '15'], ['설계도판.pdf', '1']]);
  const plan = addFindings(newPlan(), result.items, '예제');
  assert.equal(plan.confirmed, false);
  const review = files => evaluateSubmission({ ...plan, confirmed: true }, files, blankInputs()).filter(row => row.status !== 'ok');
  const book = { id: 'a', name: '설계설명서.pdf', size: 100, pages: 17 };
  assert.equal(review([book]).length, 2);
  assert.deepEqual(review([{ ...book, pages: 15 }, { id: 'b', name: '설계도판.pdf', size: 100, pages: 1 }]), []);
});

test('스캔본이나 읽기 실패 시 텍스트 확인을 요청하고 중단 시 문서를 닫는다', async t => {
  const network = t.mock.method(globalThis, 'fetch', async () => assert.fail('외부 요청'));
  const doc = { pages: [{ page: 1, text: '' }], warnings: [], close: t.mock.fn() };
  const result = await analyzeGuide(doc, new AbortController().signal, () => {});
  assert.deepEqual(result.items, []);
  assert.match(result.warnings.join(' '), /스캔/);
  await assert.rejects(analyzeGuide(doc, AbortSignal.abort(), () => {}), { name: 'AbortError' });
  assert.equal(doc.close.mock.callCount(), 2);
  assert.equal(network.mock.callCount(), 0);
});

test('이전 화면이 분석 요청을 보내도 본문을 읽거나 외부로 전달하지 않고 410을 반환한다', async t => {
  const network = t.mock.method(globalThis, 'fetch', async () => assert.fail('외부 요청'));
  const request = new Request('https://example.org/api/guideline-analysis', { method: 'POST', body: 'document' });
  const response = await POST(request);
  assert.equal(response.status, 410);
  assert.match((await response.json()).error, /새로고침/);
  assert.equal(request.bodyUsed, false);
  assert.equal(network.mock.callCount(), 0);
});
