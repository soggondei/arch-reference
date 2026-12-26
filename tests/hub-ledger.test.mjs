import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHubFile, parseHubResponse, appendHubRows, hubCheckKey, hubQuery, maxLedgerBytes } from '../lib/hub-ledger.ts';

const floor = {
  dongNm: '가동', platPlc: '예시동', flrGbCdNm: '지상', flrNo: 2, mainPurpsCdNm: '주택',
  area: 85.71, crtnDay: '20261201', owner: 'PRIVATE', serviceKey: 'SECRET',
};

test('official JSON envelope, singleton and array items, pagination and metadata allowlist', () => {
  const response = { header: { resultCode: '00' }, body: { items: { item: floor }, totalCount: '105', pageNo: 2 } };
  const result = parseHubFile(JSON.stringify({ response }));
  assert.equal(result.page, 2);
  assert.equal(result.total, 105);
  assert.match(result.rows[0].content, /2층.*주택.*85\.71㎡.*20261201/);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|SECRET/);
  const title = parseHubResponse([{ platArea: 110, archArea: 56, totArea: 240, mainPurpsCdNm: '의원' }]).rows[0];
  assert.equal(title.kind, '표제부');
  assert.match(title.content, /의원.*대지 110㎡.*건축 56㎡.*연면적 240㎡/);
  assert.equal(hubCheckKey(title.kind), 'use-check-item0');
});

test('sanitary capacities stay separate and unknowns are not counted as zero', () => {
  const [a,b,c] = parseHubResponse([{ capaPsper: 25, capaLube: 0 }, { capaLube: '3.4' }, { modeCdNm: '기타' }]).rows;
  assert.equal(hubCheckKey(a.kind), 'use-check-comfort');
  assert.match(a.content, /25인용/);
  assert.doesNotMatch(a.content, /㎥/);
  assert.match(b.content, /3\.4㎥/);
  assert.match(c.content, /용량 미확인/);
});

test('empty response, failed response, invalid structures and dangerous XML are distinct', () => {
  assert.deepEqual(parseHubResponse({ body: { items: '', totalCount: '0' } }).rows, []);
  assert.throws(() => parseHubResponse({ header: { resultCode: '30' }, body: { items: '' } }));
  assert.throws(() => parseHubFile('{"name":"bad"}'));
  assert.throws(() => parseHubFile('<!DOCTYPE response><response/>'), /외부 참조/);
  assert.throws(() => parseHubFile('x'.repeat(maxLedgerBytes+1)), /2MB/);
});

test('evidence appends without mixing buildings, duplicating text or silently truncating the old memo', () => {
  const rows = parseHubResponse([floor, { ...floor, dongNm: '나동' }]).rows;
  const append = (value, selected = rows.slice(0,1)) => appendHubRows(value, selected, '건축HUB 파일', '2026-12-26');
  const saved = append('수기 대조 정보');
  assert.ok(saved.startsWith('수기 대조 정보'));
  assert.match(saved, /가동/);
  assert.throws(() => append('기존', rows));
  assert.throws(() => append(saved));
  assert.throws(() => append('x'.repeat(1999)));
});

test('direct lookup accepts one plot, selects only known operations and strips unrelated fields', () => {
  const fields = { kind: '층별개요', sigunguCd: '12345', bjdongCd: '67890', platGbCd: '1', bun: '53', ji: '0', pageNo: '2', client: 'SECRET' };
  const query = hubQuery(fields);
  assert.equal(query.operation, 'getBrFlrOulnInfo');
  assert.equal(query.params.bun, '0053');
  assert.equal(query.params.ji, '0000');
  assert.equal(query.params.platGbCd, '1');
  assert.doesNotMatch(JSON.stringify(query), /SECRET/);
  for (const change of [{ kind: '미지원' }, { bun: '0' }, { ji: '' }, { bjdongCd: '123' }, { pageNo: '0' }])
    assert.equal(hubQuery({ ...fields, ...change }), null);
});
