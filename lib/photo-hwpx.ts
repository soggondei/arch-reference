import { photoArchive } from './photo-docx';
import type { PhotoImage, PhotoOutput } from './photo-render';
import type { SiteFinding } from './photo-sheet';

// OWPML / HWPX. All dimensions use 1/7200 inch. Keep the package self-contained.
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ns = 'http://www.hancom.co.kr/hwpml/2011/';
const namespaces = ' xmlns:hc="' + ns + 'core" xmlns:hp="' + ns + 'paragraph"';
const mime = 'application/hwp+zip';
const width = 51000;
const languages = ['hangul', 'latin', 'hanja', 'japanese', 'other', 'symbol', 'user'];
const clean = (v: string) => v.replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu, '').trim();
const escapeXml = (v: string) => clean(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const two = (n: number) => String(n).padStart(2, '0');

function border(id: number, fill: string) {
  const edges = ['left', 'right', 'top', 'bottom'].map(side =>
    '<hh:' + side + 'Border type="' + (id === 1 ? 'NONE' : 'SOLID') + '" width="0.12 mm" color="#B6CAC6"/>').join('');
  return '<hh:borderFill id="' + id + '" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0">' +
    '<hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>' +
    edges + '<hh:diagonal type="SOLID" width="0.1 mm" color="#000000"/>' +
    (fill ? '<hc:fillBrush><hc:winBrush faceColor="' + fill + '" hatchColor="#000000" alpha="0"/></hc:fillBrush>' : '') +
    '</hh:borderFill>';
}

const fonts = [
  [1000, '#1C3331', false], // body
  [1750, '#154E47', true],  // page title
  [1080, '#FFFFFF', true],  // location
  [960, '#154E47', true],   // labels
  [920, '#536C6A', false],  // secondary
  [300, '#FFFFFF', false],  // object containers
] as const;

function font([size, color, bold]: typeof fonts[number], id: number) {
  const all = (name: string, n: number) => '<hh:' + name +
    languages.map(lang => ' ' + lang + '="' + n + '"').join('') + '/>';
  return '<hh:charPr id="' + id + '" height="' + size + '" textColor="' + color +
    '" shadeColor="none" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="1">' +
    all('fontRef', 0) + all('ratio', 100) + all('spacing', 0) + all('relSz', 100) + all('offset', 0) +
    (bold ? '<hh:bold/>' : '') + '<hh:underline type="NONE" shape="SOLID" color="#000000"/>' +
    '<hh:strikeout shape="NONE" color="#000000"/><hh:outline type="NONE"/>' +
    '<hh:shadow type="NONE" color="#C0C0C0" offsetX="10" offsetY="10"/></hh:charPr>';
}

function paraStyle(align: string, id: number) {
  return '<hh:paraPr id="' + id + '" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="0" suppressLineNumbers="0" checked="0">' +
    '<hh:align horizontal="' + align + '" vertical="BASELINE"/><hh:heading type="NONE" idRef="0" level="0"/>' +
    '<hh:breakSetting breakLatinWord="BREAK_WORD" breakNonLatinWord="BREAK_WORD" widowOrphan="0" keepWithNext="0" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/>' +
    '<hh:autoSpacing eAsianEng="0" eAsianNum="0"/><hh:margin>' +
    ['intent','left','right','prev','next'].map(key => '<hc:' + key + ' value="0" unit="HWPUNIT"/>').join('') +
    '</hh:margin><hh:lineSpacing type="PERCENT" value="' + (id === 2 ? 100 : 135) + '" unit="HWPUNIT"/>' +
    '<hh:border borderFillIDRef="1" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" connect="0" ignoreMargin="0"/></hh:paraPr>';
}

function header() {
  const faces = languages.map(lang => '<hh:fontface lang="' + lang.toUpperCase() +
    '" fontCnt="1"><hh:font id="0" face="맑은 고딕" type="TTF" isEmbedded="0"/></hh:fontface>').join('');
  return xml + '<hh:head xmlns:hh="' + ns + 'head"' + namespaces + ' version="1.4" secCnt="1">' +
    '<hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/><hh:refList>' +
    '<hh:fontfaces itemCnt="7">' + faces + '</hh:fontfaces>' +
    '<hh:borderFills itemCnt="4">' + border(1,'') + border(2,'#FFFFFF') + border(3,'#19584F') + border(4,'#EDF5F3') + '</hh:borderFills>' +
    '<hh:charProperties itemCnt="' + fonts.length + '">' + fonts.map(font).join('') + '</hh:charProperties>' +
    '<hh:tabProperties itemCnt="1"><hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/></hh:tabProperties>' +
    '<hh:paraProperties itemCnt="3">' + ['LEFT', 'CENTER', 'CENTER'].map(paraStyle).join('') + '</hh:paraProperties>' +
    '<hh:styles itemCnt="1"><hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/></hh:styles>' +
    '</hh:refList><hh:compatibleDocument targetProgram="HWP201X"><hh:layoutCompatibility/></hh:compatibleDocument></hh:head>';
}

const sectionSetup = '<hp:run charPrIDRef="0"><hp:secPr id="" textDirection="HORIZONTAL" spaceColumns="1134" tabStop="8000" outlineShapeIDRef="0" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0">' +
  '<hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/><hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/>' +
  '<hp:visibility hideFirstHeader="0" hideFirstFooter="0" hideFirstMasterPage="0" border="SHOW_ALL" fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="0"/>' +
  '<hp:pagePr landscape="WIDELY" width="59528" height="84188" gutterType="LEFT_ONLY">' +
  '<hp:margin header="1200" footer="1200" gutter="0" left="4200" right="4200" top="3900" bottom="3900"/></hp:pagePr>' +
  '</hp:secPr><hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl></hp:run>';

const run = (text: string, style = 0, gap = false) => '<hp:run charPrIDRef="' + style + '"><hp:t>' +
  escapeXml(text) + (gap ? '&#x3000;' : '') + '</hp:t></hp:run>';
const object = (value: string) => '<hp:run charPrIDRef="5">' + value + '<hp:t/></hp:run>';
const zeroMargin = ' left="0" right="0" top="0" bottom="0"/>';
function position(w: number, h: number) {
  return '<hp:sz width="' + w + '" widthRelTo="ABSOLUTE" height="' + h + '" heightRelTo="ABSOLUTE" protect="0"/>' +
    '<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>' +
    '<hp:outMargin' + zeroMargin;
}

function picture(image: PhotoImage, id: number, label: string) {
  const scale = Math.min(23900 / image.width, 16700 / image.height);
  const w = Math.max(1, Math.round(scale * image.width)), h = Math.max(1, Math.round(scale * image.height));
  const size = ' width="' + w + '" height="' + h + '"/>';
  const matrices = ['trans','sca','rot'].map(key => '<hc:' + key + 'Matrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/>').join('');
  return '<hp:pic id="' + (200000 + id) + '" zOrder="' + id +
    '" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" instid="' + (500000 + id) + '" reverse="0">' +
    '<hp:offset x="0" y="0"/><hp:orgSz' + size + '<hp:curSz' + size + '<hp:flip horizontal="0" vertical="0"/>' +
    '<hp:rotationInfo angle="0" centerX="' + Math.round(w/2) + '" centerY="' + Math.round(h/2) + '" rotateimage="1"/>' +
    '<hp:renderingInfo>' + matrices + '</hp:renderingInfo>' +
    '<hc:img binaryItemIDRef="image' + id + '" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/>' +
    '<hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="' + w + '" y="0"/><hc:pt2 x="' + w + '" y="' + h + '"/><hc:pt3 x="0" y="' + h + '"/></hp:imgRect>' +
    '<hp:imgClip left="0" right="0" top="0" bottom="0"/><hp:inMargin' + zeroMargin + '<hp:imgDim dimwidth="0" dimheight="0"/><hp:effects/>' +
    position(w,h) + '<hp:shapeComment>' + escapeXml(label) + '</hp:shapeComment></hp:pic>';
}

type TableRow = { cells: string[]; border: number; height: number };

function table(rows: TableRow[], id: number) {
  const margin = ' left="560" right="560" top="310" bottom="310"/>';
  const height = rows.reduce((h, r) => h + r.height, 0);
  const grid = rows.map(({cells, border, height}, line) => {
    const span = 2 / cells.length;
    return '<hp:tr>' + cells.map((content, col) =>
      '<hp:tc name="" header="0" hasMargin="1" protect="0" editable="0" dirty="0" borderFillIDRef="' + border + '">' +
      '<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">' +
      content + '</hp:subList><hp:cellAddr colAddr="' + col + '" rowAddr="' + line + '"/>' +
      '<hp:cellSpan colSpan="' + span + '" rowSpan="1"/><hp:cellSz width="' + width / cells.length + '" height="' + height + '"/>' +
      '<hp:cellMargin' + margin + '</hp:tc>').join('') + '</hp:tr>';
  }).join('');
  return '<hp:tbl id="' + (100000 + id) + '" zOrder="' + id +
    '" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" ' +
    'pageBreak="NONE" repeatHeader="0" rowCnt="' + rows.length + '" colCnt="2" cellSpacing="0" borderFillIDRef="2" noAdjust="0">' +
    position(width, height) + '<hp:inMargin' + margin + grid + '</hp:tbl>';
}

// Reserve extra space for long Korean captions instead of truncating or shrinking them.
function pages({sheet, projectTitle}: PhotoOutput) {
  const groups: SiteFinding[][] = [];
  const longHeading = clean(sheet.title).length > 25 || clean(projectTitle + sheet.author).length > 40;
  const compact = (r: SiteFinding) => !longHeading && clean(r.location + r.part).length <= 35 &&
    clean(r.description).length <= 66 && clean(r.action).length <= 66;
  for (const row of sheet.rows) {
    const last = groups.at(-1);
    if (last?.length === 1 && compact(last[0]) && compact(row)) last.push(row);
    else groups.push([row]);
  }
  return groups;
}

function packageInfo(title: string, manifest: string) {
  return xml + '<opf:package xmlns:opf="http://www.idpf.org/2007/opf/" version="" unique-identifier="" id="">' +
    '<opf:metadata><opf:title>' + escapeXml(title) + '</opf:title><opf:language>ko</opf:language></opf:metadata>' +
    '<opf:manifest><opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>' + manifest +
    '<opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/>' +
    '<opf:item id="settings" href="settings.xml" media-type="application/xml"/></opf:manifest>' +
    '<opf:spine><opf:itemref idref="header" linear="yes"/><opf:itemref idref="section0" linear="yes"/></opf:spine></opf:package>';
}

function containerInfo() {
  const meta = 'http://www.hancom.co.kr/hwpml/2016/meta/pkg#';
  return xml + '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:pkg="' + meta + '">' +
    '<rdf:Description rdf:about=""><rdf:type rdf:resource="' + meta + 'Document"/>' +
    '<pkg:hasPart rdf:resource="Contents/header.xml"/><pkg:hasPart rdf:resource="Contents/section0.xml"/></rdf:Description>' +
    '<rdf:Description rdf:about="Contents/header.xml"><rdf:type rdf:resource="' + meta + 'HeaderFile"/></rdf:Description>' +
    '<rdf:Description rdf:about="Contents/section0.xml"><rdf:type rdf:resource="' + meta + 'SectionFile"/></rdf:Description></rdf:RDF>';
}

export async function photoHwpx(data: PhotoOutput) {
  const { sheet, projectTitle, images } = data;
  const files = new Map<string, string | Uint8Array>();
  files.set('mimetype', mime);
  files.set('version.xml', xml + '<hv:HCFVersion xmlns:hv="' + ns + 'version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="0" buildNumber="0" os="1" xmlVersion="1.4" application="LV LAB" appVersion="1.0"/>');
  files.set('Contents/header.xml', header());
  let paragraphId = 0, recordNo = 0, imageNo = 0, manifest = '';
  const paragraph = (runs: string, style = 0, newPage = false) => '<hp:p id="' + (++paragraphId) +
    '" paraPrIDRef="' + style + '" styleIDRef="0" pageBreak="' + Number(newPage) + '" columnBreak="0" merged="0">' + runs + '</hp:p>';
  const groups = pages(data);
  if (!groups.length) throw new Error('출력할 현장 기록이 없습니다.');
  const preview = [sheet.title, projectTitle];
  let body = xml + '<hs:sec xmlns:hs="' + ns + 'section"' + namespaces + '>';
  for (const [index, findings] of groups.entries()) {
    body += paragraph((index === 0 ? sectionSetup : '') +
      run('LV LAB  ·  ' + two(index + 1) + ' / ' + two(groups.length), 3), 0, index > 0);
    body += paragraph(run(sheet.title, 1));
    body += paragraph(run(projectTitle + (sheet.author.trim() ? '　·　작성  ' + sheet.author : ''), 4));
    for (const row of findings) {
      const title = two(++recordNo) + '　' + row.location + '　·　' + row.part;
      const labels: string[] = [], pictures: string[] = [];
      preview.push(title);
      for (const phase of ['before','after'] as const) {
        const cell = row[phase];
        const label = phase === 'before' ? '현황 · 조치 전' : '조치 후';
        if (!cell.fileId) {
          if (phase === 'before') throw new Error('현황 사진이 누락되었습니다.');
          labels.push(paragraph(run(label,3),1));
          pictures.push(paragraph(run('조치 후 사진 미등록',4),1));
          continue;
        }
        const image = images.get(cell.fileId);
        if (!image || !(image.width > 0 && image.height > 0 && image.blob.size > 0)) {
          throw new Error('문서에 넣을 사진이 누락되었습니다.');
        }
        const id = 'image' + (++imageNo);
        const filename = 'BinData/' + id + '.jpg';
        files.set(filename, new Uint8Array(await image.blob.arrayBuffer()));
        manifest += '<opf:item id="' + id + '" href="' + filename + '" media-type="image/jpeg" isEmbeded="1"/>';
        labels.push(paragraph(run(label + '　' + cell.date,3),1));
        pictures.push(paragraph(object(picture(image, imageNo, label)),2));
      }
      const rows = [
        { cells: [paragraph(run(title,2))], border: 3, height: 2550 },
        { cells: labels, border: 4, height: 2250 },
        { cells: pictures, border: 2, height: 17800 },
        { cells: [paragraph(run('현황',3,true) + run(row.description))], border: 2, height: 2250 },
        { cells: [paragraph(run('조치',3,true) + run(row.action.trim() || '미기재'))], border: 2, height: 2250 },
      ];
      body += paragraph(run('', 4)) + paragraph(object(table(rows,recordNo)), 2);
    }
  }
  files.set('Contents/section0.xml', body + '</hs:sec>');
  files.set('Contents/content.hpf', packageInfo(sheet.title, manifest));
  files.set('settings.xml', xml + '<ha:HWPApplicationSetting xmlns:ha="' + ns + 'app"><ha:CaretPosition listIDRef="0" paraIDRef="0" pos="0"/></ha:HWPApplicationSetting>');
  files.set('Preview/PrvText.txt', preview.map(clean).join('\r\n'));
  files.set('META-INF/container.xml', xml + '<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container"><ocf:rootfiles>' +
    '<ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/>' +
    '<ocf:rootfile full-path="Preview/PrvText.txt" media-type="text/plain"/>' +
    '<ocf:rootfile full-path="META-INF/container.rdf" media-type="application/rdf+xml"/></ocf:rootfiles></ocf:container>');
  files.set('META-INF/container.rdf', containerInfo());
  files.set('META-INF/manifest.xml', xml + '<odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>');
  return new Blob([photoArchive(files)], { type: mime });
}
