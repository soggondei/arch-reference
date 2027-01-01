import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCadCommand as parse} from '../lib/cad-edit-command.ts';

const set=m=>({mode:'set',m});
const delta=m=>({mode:'delta',m});

test('plan designation is optional, applies to every clause and never inferred from drawing text',()=>{
  assert.deepEqual(parse('A안 창턱을 100mm 올려줘'),{plan:'A',sill:delta(.1)});
  assert.deepEqual(parse('B안 창 높이를 200mm 줄여줘'),{plan:'B',height:delta(-.2)});
  assert.deepEqual(parse('두 안 창 폭을 100mm 줄이고 창턱을 100mm 올려줘'),
    {plan:'both',width:delta(-.1),sill:delta(.1)});
  assert.deepEqual(parse('a 안과 b 안의 창턱 높이를 5 cm 내려 주세요.'),{plan:'both',sill:delta(-.05)});
  assert.deepEqual(parse('창호 너비를 1,200mm로 설정해줘'),{width:set(1.2)});
});

test('material and window names use the existing facade enum and can combine with geometry',()=>{
  assert.deepEqual(parse('두 안 외장재를 징크로 바꿔줘'),{plan:'both',finish:'metal'});
  assert.deepEqual(parse('A안 창호를 세로 분절창으로 바꿔줘'),{plan:'A',pattern:'vertical'});
  assert.deepEqual(parse('A안 외장재를 벽돌로 변경하고 창 높이를 2m로 변경해줘'),
    {plan:'A',finish:'brick',height:set(2)});
  assert.deepEqual(parse('B안 외벽 마감재는 백색 미장, 창호는 가로 연속창, 창 폭은 2.35m'),
    {plan:'B',finish:'white',pattern:'ribbon',width:set(2.35)});
  assert.deepEqual(parse('A·B안 창호를 수직 루버창으로 바꾸고, 외장재를 석재로 바꿔줘!'),
    {plan:'both',finish:'stone',pattern:'screen'});
});

test('absolute levels, relative increments and lengths use explicit metric units',()=>{
  assert.deepEqual(parse('두 안 창턱 900mm, 창 높이 2000mm'),{plan:'both',sill:set(.9),height:set(2)});
  assert.deepEqual(parse('Ｂ안 창 높이를 ０.２Ｍ 늘리고 창 폭을 50㎜씩 좁혀줘'),
    {plan:'B',height:delta(.2),width:delta(-.05)});
  assert.deepEqual(parse('창턱은 0미터로 하고 창문 폭을 10센티미터 넓혀 줘'),
    {sill:set(0),width:delta(.1)});
  assert.deepEqual(parse('수정안 A안의 창호 높이를 2,400.5밀리미터로 조정해 주세요'),
    {plan:'A',height:set(2.4005)});
});

test('partial edits, ambiguity, negation, unknown actions and multi-plan conflicts are refused',()=>{
  for(const text of ['', ' ', 'A안', 'C안 창턱 900mm','A안은 창턱 900mm, B안은 창 폭 1m',
    'A안 창턱 900mm, 창턱 올려줘', '창폭 1m, 창호 너비 1m', '창턱 1m,창대 2m',
    '창 높이를 1m로 변경하고', '창문을 세로 분절창으로 하지 마', '창턱을 100mm 안 올려줘',
    'B안 창턱 1m 말고 2m', '두 안 창턱 100mm 올리고 기둥을 이동해줘', '외장재 징크 또는 벽돌',
    '원본에 저장해줘', '창턱 1m, 원본 저장', '창 폭 1m; delete all', '창턱 1m\n창폭 1m',
    '창턱 1m<script>', '창턱 1m 어때?', '창턱 1m,', '창호 유리', '창호 루버창, 창호 연속창',
    'x'.repeat(241),null])assert.throws(()=>parse(text),/[가-힣]/,String(text));
});

test('missing units, split numbers, unsupported magnitudes and incoherent verbs cannot change geometry',()=>{
  for(const text of ['창턱 100', '창턱 올려줘', '창턱 1 20mm', '창 높이 -1m','창 폭 0m',
    '창턱 0mm 내려줘','창 폭 +100mm','창 폭 1,2m','창턱 2..2m','창턱 NaNmm','창턱 Infinitym',
    '창턱 1e-2m','창턱 1000000000000mm','창턱 1mm 높이고 3ft 내려줘','창턱 5% 낮춰줘',
    '창턱 1m 5cm','창 폭을 100mm 내려줘', '창 높이를 2m로 늘려줘', '창턱을 100mm 넓혀줘',
    '창턱 900mm 높이','창턱 1²mm','창턱 1mm 올리','창폭을 10①mm 키워줘'])
    assert.throws(()=>parse(text),/[가-힣]/,text);
});
