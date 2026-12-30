// Conservative browser-only fallback. Only suggest file rules, never approve a plan.
type LocalItem = {
  page: number; quote: string; title: string; formats: string;
  filename: string; maxPages: string; manual: string;
};

const names = [
  '설계공모참가신청서', '공모참가신청서', '참가등록신청서', '참가신청서', '작품제출서', '제출서류목록',
  '설계설명서', '작품설명서', '계획설명서', '설계제안서', '설계보고서', '설계개요서', '설계개요',
  '설계도판', '심사도판', '전시도판', '설계패널', '설계판넬', '도판', '패널', '판넬',
  '설계도면', '설계도서', '설계도집', '설계도', '원본도면', '도면원본', 'CAD원본', 'CAD도면', '도면집', '도면',
  '배치도', '평면도', '입면도', '단면도', '조감도', '투시도', '대표이미지', '대표작품이미지',
  '면적산출표', '면적산출서', '면적산정표', '면적표', '추정공사비내역서', '공사비산출서', '공사비내역서',
  '발표자료', '발표파일', '프레젠테이션', '발표용자료', '3D모델', 'BIM모델', '모형사진', '서약서',
  '개인정보수집및이용동의서', '개인정보동의서', '저작권동의서', '작품요약서', '제안서', '설명서',
];
const subject = new RegExp(names.map(name=>name.split('').join(' *')).join('|'), 'i');
const subjects = new RegExp(subject.source,'ig');
const formatPattern = /\b(?:pdf|dxf|dwg|jpg|jpeg|png|tiff?|hwpx?|xlsx?|pptx?|docx?|zip|ifc|skp|rvt|3dm|mp4)\b/gi;
const digital = /파일|디지털|전자\s*문서|온라인\s*제출|업로드|확장자/;
const pageUnit = '(?:페이지|쪽|[pP]\\b|면)';
const pageLimit = new RegExp('(?:최대 *([1-9]\\d{0,4}) *'+pageUnit+
  '|(?<!\\d)(?<!\\d[.,])([1-9]\\d{0,4}) *'+pageUnit+' *(?:이내|이하|까지|초과 *금지))');
const conditional = /제외|별도|미포함|불포함|포함하지|빼고|산입하지|산정하지|본문|양면|단면\s*기준|각각|각\s*\d|파일\s*당/;

