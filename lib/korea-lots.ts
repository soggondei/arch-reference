// 현존 법정동코드 · 행정안전부 행정표준코드관리시스템
// https://www.code.go.kr/stdcode/regCodeL.do
// An exact district and a syntactically valid lot identify a PNU candidate.
// Only a matching land/building record establishes that a parcel exists.
export type Lot = {
  address: string;
  pnu: string;
  sigunguCd: string;
  bjdongCd: string;
  platGbCd: '0' | '1';
  bun: string;
  ji: string;
};

const provinceAliases: Record<string, string[]> = {
  서울특별시: ['서울', '서울시'], 부산광역시: ['부산', '부산시'], 대구광역시: ['대구', '대구시'],
  인천광역시: ['인천', '인천시'], 대전광역시: ['대전', '대전시'], 울산광역시: ['울산', '울산시'],
  광주광역시: ['광주', '광주시'], 세종특별자치시: ['세종', '세종시'], 경기도: ['경기'],
  강원특별자치도: ['강원', '강원도'], 전북특별자치도: ['전북', '전라북도'],
  충청북도: ['충북'], 충청남도: ['충남'], 경상북도: ['경북'], 경상남도: ['경남'],
  제주특별자치도: ['제주', '제주도'], 전라남도: ['전남'],
};
const integratedCity = ['전남광주', '광주광역시', '광주', '광주시'];
const integratedProvince = ['전남광주', '전라남도', '전남'];

type District = { code: string; name: string; parts: string[]; last: string };
let cached: { source: string; districts: Map<string, District> } | undefined;

// The code list also has province/county entries and 읍·면 parents. These
// cannot be used to invent lot numbers when the user has left out the 리.
function index(codes: string) {
  if (cached?.source === codes) return cached.districts;
  const districts = new Map<string, District>();
  for (const line of codes.split('\n')) {
    const match = /^(\d{10}) (.+)$/.exec(line.trim());
    if (!match || match[1].endsWith('00000')) continue;
    const [, code, name] = match;
    const parts = name.split(/ +/);
    const last = parts[parts.length - 1];
    if (parts.length < 2 || !/[동가리로)]$/.test(last)) continue;
    districts.set(code, { code, name, parts, last });
  }
  cached = { source: codes, districts };
  return districts;
}

// Allow omitted levels, but every supplied region name must be a complete
// token in the correct order. Never match a suffix of a longer 동 or 리.
function matches(input: string, { parts, last }: District) {
  const end = input.endsWith(last) ? last : last.replace(/\([^()]+\)$/, '');
  if (!input.endsWith(end)) return false;
  let prefix = input.slice(0, -end.length);
  for (let i = parts.length - 2; prefix && i > 0; i--) {
    if (prefix.endsWith(parts[i])) prefix = prefix.slice(0, -parts[i].length);
  }
  if (!prefix || prefix === parts[0]) return true;
  if (parts[0] === '전남광주통합특별시')
    return (parts[1].endsWith('구') ? integratedCity : integratedProvince).includes(prefix);
  return provinceAliases[parts[0]]?.includes(prefix) ?? false;
}

function makeLot({ code, name }: District, mountain: boolean, bun: string, ji: string): Lot {
  // Ordinary/mountain are 1/2 in PNU and 0/1 in the BldRgstHubService.
  return {
    address: name + (mountain ? ' 산' : ' ') + Number(bun) + (Number(ji) ? '-' + Number(ji) : ''),
    pnu: code + (mountain ? '2' : '1') + bun + ji,
    sigunguCd: code.slice(0, 5), bjdongCd: code.slice(5),
    platGbCd: mountain ? '1' : '0', bun, ji,
  };
}

export function resolveLots(input: string, codes: string): Lot[] {
  if (typeof input !== 'string' || input.length > 160 || /[\r\n]/.test(input)) return [];
  // Do not remove whitespace between numbers: "1 201호" is not lot 1201.
  const m = /^(.+[동가리로)])\s*(산)?\s*(\d{1,4})(?:\s*(?:-|번지의)\s*(\d{1,4}))?\s*(?:번지)?$/
    .exec(input.normalize('NFC').trim());
  if (!m || !Number(m[3])) return [];
  const query = m[1].replace(/\s+/g, '');
  const bun = m[3].padStart(4, '0'), ji = (m[4] ?? '').padStart(4, '0');
  const lots: Lot[] = [];
  for (const district of index(codes).values()) {
    if (matches(query, district)) lots.push(makeLot(district, !!m[2], bun, ji));
  }
  return lots;
}

export function lotByPnu(pnu: string, codes: string): Lot | undefined {
  if (typeof pnu !== 'string' || !/^\d{10}[12]\d{8}$/.test(pnu)) return;
  const district = index(codes).get(pnu.slice(0, 10));
  const bun = pnu.slice(11, 15);
  if (district && Number(bun)) return makeLot(district, pnu[10] === '2', bun, pnu.slice(15));
}
