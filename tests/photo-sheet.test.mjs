import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSheet, readSheet, newSheet, isSheet, isSitePhoto, fileBase, localDay, MAX_SHEET_BYTES } from '../lib/photo-sheet.ts';
import { photoDocument } from '../lib/photo-docx.ts';
import { registerHooks } from 'node:module';
import { load } from 'cheerio';

registerHooks({ resolve(spec, context, next) {
  return next(spec === './photo-docx' && context.parentURL?.endsWith('/lib/photo-hwpx.ts') ? spec + '.ts' : spec, context);
} });
const { photoHwpx } = await import('../lib/photo-hwpx.ts');

const project = 'P01';
const files = ['A','B'].map(id => ({id,projectId:project, name:id+'.jpg',kind:'image',archived:false}));
const tasks = [{id:'T1'}];
const make = () => {
  const sheet = newSheet(project);
  Object.assign(sheet.rows[0], {
    location:'2층', part:'창호', description:'실란트 누락', taskId:'T1',
    before:{fileId:'A',date:'2026-12-21'}, after:{fileId:'B',date:'2026-12-25'},
  });
  return sheet;
};
const print = (value, listing=files) => checkSheet(value,project,listing,tasks,true);

test('사진대지는 같은 프로젝트의 활성 이미지와 크기가 제한된 문서만 선택한다',()=>{
  const draft = {...files[0],kind:'document',name:'점검.lvphoto.json',size:1200};
  assert.equal(isSheet(draft,project),true);
  for (const bad of [{archived:true},{size:MAX_SHEET_BYTES+1},{name:'other.json'},{projectId:'P02'}])
    assert.equal(isSheet({...draft,...bad},project),false);
  assert.equal(isSitePhoto({...files[0],name:'unsafe.svg'},project),false);
  assert.equal(fileBase('점검/현황:*. '),'점검-현황--');
  assert.equal(localDay(Date.parse('2026-12-21T15:00:00Z')),'2026-12-22');
});

test('draft validation strips unexpected fields and rejects malformed or unrelated sheets',()=>{
  const original=make();
  const raw=structuredClone(original);
  raw.url='temporary URL'; raw.rows[0].before.download='temporary URL';
  assert.deepEqual(readSheet(raw,project),original);
  assert.throws(()=>readSheet(raw,'P02'),/프로젝트/);
  assert.throws(()=>readSheet({...raw,format:'other'},project));
  assert.throws(()=>readSheet({...raw,rows:[...raw.rows,...raw.rows]},project));
  raw.rows[0].before.date='2026-02-29';
  assert.throws(()=>readSheet(raw,project));
});

test('draft allows unfinished records, print requires before evidence and explicit dates',()=>{
  const draft=newSheet(project);
  assert.deepEqual(checkSheet(draft,project,files,tasks,false),draft);
  assert.throws(()=>print(draft));
  const row=make();
  row.rows[0].after={fileId:'',date:''};
  assert.deepEqual(print(row),row);
  row.rows[0].before.date='';
  assert.throws(()=>print(row),/촬영일/);
});

test('출력 전 다시 확인한 목록에서 보관·삭제·타 프로젝트·재분류된 파일과 사라진 업무를 거부한다',()=>{
  for (const bad of [{projectId:'P02'},{archived:true},{kind:'document'}])
    assert.throws(()=>print(make(),[files[0],{...files[1],...bad}]),/사진/);
  assert.throws(()=>print(make(),[files[0]]),/사진/);
  assert.throws(()=>checkSheet(make(),project,files,[],true),/업무/);
});

test('before and after photos are distinct and ordered',()=>{
  const record=make();
  record.rows[0].after.date='2026-12-20';
  assert.throws(()=>print(record),/날짜/);
  record.rows[0].after.fileId='A';
  assert.throws(()=>print(record),/중복/);
});

// Read stored ZIP entries to verify DOCX framing and the content actually shared.
async function unpack(doc) {
  const zip = Buffer.from(await doc.arrayBuffer());
  const index = zip.length - 22;
  assert.equal(zip.readUInt32LE(index),0x06054b50);
  const items = new Map();
  let pos=0;
  while(zip.readUInt32LE(pos)===0x04034b50){
    const size=zip.readUInt32LE(pos+18), start=pos+30+zip.readUInt16LE(pos+26);
    items.set(zip.toString('utf8',pos+30,start),zip.subarray(start,start+size));
    pos=start+size;
  }
  assert.equal(pos,zip.readUInt32LE(index+16));
  assert.equal(zip.readUInt32LE(pos),0x02014b50);
  assert.equal(zip.readUInt16LE(index+10),items.size);
  return items;
}

test('DOCX has native tables, embedded photos and escaped Korean captions without internal IDs',async()=>{
  const sheet=make();
  sheet.title='확인 <테스트> & 검토';
  sheet.rows[0].taskId='private-task';
  const image={width:640,height:480,blob:new Blob([new Uint8Array([255,216,255,217])])};
  const images=new Map([['A',image],['B',image]]);
  const doc=await photoDocument({sheet,projectTitle:'예시',images});
  const parts=await unpack(doc);
  const xml=parts.get('word/document.xml').toString();
  assert.match(xml,/확인 &lt;테스트&gt; &amp; 검토/);
  assert.match(xml,/w:tbl/);
  assert.doesNotMatch(xml,/private-task|\.jpg|P01/);
  assert.equal(parts.get('word/media/photo1.jpg').length,4);
  assert.equal(parts.get('word/media/photo2.jpg').length,4);
  images.delete('B');
  await assert.rejects(()=>photoDocument({sheet,projectTitle:'예시',images}),/누락/);
  sheet.rows[0].after={fileId:'',date:''};
  const pending=await unpack(await photoDocument({sheet,projectTitle:'예시',images}));
  assert.match(pending.get('word/document.xml').toString(),/사진 미등록/);
  assert.equal(pending.has('word/media/photo2.jpg'),false);
});

