import type { PhotoOutput, PhotoImage } from './photo-render';

// ZIP store format. JPEG assets are already compressed. Entry names are internal ASCII constants.
export function photoArchive(parts: Map<string, string | Uint8Array>) {
  const encoder = new TextEncoder();
  const crcTable = Uint32Array.from({length: 256}, (_, initial) => {
    let x = initial;
    for (let i = 0; i < 8; i++) x = (x >>> 1) ^ ((x & 1) ? 0xedb88320 : 0);
    return x >>> 0;
  });
  const entries: Uint8Array[] = [], index: Uint8Array[] = [];
  let offset = 0, indexSize = 0;
  for (const [key, data] of parts) {
    const name = encoder.encode(key);
    const body = typeof data === 'string' ? encoder.encode(data) : data;
    let crc = 0xffffffff;
    for (const byte of body) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
    const local = new Uint8Array(30 + name.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(12, 33, true);
    l.setUint32(14, crc ^ 0xffffffff, true);
    l.setUint32(18, body.length, true); l.setUint32(22, body.length, true);
    l.setUint16(26, name.length, true); local.set(name, 30);
    entries.push(local, body);
    const directory = new Uint8Array(46 + name.length);
    const d = new DataView(directory.buffer);
    d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true);
    directory.set(local.subarray(4, 30), 6); d.setUint32(42, offset, true); directory.set(name, 46);
    index.push(directory); offset += local.length + body.length; indexSize += directory.length;
  }
  if (parts.size > 65535 || offset + indexSize > 0xffffffff) throw new Error('문서 용량이 큽니다. 사진대지를 나눠 주세요.');
  const archive = new Uint8Array(offset + indexSize + 22);
  let pos = 0;
  for (const chunk of [...entries, ...index]) { archive.set(chunk, pos); pos += chunk.length; }
  const end = new DataView(archive.buffer, pos);
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, parts.size, true); end.setUint16(10, parts.size, true);
  end.setUint32(12, indexSize, true); end.setUint32(16, offset, true);
  return archive;
}

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/';
const relations = (s: string) => xml + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + s + '</Relationships>';

function paragraph(text: string, size: number, bold = false, center = false, newPage = false) {
  const value = text.trim().replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu, '')
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  return '<w:p><w:pPr>' + (newPage ? '<w:pageBreakBefore/>' : '') + '<w:spacing w:before="40" w:after="50"/>' +
    (center ? '<w:jc w:val="center"/>' : '') + '</w:pPr><w:r><w:rPr><w:rFonts w:eastAsia="맑은 고딕"/>' +
    (bold ? '<w:b/>' : '') + '<w:color w:val="' + (bold ? '19584B' : '152F2D') + '"/><w:sz w:val="' + size +
    '"/></w:rPr><w:t>' + value + '</w:t></w:r></w:p>';
}

function picture(image: PhotoImage, id: number) {
  const ratio = Math.min(3050000 / image.width, 2200000 / image.height);
  const size = 'cx="' + Math.round(image.width * ratio) + '" cy="' + Math.round(image.height * ratio) + '"';
  return '<w:p><w:pPr><w:spacing w:before="40" w:after="0"/><w:jc w:val="center"/></w:pPr>' +
    '<w:r><w:drawing><wp:inline><wp:extent ' + size + '/><wp:docPr id="' + id + '" name="Photo ' + id + '"/>' +
    '<a:graphic><a:graphicData uri="' + drawing + 'picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="' + id +
    '" name="Photo ' + id + '"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="p' + id +
    '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ' + size +
    '/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>' +
    '</wp:inline></w:drawing></w:r></w:p>';
}

export async function photoDocument({ sheet, projectTitle, images }: PhotoOutput) {
  const files = new Map<string, string | Uint8Array>();
  files.set('[Content_Types].xml', xml + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  files.set('_rels/.rels', relations('<Relationship Id="r1" Type="' + rel + '/officeDocument" Target="word/document.xml"/>'));
  const borders = ['top','left','bottom','right','insideV'].map(side =>
    '<w:' + side + ' w:val="single" w:sz="5" w:color="BCCAC5"/>').join('');
  let relationships = '', body = '', count = 0;
  for (const [i, row] of sheet.rows.entries()) {
    if (i % 2 === 0) {
      body += paragraph(sheet.title, 32, true, false, i > 0) +
        paragraph(projectTitle + (sheet.author.trim() ? '　·　작성 ' + sheet.author : ''), 20);
    }
    body += paragraph(String(i + 1).padStart(2, '0') + '　' + row.location + '  ·  ' + row.part, 22, true);
    body += '<w:tbl><w:tblPr><w:tblW w:w="10200" w:type="dxa"/><w:tblBorders>' + borders +
      '</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="5100"/><w:gridCol w:w="5100"/></w:tblGrid>' +
      '<w:tr><w:trPr><w:cantSplit/></w:trPr>';
    for (const phase of ['before', 'after'] as const) {
      const cell = row[phase];
      body += '<w:tc><w:tcPr><w:tcW w:w="5100" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>';
      if (cell.fileId) {
        const image = images.get(cell.fileId);
        if (!image) throw new Error('문서에 넣을 사진이 누락되었습니다.');
        const id = ++count, path = 'media/photo' + id + '.jpg';
        files.set('word/' + path, new Uint8Array(await image.blob.arrayBuffer()));
        relationships += '<Relationship Id="p' + id + '" Type="' + rel + '/image" Target="' + path + '"/>';
        body += picture(image, id) + paragraph((phase === 'before' ? '현황 · 조치 전' : '조치 후') + '　' + cell.date, 18, true, true);
      } else body += paragraph('조치 후 사진 미등록', 18, false, true);
      body += '</w:tc>';
    }
    body += '</w:tr></w:tbl>' + paragraph('현황　' + row.description, 19) + paragraph('조치　' + (row.action.trim() || '미기재'), 19);
  }
  files.set('word/_rels/document.xml.rels', relations(relationships));
  files.set('word/document.xml', xml + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="' + rel + '" xmlns:wp="' + drawing + 'wordprocessingDrawing" xmlns:a="' + drawing + 'main" xmlns:pic="' +
    drawing + 'picture"><w:body>' + body + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="794" w:right="794" w:bottom="794" w:left="794" w:header="360" w:footer="360" w:gutter="0"/>' +
    '</w:sectPr></w:body></w:document>');
  return new Blob([photoArchive(files)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
