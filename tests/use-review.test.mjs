import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const lib = new URL('../lib/', import.meta.url).href;
registerHooks({ resolve(spec, context, next) {
  return next(context.parentURL?.startsWith(lib) && spec === './work-register' ? spec + '.ts' : spec, context);
} });
const { applyChange, facilityGroups } = await import('../lib/work-register.ts');
const { buildUseReview, reviewEntry, comparisonChecks } = await import('../lib/use-review.ts');
const directory = new URL('../supabase/migrations/', import.meta.url);
const migration = readdirSync(directory).find(f => f.endsWith('_distinct_work_register_workflows.sql'));
const catalog = JSON.parse(readFileSync(new URL(migration, directory), 'utf8').split('$workflows$')[1]);

function makeCase(fields = {}) {
  return {
    serial: 25, revision: 5, blueprint: catalog.office2,
    data: {
      client: 'CLIENT-SECRET', contact: 'PHONE-SECRET', address: 'SITE-SECRET', title: 'TITLE-SECRET',
      assignee: 'STAFF-SECRET', summary: 'GENERAL-SECRET', archived: false, stage: '상담',
      details: {
        fromUse: '단독주택', toUse: '의원', fromGroup: facilityGroups[7], toGroup: facilityGroups[6],
        area: '125.45', major: '수반하지 않음', basis: 'BASIS-SECRET', procedure: '용도변경 허가',
        approval: '대상 · 사무소 수행', ...fields,
      },
      checks: { 'use-check-item0': { status: '확인 완료', note: 'CHECK-SECRET', date: '2026-12-26' } },
      docs: { 'use-doc-item0': { status: '검토 완료', note: 'DOC-SECRET', date: '2026-12-26' } },
    },
    files: [{ doc: 'use-doc-item0', name: 'FILENAME-SECRET', archived: false }],
    events: [{ kind: '관할청 사전협의', date: '2026-12-24', party: 'PARTY-SECRET', body: 'HISTORY-SECRET' }],
  };
}

test('default print is a separate allowlist and optional sections do not enable each other', () => {
  const item = makeCase();
  const before = structuredClone(item);
  const sheet = buildUseReview(item);
  assert.doesNotMatch(JSON.stringify(sheet), /SECRET/);
  assert.equal(sheet.serial, 'LV-0025');
  assert.equal(sheet.revision, 5);
  assert.equal(sheet.area, '125.45 ㎡');
  assert.equal(sheet.fromUse, '단독주택');
  assert.equal(sheet.toUse, '의원');
  assert.match(sheet.advisory.join(' '), /단서/);
  const internal = buildUseReview(item, { notes: true });
  assert.equal(internal.basis, 'BASIS-SECRET');
  assert.equal(internal.checks[0].note, 'CHECK-SECRET');
  assert.equal(internal.docs[0].note, 'DOC-SECRET');
  assert.doesNotMatch(JSON.stringify(internal), /TITLE|HISTORY|FILENAME/);
  const all = buildUseReview(item, { notes: true, history: true, site: true });
  assert.equal(all.events[0].body, 'HISTORY-SECRET');
  assert.equal(all.address, 'SITE-SECRET');
  assert.doesNotMatch(JSON.stringify(all), /CLIENT|PHONE|STAFF|FILENAME|PARTY|GENERAL/);
  assert.deepEqual(item, before);
});

test('only selected procedure and selected approval scope contribute rows even after a change', () => {
  const item = makeCase();
  item.data.docs['use-doc-permit-form'] = { status: '수합', note: 'prior', date: '' };
  const permit = buildUseReview(item);
  assert.ok(permit.docs.some(d => d.name.includes('허가신청서')));
  assert.ok(permit.docs.some(d => d.name.includes('사용승인 신청')));
  assert.equal(permit.missing.length, 0);
  item.data.details.procedure = '건축물대장 기재내용 변경';
  const ledger = buildUseReview(item, { notes: true });
  assert.ok(ledger.docs.some(d => d.name.includes('기재내용 변경')));
  assert.doesNotMatch(JSON.stringify(ledger), /허가신청서|prior|사용승인 신청|사무소 수행/);
  assert.equal(ledger.approval, null);
  item.data.details.procedure = '용도변경 신고';
  item.data.details.approval = '';
  const report = buildUseReview(item);
  assert.ok(report.docs.some(d => d.name.includes('용도변경 신고서')));
  assert.ok(report.missing.some(m => m.includes('사용승인')));
  assert.ok(!report.docs.some(d => d.name.includes('사용승인 신청')));
});

test('no route, no usable area and legacy records stay visibly incomplete', () => {
  const item = makeCase({ area: '0', procedure: '' });
  const review = buildUseReview(item);
  assert.equal(review.area, '');
  assert.equal(review.missing.length, 2);
  assert.equal(review.docs.length, 6);
  delete item.data.details;
  assert.equal(buildUseReview(item).advisory.length, 0);
  assert.throws(() => buildUseReview({ ...item, blueprint: catalog.office1 }));
});

test('archived files do not back up a completed document and excluded rows need a reason', () => {
  const item = makeCase();
  item.data.docs['use-doc-item0'].note = '';
  const accepted = buildUseReview(item);
  assert.equal(accepted.docs[0].files, 1);
  assert.equal(accepted.docs[0].attention, '');
  item.files[0].archived = true;
  const incomplete = buildUseReview(item);
  assert.equal(incomplete.docs[0].files, 0);
  assert.equal(incomplete.openDocs, accepted.openDocs + 1);
  item.data.docs['use-doc-item0'].status = '해당 없음';
  assert.match(buildUseReview(item).docs[0].attention, /제외/);
  item.data.docs['use-doc-item0'].note = '별도 의뢰로 검토';
  assert.equal(buildUseReview(item).openDocs, accepted.openDocs);
});

test('manual ledger and sanitary notes use existing writable checks and honor print options', () => {
  const item = makeCase();
  for (const { id, title } of comparisonChecks) {
    item.data = applyChange(item, 'check', {
      key: id, status: '검토 중', date: '2026-12-26', note: '직접 입력 ' + title,
    }).data;
    assert.ok(buildUseReview(item, { notes: true }).checks.some(c => c.note === '직접 입력 ' + title));
    assert.doesNotMatch(JSON.stringify(buildUseReview(item)), /직접 입력/);
  }
});

test('saving the summary uses the existing event path without changing stage or next action', () => {
  const item = makeCase();
  const record = () => reviewEntry(item, '검토자', '2026-12-26', '회신 확인', randomUUID());
  const result = applyChange(item, 'event', record());
  assert.equal(result.event.kind, '절차·법규 검토');
  assert.equal(result.event.reference, '용도변경 검토표 · R5');
  assert.match(result.event.body, /단독주택 → 의원/);
  assert.match(result.event.body, /회신 확인/);
  assert.doesNotMatch(result.event.body, /SECRET/);
  assert.deepEqual(result.data, item.data);
  assert.throws(() => reviewEntry(item, '  ', '2026-12-26', '', randomUUID()));
  item.data.archived = true;
  assert.throws(record);
});
