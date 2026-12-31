import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const hook = registerHooks({
  resolve: (id, ctx, next) => next(['./design-mass', './overlay-geometry'].includes(id) ? id + '.ts' : id, ctx),
});
const { parseDesignSource, MAX_DESIGN_BYTES } = await import('../lib/design-source.ts');
hook.deregister();

// Synthetic stepped building with a 78 m² envelope and a 46 m² floor estimate.
const shell = [[0,0],[10,0],[10,7],[8,7],[8,8],[0,8]];
const floor = [[1,1],[9,1],[9,6],[7,6],[7,7],[1,7]];
const input = [
  'LV LAB   /   배치 수정 검토   /   오차 반영안',
  '테스트동 12-4',
  '임의 CAD 메모 · https://example.invalid/never',
  '05    외곽선과 수정안 면적  /  CAD 좌표 단위 m  /  설계 사전검토',
  '마감 외곽 80.000 → 78.000㎡ · 외곽 근거 #FA, #FB',
  'LV-MEAS-OUTER  ' + JSON.stringify(shell),
  '산정축 원안 48.000㎡ · 수정안 6.000 × 6.000 + 2.000 × 5.000 = 46.000㎡',
  '산정 근거 #FD, #FE',
  'LV-MEAS-FLOOR  ' + JSON.stringify(floor),
  '',
  '06    수정안 법규 재검토  /  기준 검토일 2025.01.01',
  '산정 대지 154.000㎡ · 건축면적 48.000㎡ · 층수 3층 · 높이 10.700m',
  '증축 46.000㎡ · 연면적 142.000㎡ · 용적률 산정용 142.000㎡',
  '[절차 확인] 증축 신고·허가',
  '증축 46㎡ · 기존 연면적의 47.92%. 높이 증감 3.10m. 그 밖의 요건을 확인하세요.',
].join('\n');

test('reads only review data from a UTF-8 export, preserving metres, floor area and the step', () => {
  const material = '\uFEFF' + input.replaceAll('\n', '\r\n');
  assert.deepEqual(parseDesignSource(material), {
    title: '테스트동 12-4', variant: 'A안 · 오차 반영안', outer: shell, area: 46, height: 10.7, lower: 7.6,
  });
  const compact = parseDesignSource(input.replace('오차 반영안', '최소 조정안').replace(' 높이 증감 3.10m.', ''));
  assert.equal(compact.variant, 'B안 · 최소 조정안');
  assert.equal(compact.height, 10.7);
  assert.ok(!Object.hasOwn(compact, 'lower'));
});

test('rejects the wrong format, injected headings, broken titles, incomplete reports and unit changes', () => {
  for (const bad of [
    null, '', input.slice(0, -120), input + '\n' + input,
    input + '\nLV-MEAS-OUTER  []', input.replace('오차 반영안', '가짜'),
    input.replace('테스트동', '<script>'), input.replace('테스트동', '\u202e동'),
    input.replace('단위 m', '단위 mm'), input.replace('증축 신고·허가', '없음'),
    input.replace('임의', '한'.repeat(Math.ceil(MAX_DESIGN_BYTES / 3))),
  ]) assert.throws(() => parseDesignSource(bad), /[가-힣]/);
});

test('rejects malformed, degenerate, crossing, unreasonable or out-of-place rings', () => {
  for (const data of [
    'null', '{}', '[]', '[[1,2]', '[[1,{}],[4,4],[4,0],[0,0]]',
    '[[1e500,0],[4,4],[4,0],[0,0]]', '[[0,0],[0,0],[5,0],[5,0]]',
    '[[0,0],[10,0],[10,8],[6,8],[6,-4],[0,-4]]',
    JSON.stringify(Array.from({length: 1000}, (_, i) => [i, 0])),
  ]) assert.throws(() => parseDesignSource(input.replace(JSON.stringify(shell), data)), /[가-힣]/);
  const shifted = JSON.stringify(floor.map(([x, y]) => [x + 100, y]));
  assert.throws(() => parseDesignSource(input.replace(JSON.stringify(floor), shifted)));
});

test('checks both shoelace areas, reported increase and height constraints independently', () => {
  for (const change of [
    input.replace('78.000㎡', '48.000㎡'), input.replaceAll('46.000㎡', '46.100㎡'),
    input.replace('증축 46.000㎡', '증축 36.000㎡'),
    ...['—', '1,0.7', '0', '1001', '10ft', 'NaN'].map(t => input.replace('10.700m', t + 'm')),
    ...['-1', '10.7', '11', '0', '3mm', '1.5m. 높이 증감 2'].map(t => input.replace('3.10m', t + 'm')),
  ]) assert.throws(() => parseDesignSource(change), /[가-힣]/);
});