const jpeg = (width, height) => ({width, height, blob:new Blob([new Uint8Array([255,216,255,217])],{type:'image/jpeg'})});
const sample = () => ({
  sheet:make(), projectTitle:'검증 <건물> & 2동',
  images:new Map([['A',jpeg(1200,600)],['B',jpeg(400,800)],['EXTRA',jpeg(500,500)]])
});
const parse = (parts, path='Contents/section0.xml') => load(parts.get(path).toString(),{xml:true});

test('HWPX stores the required mime first and resolves the document, package and image links',async()=>{
  const data=sample();
  const doc=await photoHwpx(data);
  const parts=await unpack(doc);
  assert.equal(doc.type,'application/hwp+zip');
  assert.equal(parts.keys().next().value,'mimetype');
  assert.equal(parts.get('mimetype').toString(),doc.type);
  const container=parse(parts,'META-INF/container.xml');
  for (const f of container('ocf\\:rootfile').toArray()) assert.ok(parts.has(f.attribs['full-path']));
  const manifest=parse(parts,'Contents/content.hpf');
  const items=new Map(manifest('opf\\:item').toArray().map(e=>[e.attribs.id,e.attribs.href]));
  for (const path of items.values()) assert.ok(parts.has(path));
  assert.deepEqual(manifest('opf\\:itemref').toArray().map(e=>e.attribs.idref),['header','section0']);
  const section=parse(parts);
  const refs=section('hc\\:img').toArray().map(e=>e.attribs.binaryItemIDRef);
  assert.equal(refs.length,2);
  assert.equal(parts.size,12);
  assert.deepEqual(refs.map(key=>items.get(key)),['BinData/image1.jpg','BinData/image2.jpg']);
  assert.deepEqual(section('hp\\:pic hp\\:sz').toArray().map(e=>+e.attribs.width/+e.attribs.height),[2,0.5]);
  assert.equal(section('hp\\:secPr').length,1);
  assert.equal(section('hp\\:tbl').length,1);
  assert.equal(section('hp\\:tr').length,5);
  assert.equal(section('hp\\:tc').length,7);
  assert.equal(section('hp\\:cellSpan[colSpan="2"]').length,3);
});

test('HWPX has editable descriptions and dates, escapes XML, and excludes internal data and unused files',async()=>{
  const data=sample();
  data.sheet.title='사진 <표> & 확인\u0000';
  data.sheet.rows[0].taskId='confidential-task';
  data.sheet.rows[0].action='방수 보완 \uD800 <완료>';
  data.sheet.rows[0].before.download='https://private.invalid/signed';
  data.sheet.author='설계팀';
  const parts=await unpack(await photoHwpx(data));
  const section=parse(parts);
  assert.match(section('hp\\:t').text(),/사진 <표> & 확인/);
  assert.match(section('hp\\:t').text(),/검증 <건물> & 2동/);
  assert.match(section('hp\\:tc').text(),/현황\u3000실란트 누락/);
  assert.match(section('hp\\:tc').text(),/조치\u3000방수 보완\s+<완료>/);
  assert.match(section('hp\\:tc').text(),/2026-12-21.*2026-12-25/);
  assert.match(section('hp\\:t').text(),/설계팀/);
  for(const [path,bytes] of parts) if (!path.endsWith('.jpg'))
    assert.doesNotMatch(bytes.toString(),/confidential-task|P01|private\.invalid|EXTRA|\u0000|\uFFFD/);
});

test('HWPX groups two short records, keeps long text, and marks unpaired findings',async()=>{
  const data=sample();
  const row=data.sheet.rows[0];
  row.after={fileId:'',date:''};
  const second={...row,before:{fileId:'B',date:'2026-12-25'}};
  data.sheet.rows.push(second);
  let section=parse(await unpack(await photoHwpx(data)));
  assert.equal(section('hp\\:tbl').length,2);
  assert.equal(section('hp\\:p[pageBreak="1"]').length,0);
  assert.equal(section('hp\\:pic').length,2);
  assert.equal(section('hp\\:t').text().match(/조치 후 사진 미등록/g).length,2);
  second.description='한글메모'.repeat(40);
  section=parse(await unpack(await photoHwpx(data)));
  assert.equal(section('hp\\:p[pageBreak="1"]').length,1);
  assert.ok(section('hp\\:t').text().includes(second.description));
});

test('HWPX export fails instead of silently dropping missing photos',async()=>{
  const data=sample();
  data.images.delete('B');
  await assert.rejects(photoHwpx(data),/누락/);
  data.sheet.rows[0].before.fileId='';
  await assert.rejects(photoHwpx(data),/현황 사진/);
  data.sheet.rows=[];
  await assert.rejects(photoHwpx(data),/기록/);
});
