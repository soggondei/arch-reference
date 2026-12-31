import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generated} from '../scripts/pc-codex/visual.mjs';
const id='01010101-2222-3333-4444-000000000000';
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const cli=(thread_id=id)=>[JSON.stringify({type:'thread.started',thread_id}),JSON.stringify({type:'item.completed',item:{text:'C:/blocked.png'}}),JSON.stringify({type:'turn.completed'})].join('\n');

test('이미지는 새 실행에서 생성한 하나의 PNG만 선택하고 모델 경로는 무시한다',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'visual-result-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const output=join(dir,id);
  await mkdir(output);await writeFile(join(output,'call_001.png'),Buffer.from(png,'base64'));
  assert.deepEqual(await generated(cli(),Date.now()-10000,dir),{png});
  for(const data of [cli('../xx'),cli(''),cli()+ '\n'+cli(),cli().replace('turn.completed','turn.failed')]){
    await assert.rejects(generated(data,0,dir));
  }
  await assert.rejects(generated(cli(),Date.now()+10000,dir));
  await writeFile(join(output,'call_001.png'),Buffer.alloc(45));
  await assert.rejects(generated(cli(),0,dir));
  await writeFile(join(output,'call_002.png'),Buffer.from(png,'base64'));
  await assert.rejects(generated(cli(),0,dir));
});
