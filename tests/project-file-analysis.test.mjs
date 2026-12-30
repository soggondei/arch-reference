import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(name, context, next) {
    if (name === '@/lib/openai-server') return { shortCircuit:true, url:'mock:model' };
    if (name === '@/lib/project-files') return next(new URL('../lib/project-files.ts',import.meta.url).href, context);
    return next(name,context);
  },
  load(url, context, next) {
    if (url !== 'mock:model') return next(url,context);
    return { shortCircuit:true, format:'module', source:`
      export class OpenAIError extends Error {
        constructor(message, status) { super(message); this.status = status; }
      }
      export const calls = [];
      export async function openAIText(args) {
        calls.push(args);
        if (JSON.parse(args.input[0].text).question === 'deny') throw new OpenAIError('기기 미연결',403);
        return '테스트 결과';
      }
    ` };
  },
});
const { POST } = await import('../app/api/project-file-analysis/route.ts');
const { calls } = await import('@/lib/openai-server');
const origin = 'https://example.test';
const file = { name:'도면.dwg', size:4000, question:'', mode:'metadata', text:'', images:[], coverage:'' };
function post(overrides, headers = {}) {
  const body = JSON.stringify({ ...file, ...overrides });
  const request = new Request(origin+'/api/project-file-analysis', { method:'POST', headers:{
    origin, 'content-type':'application/json', ...headers,
  }, body });
  request.nextUrl = new URL(request.url);
  return POST(request);
}

test('분석은 같은 출처의 3MB 이내 JSON에만 허용하고 URL이나 외부 이미지 요청은 거부한다', async () => {
  const before = calls.length;
  assert.equal((await post({}, {origin:'https://outside.test'})).status,403);
  assert.equal((await post({}, {'content-type':'text/plain'})).status,415);
  assert.equal((await post({text:'x'.repeat(3 * 1024 * 1024)})).status,413);
  assert.equal((await post({url:'https://outside.test/file'})).status,400);
  assert.equal((await post({name:'안.jpg', mode:'image', images:['https://outside.test/image']})).status,400);
  assert.equal((await post({text:'DWG 본문'})).status,400);
  assert.equal((await post({name:'지침서.pdf',mode:'pdf',text:'가'.repeat(40001)})).status,400);
  assert.equal(calls.length,before);
});

test('지원하지 않는 형식은 파일 정보만 보내고 기기 확인 실패를 전달한다', async () => {
  const response = await post({});
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control'),/no-store/);
  assert.deepEqual(await response.json(),{analysis:'테스트 결과'});
  assert.equal(calls.at(-1).input.length,1);
  assert.equal(JSON.parse(calls.at(-1).input[0].text).mode,'metadata');
  assert.equal((await post({question:'deny'})).status,403);
});

test('문서 발췌, UTF-8 DXF, JPEG 데이터만 입력으로 전달한다', async () => {
  assert.equal((await post({ name:'일정.pdf', mode:'pdf', text:'[2쪽] 제출일' })).status,200);
  assert.match(calls.at(-1).input[0].text,/2쪽/);
  assert.equal((await post({ name:'도면.dxf', mode:'text', text:'SECTION' })).status,200);
  const jpeg = Buffer.from([255,216,255,...Array(24).fill(15),255,217]).toString('base64');
  assert.equal((await post({ name:'표.png', mode:'image', images:[jpeg] })).status,200);
  assert.equal(calls.at(-1).input[1].image_url,'data:image/jpeg;base64,'+jpeg);
});