// Keep each excerpt continuous on its original PDF page. Join only short table
// continuations, not a following requirement or an unrelated paragraph.
function* excerpts(text: string) {
  const lines = text.split(/\r?\n/).map(s=>s.replace(/\s+/gu,' ').trim()).filter(Boolean);
  for(let i=0;i<lines.length;i++) {
    let line=lines[i];
    if(line.length>220 || !subject.test(line)) continue;
    for(let n=0;n<3 && i+1<lines.length;n++) {
      const next=lines[i+1];
      if(line.length+next.length>179 || (subject.test(next) && !/^파일\s*명/.test(next))) break;
      if(!/^(?:[(:|·•-] *)?(?:[A-Z]{2,6}\b|A[0-5]\b|\d{1,4} *(?:쪽|페이지|면|부|[mM][bB])|최대|표지|목차|파일\s*명|파일\s*형식|규격|용량|제외|본문)/.test(next)
        && !/^[([]?(?:pdf|dwg|png|jpg|xlsx)\b/i.test(next)) break;
      line+=' '+next;
      i++;
    }
    // Handles a compact list such as "설계설명서 PDF 10쪽 이내, 설계도판 JPG".
    const chunks=line.split(/([,;•]| 및 | 그리고 |와 |과 )/);
    let row=chunks[0];
    for(let k=1;k<chunks.length;k+=2) {
      const tail=chunks[k+1];
      if(subject.test(row) && row.match(formatPattern) && subject.test(tail)
        && !/^\s*파일\s*명|\.([A-Za-z0-9]{2,5})\b/.test(tail)) {
        yield row.trim();
        row=tail;
      } else row+=chunks[k]+tail;
    }
    yield row.trim();
  }
}

function fixedFilename(quote:string, format:string) {
  if(/예시|예제|예\s*[:：)]|예를|접수\s*번호|등록\s*번호|업체\s*명|작품\s*번호|공모\s*번호|참가\s*번호|고유\s*번호/i.test(quote)) return '';
  const name=quote.match(/파일\s*명(?:\s*(?:은|을|[:：=])\s*|\s+)["'“‘「]?([가-힣a-z0-9_-][가-힣a-z0-9_.-]{0,95}\.[a-z0-9]{2,5})\b/i)?.[1];
  return name?.toUpperCase().endsWith('.'+format) ? name : '';
}

function limits(quote:string,format:string) {
  const manual:string[]=[];
  const match=quote.match(pageLimit);
  let maxPages='';
  if(format==='PDF' && match && !conditional.test(quote)
    && (quote.match(/\d+\s*(?:쪽|페이지|면|[pP]\b)/g)??[]).length===1) maxPages=match[1]??match[2];
  else if(/\d+\s*(?:쪽|페이지|면|[pP]\b)/.test(quote)) manual.push('쪽수와 산정 범위 확인');
  if(/파일\s*명/.test(quote) && !fixedFilename(quote,format)) manual.push('파일명 작성 방식 확인');
  if(/\d\s*(?:[kmg]b|메가|dpi)\b/i.test(quote)) manual.push('용량·해상도 확인');
  if(/\bA[0-5]\b|가로형|세로형|규격/i.test(quote)) manual.push('규격·방향 확인');
  if(/익명|식별|표기\s*금지/.test(quote)) manual.push('익명성 확인');
  return {maxPages,manual:manual.join(' · ')};
}

export function extractGuidelineLocally(pages:{page:number;text:string}[]) {
  const items:LocalItem[]=[];
  const warnings=new Set<string>();
  const seen=new Set<string>();
  for(const {page,text} of pages) {
    for(const quote of excerpts(text)) {
      if(!quote || quote.length>180 || /예시|제출\s*(?:제외|금지|불가|불필요|하지|안\s*함)|해당자|선택\s*제출|선택\s*사항|선택적|필요\s*시|참고용|권장|다운로드|제공\s*자료|제공한다|배포|마감일|허용되지|허용하지|불허|불가|미제출/.test(quote)) continue;
      const title=quote.match(subject)?.[0].replaceAll(' ','');
      if(!title) continue;
      // Several subjects in one clause can denote one combined file, two
      // independent files or an index of contents. Do not guess its structure.
      const namesInClause=quote.split(/파일\s*명/)[0].match(subjects);
      if(namesInClause && namesInClause.length>1) {
        if(quote.match(formatPattern)) warnings.add(page+'쪽 · 여러 제출물이 함께 적혀 있습니다. 파일 구성을 확인해 주세요.');
        continue;
      }
      const formats=[...new Set((quote.match(formatPattern)??[]).map(f=>f.toUpperCase()))];
      if(!formats.length && !(digital.test(quote) && /제출|업로드|작성|등록/.test(quote))) continue;
      if(/(?:인쇄|출력|제본)물/.test(quote) && !digital.test(quote)) continue;
      const choice=/또는|혹은|택\s*[일1]|중\s*(?:하나|1개)|\bor\b/i.test(quote);
      const both=/각각|모두|동시|둘\s*다|및|[+&]|각\s*1\s*(?:부|개)/.test(quote);
      if(formats.length>1 && choice===both) {
        warnings.add(page+'쪽 · '+title+'의 파일 형식이 여러 개입니다. 택일인지 모두 필요한지 확인해 주세요.');
        continue;
      }
      if(!formats.length) warnings.add(page+'쪽 · '+title+'의 허용 형식을 입력해 주세요.');
      const variants=formats.length>1 && !choice ? formats : [formats.join(', ')];
      for(const format of variants) {
        const rule={
          title:variants.length>1 ? title+' '+format : title,
          formats:format,filename:fixedFilename(quote,format),...limits(quote,format),
        };
        const key=JSON.stringify(rule);
        if(seen.has(key)) continue;
        if(items.length>=80) {
          warnings.add('추출한 항목이 80개를 넘었습니다. 나머지 항목은 직접 확인해 주세요.');
          return {items,warnings:[...warnings]};
        }
        seen.add(key);
        items.push({page,quote,...rule});
      }
    }
  }
  return {items,warnings:[...warnings]};
}
