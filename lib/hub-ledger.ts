// 국토교통부 건축HUB 건축물대장정보 https://www.data.go.kr/data/15134735/openapi.do
export const hubKinds = ['표제부', '층별개요', '오수정화시설'] as const;
export type HubKind = typeof hubKinds[number];
export type HubRow = {
  kind: HubKind;
  group: string;
  location: string;
  content: string;
};
export type HubResult = { rows: HubRow[]; total: number; page: number };
export const maxLedgerBytes = 2 * 1024 * 1024;

type Fields = Record<string, unknown>;
function object(x: unknown): Fields {
  return x && typeof x === 'object' && !Array.isArray(x) ? x as Fields : {};
}
function text(x: unknown) {
  return typeof x === 'string' || typeof x === 'number' ?
    String(x).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 180) : '';
}
function parseRow(raw: unknown): HubRow {
  const r = object(raw);
  const read = (key: string) => text(r[key]);
  const amount = (key: string, unit: string) => {
    const v = read(key);
    return /^\d+(\.\d+)?$/.test(v) && Number(v) > 0 ? v + unit : '';
  };
  const place = read('platPlc') || read('newPlatPlc');
  const building = [read('bldNm'), read('dongNm')].filter(Boolean).join(' ');
  const pk = read('mgmBldrgstPk');
  const location = [place, building, pk && '대장 ' + pk].filter(Boolean).join(' / ');
  const purpose = [read('mainPurpsCdNm'), read('etcPurps')].filter(Boolean).join(' · ') || '용도 미확인';
  const join = (values: string[]) => values.filter(Boolean).join(' / ');
  let kind: HubKind;
  let content: string;
  if ('capaPsper' in r || 'capaLube' in r || 'modeCdNm' in r) {
    kind = '오수정화시설';
    const capacity = join([amount('capaPsper', '인용'), amount('capaLube', '㎥')]);
    content = join([read('modeCdNm') || read('etcMode') || '형식 미확인', capacity || '용량 미확인',
      read('unitGbCdNm') && '대장 단위 ' + read('unitGbCdNm')]);
  } else if ('flrNo' in r || 'flrNoNm' in r || 'flrGbCdNm' in r) {
    kind = '층별개요';
    const floor = read('flrNoNm') || (read('flrNo') ? read('flrNo') + '층' : '층 미확인');
    content = join([read('flrGbCdNm'), floor, purpose, amount('area','㎡') || '면적 미확인']);
  } else if ('totArea' in r || 'archArea' in r || 'platArea' in r) {
    kind = '표제부';
    content = join([purpose, '대지 ' + (amount('platArea','㎡') || '미확인'),
      '건축 ' + (amount('archArea','㎡') || '미확인'), '연면적 ' + (amount('totArea','㎡') || '미확인')]);
  } else throw new Error('지원하는 건축물대장 항목을 찾지 못했습니다.');
  return {
    kind, location: location || '동·소재지 미확인', group: JSON.stringify([kind, location]),
    content: join([content, /^\d{8}$/.test(read('crtnDay')) ? '생성 ' + read('crtnDay') : '']),
  };
}

export function parseHubResponse(data: unknown): HubResult {
  const root = object(data);
  const response = object(root.response ?? root);
  const header = object(response.header);
  const code = text(header.resultCode);
  if (code && !['0', '00', '000', '0000'].includes(code))
    throw new Error('건축HUB의 정상 응답이 아닙니다. 조회 조건과 이용 승인을 확인하세요.');
  const body = object(response.body ?? response);
  const items = object(body.items).item ?? body.items ?? body.item ?? data;
  const list = Array.isArray(items) ? items :
    (items === '' || items == null || (!Object.keys(object(items)).length && Number(body.totalCount) === 0)) ? [] : [items];
  if (list.length > 1000) throw new Error('한 번에 1,000행 이하로 나눠 불러오세요.');
  const total = Number(body.totalCount ?? list.length), page = Number(body.pageNo ?? 1);
  if (!Number.isSafeInteger(total) || total < list.length || !Number.isSafeInteger(page) || page < 1)
    throw new Error('대장 건수와 쪽 번호를 확인하세요.');
  return { rows: list.map(parseRow), total, page };
}

export function parseHubFile(input: string): HubResult {
  const src = input.trim();
  if (!src || src.length > maxLedgerBytes) throw new Error('2MB 이하의 대장 파일을 선택하세요.');
  if (!src.startsWith('<')) {
    let json: unknown;
    try { json = JSON.parse(src); }
    catch { throw new Error('건축HUB JSON 응답 형식을 확인하세요.'); }
    return parseHubResponse(json);
  }
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(src)) throw new Error('외부 참조가 있는 XML은 읽지 않습니다.');
  const doc = new DOMParser().parseFromString(src, 'application/xml');
  if (doc.querySelector('parsererror') || !['response', 'body', 'items'].includes(doc.documentElement.localName))
    throw new Error('건축HUB XML 응답 형식을 확인하세요.');
  const list = Array.from(doc.getElementsByTagNameNS('*', 'item'));
  const field = (name: string) => doc.getElementsByTagNameNS('*', name)[0]?.textContent ?? undefined;
  if (!list.length && field('totalCount') === undefined) throw new Error('조회 항목이 없습니다.');
  return parseHubResponse({
    header: { resultCode: field('resultCode') },
    body: { pageNo: field('pageNo'), totalCount: field('totalCount'),
      items: list.map(entry => Object.fromEntries(Array.from(entry.children, v => [v.localName, v.textContent]))) },
  });
}

export function hubCheckKey(kind: HubKind) {
  return kind === '오수정화시설' ? 'use-check-comfort' : 'use-check-item0';
}
export function appendHubRows(previous: string, rows: HubRow[], source: string, date: string) {
  if (!rows.length || rows.some(r => r.group !== rows[0].group)) throw new Error('같은 대장의 항목을 선택하세요.');
  const block = [date + ' · ' + source + ' / ' + rows[0].kind, rows[0].location,
    ...rows.map(r => '• ' + r.content)].join('\n');
  if (previous.includes(block)) throw new Error('같은 자료가 이미 메모에 있습니다.');
  const next = [previous, block].filter(Boolean).join('\n\n');
  if (next.length > 2000) throw new Error('메모가 2,000자를 넘습니다. 선택한 행을 줄이거나 기존 근거를 정리하세요.');
  return next;
}

// Inputs are limited to a single plot. The caller adds the service key server-side.
export function hubQuery(input: Fields) {
  const { sigunguCd, bjdongCd, platGbCd, bun, ji, pageNo, kind } = input;
  if (typeof sigunguCd !== 'string' || !/^\d{5}$/.test(sigunguCd) ||
    typeof bjdongCd !== 'string' || !/^\d{5}$/.test(bjdongCd) ||
    typeof platGbCd !== 'string' || !/^[012]$/.test(platGbCd) ||
    typeof bun !== 'string' || !/^\d{1,4}$/.test(bun) || !Number(bun) ||
    typeof ji !== 'string' || !/^\d{1,4}$/.test(ji) ||
    typeof pageNo !== 'string' || !/^[1-9]\d{0,2}$/.test(pageNo) ||
    typeof kind !== 'string' || !hubKinds.some(k => k === kind)) return null;
  const operation = kind === '표제부' ? 'getBrTitleInfo' : kind === '층별개요' ? 'getBrFlrOulnInfo' : 'getBrWclfInfo';
  return { operation, params: { sigunguCd, bjdongCd, platGbCd, bun: bun.padStart(4, '0'),
    ji: ji.padStart(4, '0'), pageNo, numOfRows: '100', _type: 'json' } };
}
