import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lotByPnu, resolveLots} from '../lib/korea-lots.ts';

const codes = [
  '1100000000 서울특별시',
  '1111011900 서울특별시 종로구 세종로',
  '1120000000 서울특별시 성동구',
  '1120011400 서울특별시 성동구 성수동1가',
  '1120011500 서울특별시 성동구 성수동2가',
  '1211010100 전남광주통합특별시 목포시 용당동',
  '1221010100 전남광주통합특별시 동구 대인동',
  '3611010100 세종특별자치시 반곡동',
  '4113511000 경기도 성남시 분당구 백현동',
  '4311132026 충청북도 청주시 상당구 미원면 기암리(岐岩)',
  '4311132033 충청북도 청주시 상당구 미원면 기암리(基岩)',
  '5111025000 강원특별자치도 춘천시 신북읍',
  '5111025022 강원특별자치도 춘천시 신북읍 천전리',
  '5113011700 강원특별자치도 원주시 반곡동',
  '5213011800 전북특별자치도 군산시 중앙로1가',
].join('\r\n');
const find = input => resolveLots(input, codes);

test('identifies exact 법정동, normalizes common spacing and separates address digits from parcel digits', () => {
  const lot = {
    address:'서울특별시 성동구 성수동2가 17-2', pnu:'1120011500100170002',
    sigunguCd:'11200', bjdongCd:'11500', platGbCd:'0', bun:'0017', ji:'0002',
  };
  for (const input of ['성수동2가17-2',' 성수동2가  17 - 2 ', '서울시 성동구 성수동2가 0017-0002번지',
    '서울특별시성동구성수동2가17번지의2','서울 성수동 2가 17-2','성동구 성수동2가 17-2']) {
    assert.deepEqual(find(input), [lot]);
  }
  assert.deepEqual(lotByPnu(lot.pnu, codes), lot);
});

test('산 and plain lot encodings, zero 부번 and official 읍면리 hierarchy', () => {
  const [lot] = find('강원도 춘천시 신북읍 천전리 산 8번지');
  assert.deepEqual(lot, {
    address:'강원특별자치도 춘천시 신북읍 천전리 산8', pnu:'5111025022200080000',
    sigunguCd:'51110', bjdongCd:'25022', platGbCd:'1', bun:'0008', ji:'0000',
  });
  assert.deepEqual(lotByPnu(lot.pnu, codes), lot);
  assert.deepEqual(find('천전리산8-0'), [lot]);
  assert.equal(find('강원 춘천시 천전리8')[0].pnu, '5111025022100080000');
});

test('ambiguous district names return candidates and do not assume province or pick a homonym', () => {
  assert.deepEqual(find('반곡동 21').map(lot => lot.sigunguCd), ['36110','51130']);
  assert.equal(find('세종 반곡동21')[0].sigunguCd, '36110');
  assert.equal(find('세종시 반곡동21')[0].sigunguCd, '36110');
  assert.equal(find('충북 청주시 상당구 미원면 기암리 4').length, 2);
  assert.equal(find('기암리(基岩) 4')[0].bjdongCd, '32033');
  assert.equal(find('경기 분당구 백현동 7')[0].sigunguCd, '41135');
  assert.equal(find('종로구 세종로 5')[0].bjdongCd, '11900');
});

test('older province aliases map only within their own districts', () => {
  assert.equal(find('광주 동구 대인동 4')[0].sigunguCd, '12210');
  assert.equal(find('전남 목포시 용당동 5')[0].sigunguCd, '12110');
  assert.equal(find('전라북도 군산시 중앙로1가 2')[0].sigunguCd, '52130');
  assert.deepEqual(find('광주광역시 목포시 용당동 5'), []);
  assert.deepEqual(find('전라남도 동구 대인동 4'), []);
});

test('avoid partial matches, malformed numbers, unrelated details, unknown codes or parent PNUs', () => {
  for (const input of ['','2가 17','곡동 21','원주시 곡동 21','세종시 원주시 반곡동 21','서울 성동구 20',
    '춘천시 신북읍 1', '성수동 17','성수동2가 0','성수동2가 1 3','성수동2가 10000-1','성수동2가 17--3',
    '성수동2가 17-2 301호','성수동2가 17번지 201동 4','성수동2가 17-1 외 2필지','성수동2가 17-2\n주소',
    '성수동2가 17-2 (사무실)', '성동구 아차산로7길 1', '성수동2가'+'0'.repeat(200)]) assert.deepEqual(find(input), [], input);
  for (const pnu of ['112001150010017000','1120011500300170002','1120011500100000001',
    '1120000000100170002','5111025000100010000','9999999999100170002','112001150010001000x']) {
    assert.equal(lotByPnu(pnu, codes), undefined);
  }
  assert.deepEqual(resolveLots('반곡동 21','3611010100 세종특별자치시 반곡동').length, 1);
});
