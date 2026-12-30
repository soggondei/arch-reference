import { NextRequest } from 'next/server';
import { openAIText, OpenAIError } from '@/lib/openai-server';
import { validPages, validateFindings } from '@/lib/guideline';
import { boundedBytes } from '@/lib/reference-ai';
import { json } from '../_personal';

export const maxDuration=100;
const fields={page:{type:'integer'},quote:{type:'string'},title:{type:'string'},formats:{type:'string'},
  filename:{type:'string'},maxPages:{type:'string'},manual:{type:'string'}};
const schema={name:'submission_guidelines',schema:{
  type:'object',additionalProperties:false,required:['items','warnings'],properties:{
    items:{type:'array',items:{type:'object',additionalProperties:false,properties:fields,required:Object.keys(fields)}},
    warnings:{type:'array',items:{type:'string'}},
  }
}};
const instructions=[
  '당신은 한국 건축 설계공모 지침서의 제출물 검토 담당자다. 다음 JSON의 page는 PDF의 실제 쪽 번호다. 이어지는 이미지는 해당 쪽의 원본이다.',
  '공모 작품 제출 단계의 필수 디지털 파일만 추출한다. 응모 등록, 당선 후 서류, 선택사항, 예시, 종이만 제출하는 자료는 제외한다. 해당 파일이 없으면 items는 빈 배열이다.',
  '한 파일당 1행. page는 제공된 쪽 번호, quote는 해당 제출물과 형식 및 제한이 나온 연속된 원문 250자 이내로 표의 행을 그대로 인용한다. 생략부호, 요약 금지. 개인정보 제외.',
  'title은 제출물명, formats는 명시된 영문 확장자만 대문자로 쓴다. 대체 가능한 여러 형식만 쉼표로 구분하고 별도 제출 파일은 분리한다. 모르는 값은 빈 문자열로 둔다.',
  'filename은 반드시 지켜야 하는 고정 파일명만 확장자까지 적는다. 가변 접수번호·예시는 비워둔다. maxPages는 전 페이지를 포함한 PDF 1개 최대 쪽수가 명시될 때만 숫자 문자열로 적는다.',
  '표지 제외, 규격, 해상도, 매수, 익명성, 용량, 이름 패턴 등 직접 확인할 조건은 근거가 있을 때만 manual에 간결히 쓴다. 조건부 쪽수는 manual에만 쓴다.',
  '불확실하거나 상충하는 기준, 별도 제출 단계와 누락 가능성은 warnings에 쪽과 함께 간단히 적는다. 내용을 추정하지 않는다.',
].join('\n');

export async function POST(req:NextRequest) {
  if(req.headers.get('origin')!==req.nextUrl.origin)return json({error:'LV LAB 화면에서 다시 시도해 주세요.'},403);
  if(req.headers.get('content-type')?.split(';')[0]!=='application/json')return json({error:'JSON 형식이 필요합니다.'},415);
  const limit=3_000_000;
  if(Number(req.headers.get('content-length'))>limit)return json({error:'분석할 범위를 줄여 주세요.'},413);
  try{
    const raw=await boundedBytes(req,limit);
    if(!raw)return json({error:'분석할 범위를 줄여 주세요.'},413);
    const pages=JSON.parse(raw.toString('utf8'))?.pages;
    if(!validPages(pages))return json({error:'지침서의 분석 범위와 쪽수를 확인하세요.'},400);
    const input:Parameters<typeof openAIText>[0]['input']=[];
    for(const {page,text,image} of pages){
      input.push({type:'input_text',text:JSON.stringify({page,text})});
      if(image)input.push({type:'input_image',image_url:'data:image/jpeg;base64,'+image,detail:'high'});
    }
    let receipt;
    const result=await openAIText({instructions,input,schema,maxTokens:7500,signal:req.signal,onComplete:value=>{receipt=value;}});
    try{return json({...validateFindings(JSON.parse(result),pages),receipt});}
    catch{return json({error:'분석 결과를 읽지 못했습니다. 원문을 확인하세요.'},502);}
  }catch(e){
    if(e instanceof OpenAIError)return json({error:e.message},e.status);
    return json({error:'분석 요청을 확인해 주세요.'},400);
  }
}
