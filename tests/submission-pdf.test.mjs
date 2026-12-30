import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { PDFDocument, PDFName, PDFNumber, PDFPageTree, PDFRef } from 'pdf-lib';

registerHooks({ resolve(spec, context, next) {
  const local = context.parentURL?.endsWith('/lib/submission-pdf.ts') &&
    ['./project-files', './submission-pdf.worker'].includes(spec);
  return next(local ? spec + '.ts' : spec, context);
} });
const { readSubmissionPdf } = await import('../lib/submission-pdf.ts');

async function fixture(count, options = {}) {
  const doc = await PDFDocument.create();
  doc.setTitle('Misleading metadata: /Count 998 /Type /Page');
  for (let i = 0; i < count; i++) doc.addPage();
  options.edit?.(doc);
  const bytes = await doc.save({ useObjectStreams: options.compressed ?? true, addDefaultPage: false });
  return new Blob([bytes], { type: 'application/octet-stream' });
}

test('일반 PDF와 압축된 객체 스트림에서 실제 페이지 수를 확인한다', async () => {
  assert.equal(await readSubmissionPdf(await fixture(17, { compressed: false })), 17);
  assert.equal(await readSubmissionPdf(await fixture(15)), 15);
});

test('페이지 트리의 중첩 노드와 실제 페이지를 구별한다', async () => {
  const nested = await fixture(3, { edit: doc => {
    const root = doc.catalog.Pages();
    const branch = PDFPageTree.withContext(doc.context, doc.catalog.get(PDFName.of('Pages')));
    const ref = doc.context.register(branch);
    for (const page of doc.getPages()) page.node.setParent(ref);
    branch.set(PDFName.of('Kids'), root.Kids());
    branch.set(PDFName.of('Count'), PDFNumber.of(3));
    root.set(PDFName.of('Kids'), doc.context.obj([ref]));
  } });
  assert.equal(await readSubmissionPdf(nested), 3);
});

test('빈 파일, 잘린 파일, 형식 위장, 크기 제한 및 암호화 문서를 통과시키지 않는다', async () => {
  const valid = await fixture(2);
  await assert.rejects(readSubmissionPdf(new Blob([])), /빈 파일/);
  await assert.rejects(readSubmissionPdf(new Blob(['<html>권한 오류</html>'], { type: 'application/pdf' })), /PDF 구조/);
  await assert.rejects(readSubmissionPdf(valid.slice(0, -10)), /PDF 구조/);
  await assert.rejects(readSubmissionPdf({ size: 50 * 1024 * 1024 + 1 }), /50MB/);
  const locked = await fixture(1, { compressed:false, edit: doc => {
    doc.context.trailerInfo.Encrypt = doc.context.register(doc.context.obj({ Filter: 'Standard' }));
  } });
  await assert.rejects(readSubmissionPdf(locked), /암호화/);
});

test('빈 트리, 잘못된 개수, 없는 노드, 중복 및 순환 참조를 거부한다', async () => {
  await assert.rejects(readSubmissionPdf(await fixture(0)), /PDF 구조/);
  for (const edit of [
    doc => doc.catalog.Pages().set(PDFName.of('Count'), PDFNumber.of(1)),
    doc => doc.catalog.Pages().Kids().set(0, PDFRef.of(999)),
    doc => doc.catalog.Pages().Kids().set(0, doc.catalog.Pages().Kids().get(1)),
    doc => doc.catalog.Pages().Kids().set(0, doc.catalog.get(PDFName.of('Pages'))),
    doc => doc.catalog.set(PDFName.of('Pages'), doc.getPage(0).ref),
  ]) await assert.rejects(readSubmissionPdf(await fixture(2, { edit })), /PDF 구조/);
});
