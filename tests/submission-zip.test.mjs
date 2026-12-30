import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateRawSync } from 'node:zlib';
import { BlobWriter, ZipWriter, TextReader } from '@zip.js/zip.js/lib/zip-core-native.js';
import { unpackSubmissionZip } from '../lib/submission-zip.ts';

// Minimal ZIP fixtures allow checking legacy Windows filenames and bad directory
// metadata without allocating a large uncompressed document.
function archive(...rows) {
  const records = [], directory = [];
  let offset = 0;
  for (const { name, data = 'sample', flags = 0x800, size, badCrc = false, deflate = false, attributes = 0 } of rows) {
    const filename = Buffer.from(name);
    const bytes = Buffer.from(data);
    const compressed = deflate ? deflateRawSync(bytes) : bytes;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(flags, 6);
    header.writeUInt16LE(deflate ? 8 : 0, 8);
    header.writeUInt32LE(badCrc ? 1 : crc32(bytes), 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(size ?? bytes.length, 22);
    header.writeUInt16LE(filename.length, 26);
    records.push(header, filename, compressed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(0x314, 4);
    header.copy(entry, 6, 4);
    entry.writeUInt32LE(attributes, 38);
    entry.writeUInt32LE(offset, 42);
    directory.push(entry, filename);
    offset += header.length + filename.length + compressed.length;
  }
  const index = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(rows.length, 8);
  end.writeUInt16LE(rows.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return new File([...records, index, end], '작품.zip');
}

test('하위 폴더의 사용자 파일만 추출하며 UTF-8 및 Windows 한글 파일명을 유지한다', async () => {
  const korean = Buffer.concat([Buffer.from([0xbc, 0xb3, 0xb0, 0xe8]), Buffer.from('.dwg')]);
  const files = await unpackSubmissionZip(archive(
    {name:'공모/', data:''},
    {name:'공모/설계설명서.pdf', data:'PDF contents', deflate:true},
    {name:'도판.jpg', flags:0}, {name:korean, flags:0},
  ));
  assert.deepEqual(files.map(f=>f.name), ['설계설명서.pdf', '도판.jpg', '설계.dwg']);
  assert.ok(files.every(f=>f instanceof File));
  assert.equal(await files[0].text(), 'PDF contents');
  assert.equal(files[0].type, 'application/pdf');
});

test('표준 ZIP 작성기의 압축 파일과 ZIP 기반 문서도 처리한다', async () => {
  const writer = new ZipWriter(new BlobWriter(), {useWebWorkers:false});
  await writer.add('도면', null, {directory:true});
  await writer.add('도면/평면도.dwg', new TextReader('drawing'));
  const files = await unpackSubmissionZip(new File([await writer.close()], '제출.zip'));
  assert.equal(await files[0].text(), 'drawing');
  const document = await archive({name:'Contents/section0.xml'}).arrayBuffer();
  const [wrapped] = await unpackSubmissionZip(archive({name:'신청서.hwpx', data:document}));
  assert.equal(wrapped.name,'신청서.hwpx');
  assert.equal(wrapped.size,document.byteLength);
});

test('경로가 잘못된 파일, 링크, 폴더가 달라도 이름이 중복되는 파일은 거부한다', async () => {
  for (const name of ['../경로.pdf','/경로.pdf','C:/a.pdf','a\\b.pdf','a/./b.pdf','a//b.pdf','a:1.pdf','a\u0000.pdf']) {
    await assert.rejects(unpackSubmissionZip(archive({name})));
  }
  await assert.rejects(unpackSubmissionZip(archive({name:'링크',attributes:0xa1ff0000})));
  await assert.rejects(unpackSubmissionZip(archive({name:'도면.pdf'}, {name:'도면.pdf'})));
  await assert.rejects(unpackSubmissionZip(archive({name:'작품/도면.pdf'}, {name:'작품'})));
  await assert.rejects(unpackSubmissionZip(archive({name:'작품/',data:''}, {name:'작품/',data:''})));
  await assert.rejects(unpackSubmissionZip(archive({name:'a/도면.pdf'}, {name:'b/도면.PDF'.normalize('NFD')})), /같은 파일/);
});

test('빈 파일, 암호, 중첩 ZIP, 손상된 데이터와 체크섬 불일치는 점검할 수 없다', async () => {
  await assert.rejects(unpackSubmissionZip(new File([], '빈.zip')), /빈 ZIP/);
  await assert.rejects(unpackSubmissionZip(archive()), /점검할 파일/);
  await assert.rejects(unpackSubmissionZip(archive({name:'비공개.pdf',flags:1})), /암호/);
  await assert.rejects(unpackSubmissionZip(archive({name:'다른.ZIP'})), /압축 파일/);
  const inner = await archive({name:'내부.txt'}).arrayBuffer();
  await assert.rejects(unpackSubmissionZip(archive({name:'파일.dwg', data:inner})), /압축 파일/);
  await assert.rejects(unpackSubmissionZip(new File(['invalid'], '제출.zip')));
  for(const deflate of [false,true]) {
    await assert.rejects(unpackSubmissionZip(archive({name:'정상.pdf'},{name:'오류.dwg',badCrc:true,deflate})));
  }
});

test('항목 수, 원본과 각 파일의 크기, 전체 용량 및 실제 출력 크기를 확인한다', async () => {
  const max = 50 * 1024 * 1024;
  await assert.rejects(unpackSubmissionZip({size:max+1}), /50MB/);
  const rows = Array.from({length:100}, (_,i)=>({name:i+'.pdf'}));
  assert.equal((await unpackSubmissionZip(archive(...rows))).length,100);
  await assert.rejects(unpackSubmissionZip(archive(...rows,{name:'마지막/폴더/',data:''})), /100개/);
  await assert.rejects(unpackSubmissionZip(archive({name:'도판.pdf',size:max+1,deflate:true})), /50MB/);
  await assert.rejects(unpackSubmissionZip(archive(...rows.slice(0,3).map(row=>({...row,size:max,deflate:true})))), /100MB/);
  await assert.rejects(unpackSubmissionZip(archive({name:'크기 오류.pdf',size:2,data:'x'.repeat(65536),deflate:true})));
});
