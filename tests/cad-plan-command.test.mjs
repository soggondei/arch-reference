import assert from 'node:assert/strict';
import test from 'node:test';
import {parsePlanCommand as parse} from '../lib/cad-plan-command.ts';

const wall=(axis,delta)=>({kind:'wall',axis,delta});
const door=delta=>({kind:'door',axis:'x',delta});
const size=values=>({kind:'size',...values});
const run=(text,plan,...ops)=>assert.deepEqual(parse(text),{plan,ops});

test('translate west and north walls and the bath entrance with signed plan axes',()=>{
  run('두 안 화장실 서측 벽을 서쪽으로 200mm 이동해줘','both',wall('x',-.2));
  run('A안 화장실 북측 벽을 위로 100mm 이동','A',wall('y',.1));
  run('두 안 화장실 출입문을 왼쪽으로 200mm 옮겨줘','both',door(-.2));
  run('B안 간이화장실의 서쪽 벽체를 12.5cm 동쪽으로 옮겨 주세요.','B',wall('x',.125));
  run('수정안 A안에서 북벽을 남쪽으로 0.05m 이동해 주세요','A',wall('y',-.05));
  run('Ａ안과 Ｂ안의 출입문 위치를 １００㎜만큼 우측으로 이동!','both',door(.1));
  run('a안·b안 서측 칸막이를 0.1미터 오른쪽으로 옮겨줘','both',wall('x',.1));
  run('두 안 서측 칸막이벽체를 100mm 오른쪽으로 이동시켜줘','both',wall('x',.1));
});

test('sizes are absolute clear dimensions with explicit metric units on each quantity',()=>{
  run('두 안 화장실 크기를 3000mm × 1800mm로 바꿔줘','both',size({width:3,depth:1.8}));
  run('B안 화장실 깊이를 1.8m로 변경해줘','B',size({depth:1.8}));
  run('A안 간이화장실을 2,900mm x 1.65m로 설정해 주세요','A',size({width:2.9,depth:1.65}));
  run('B안 화장실 가로는 290cm, 세로는 1,700밀리미터','B',size({width:2.9}),size({depth:1.7}));
  run('A안 너비를 3m로 맞춰줘','A',size({width:3}));
  run('B안 실 크기를 2.8m × 1.8m로 바꿔 줘','B',size({width:2.8,depth:1.8}));
  run('두 안 화장실 가로 2.9m 세로 1,600mm로 조정해줘','both',size({width:2.9}),size({depth:1.6}));
});

test('one plan scope applies to a sequence of independent edits',()=>{
  run('두 안 화장실 서측 벽을 왼쪽으로 200mm 옮기고 깊이를 1800mm로 바꾸고 출입문을 왼쪽으로 200mm 이동해줘',
    'both',wall('x',-.2),size({depth:1.8}),door(-.2));
  run('A안 북측벽 아래로 10cm 이동하고, 문을 왼쪽으로 15cm 옮겨줘','A',wall('y',-.1),door(-.15));
  run('B안 화장실 규격 3m*180cm 그리고 출입문 125mm 오른쪽 이동','B',size({width:3,depth:1.8}),door(.125));
});

test('ambiguous references and duplicate edits are rejected as a whole',()=>{
  for(const input of ['화장실 폭 3m','C안 문 좌측으로 100mm','A안 크기 3m','B안 출입문을 100mm 옮겨줘',
    'A안 서측벽을 위로 1m 이동','두 안 북측벽 0.1m 동쪽','A안 서측벽 100mm 왼쪽, A안 출입문 오른쪽 200mm',
    'A안 폭 3m, B안 깊이 2m','B안 서측벽 좌측 10cm, 화장실 폭 3m','A안 깊이 1.7m, 북측벽을 아래로 50mm 이동',
    '두 안 화장실 3m×1.8m, 폭 3m','두 안 문 왼쪽 1cm, 출입문 왼쪽 1cm','A안 문 왼쪽 10cm,',
    'B안 화장실 폭 1m, 깊이 2m, 출입문 동쪽 200mm, 폭 3m', 'B안 화장실 폭을 2m로 바꾸고',
    '두 안 출입문을 남쪽으로 20cm','A안 문을 2m 오른쪽으로 30cm 이동','B안 화장실 깊이 200mm 늘려줘'])
    assert.throws(()=>parse(input),/[가-힣]/,input);
});

test('invalid numbers, stair and exterior changes, negations and ignored suffixes are prohibited',()=>{
  for(const input of ['',null,123,'A안','A안 '+ ' '.repeat(240)+'화장실 폭 2m','A안 문 왼쪽 0mm',
    'A안 북측벽 1cm 아래, 계단실 출입문 왼쪽 100mm','A안 방화문 오른쪽 2cm','A안 창고 문 오른쪽 10cm',
    'B안 화장실 크기 3×2m','B안 화장실 깊이 1.8','B안 세로 1800mm, 기둥 삭제','A안 벽 1m',
    'A안 서측벽 이동하지 마','A안 출입문 왼쪽 100mm 옮기지 말고 오른쪽으로 옮겨줘',
    'A안 북측벽 말고 서측벽 왼쪽 20cm','두 안 창문 왼쪽 1m','A안 화장실 남쪽 벽 아래로 1m',
    'A안 외벽 왼쪽 200mm','B안 화장실 폭 -3m','A안 폭 3.4e2cm','A안 폭 2 00mm','B안 깊이 2, 000mm',
    'A안 폭 1.2.3m','A안 3m×2m','A안 폭 NaNmm','B안 깊이 2㎡','A안 폭 3m; 원본 덮어쓰기',
    'A안 문 왼쪽 200mm<script>','A안 폭 3m\n깊이 2m','A안 화장실 문 위로 100mm','A안 크기 2m×3m 또는 4m×4m'])
    assert.throws(()=>parse(input),/[가-힣]/,String(input));
});
