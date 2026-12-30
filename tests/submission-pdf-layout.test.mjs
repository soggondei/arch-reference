import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { PDFDocument, PDFName, PDFNumber, degrees } from 'pdf-lib';

registerHooks({ resolve(spec, context, next) {
  const local = context.parentURL?.endsWith('/lib/submission-pdf.ts') &&
    ['./project-files', './submission-pdf.worker'].includes(spec);
  return next(local ? spec + '.ts' : spec, context);
} });
const { inspectSubmissionPdf, readSubmissionPdf } = await import('../lib/submission-pdf.ts');
const pt = mm => mm * 72 / 25.4;

async function pdf(setup) {
  const doc = await PDFDocument.create();
  const page = (w = 420, h = 297) => doc.addPage([pt(w), pt(h)]);
  setup(page, doc);
  return new Blob([await doc.save()], { type:'application/pdf' });
}

test('가로 A3 크기와 1mm 허용 범위를 모든 쪽에서 검사해 잘못된 실제 쪽 번호를 돌려준다', async () => {
  const file = await pdf(page => {
    page();
    page(297, 420);
    page(419, 298);
    page(421.1, 297);
    page(420, 295.9);
    page(297, 210);
    page(420.9, 296.1);
  });
  assert.deepEqual(await inspectSubmissionPdf(file), { pages:7, nonA3Landscape:[2, 4, 5, 6] });
  assert.equal(await readSubmissionPdf(file), 7);
});

test('회전 및 상속받은 용지 크기와 회전값을 반영한다', async () => {
  const file = await pdf((page, doc) => {
    page(297, 420).setRotation(degrees(-90));
    page(297, 420).setRotation(degrees(270));
    page().setRotation(degrees(90));
    page().setRotation(degrees(180));
    const leaf = page().node;
    doc.catalog.Pages().set(PDFName.of('Rotate'), PDFNumber.of(90));
    doc.catalog.Pages().set(PDFName.of('MediaBox'), doc.context.obj([0, 0, pt(297), pt(420)]));
    leaf.delete(PDFName.of('MediaBox'));
  });
  assert.deepEqual(await inspectSubmissionPdf(file), { pages:5, nonA3Landscape:[3] });
});

test('UserUnit과 MediaBox 안에서 보이는 CropBox의 교집합을 반영한다', async () => {
  const file = await pdf(page => {
    page(210, 148.5).node.set(PDFName.of('UserUnit'), PDFNumber.of(2));
    page(500, 500).setCropBox(pt(15), pt(20), pt(420), pt(297));
    page().setCropBox(0, 0, pt(412), pt(297));
    page().setCropBox(pt(-2), pt(-2), pt(425), pt(303));
    page(297, 210).setCropBox(0, 0, pt(420), pt(297));
  });
  assert.deepEqual(await inspectSubmissionPdf(file), { pages:5, nonA3Landscape:[3, 5] });
});

test('유효하지 않은 크기나 회전값은 정상으로 판정하지 않는다', async () => {
  for (const change of [
    page => page().node.set(PDFName.of('UserUnit'), PDFNumber.of(0)),
    page => page().node.set(PDFName.of('Rotate'), PDFNumber.of(45)),
    page => page().setCropBox(pt(600), 0, pt(420), pt(297)),
  ]) await assert.rejects(inspectSubmissionPdf(await pdf(change)), /PDF 구조/);
});
