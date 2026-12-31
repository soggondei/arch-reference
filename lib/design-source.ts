import { massRing } from './design-mass';
import { ringArea } from './overlay-geometry';

export const MAX_DESIGN_BYTES = 1024 * 1024;
type Point = [number, number];
export type DesignSource = {
  title: string;
  outer: Point[];
  height: number;
  lower?: number;
  /** Estimated additional floor area. This is not the finish envelope area. */
  area?: number;
  variant: string;
};

function invalid(): never {
  throw new Error('04-5에서 외곽선·면적·높이까지 검토한 수정안 검토표 TXT 한 개를 선택하세요.');
}

// Reject malformed thousands groupings and units instead of parsing a numeric prefix.
function value(raw: string) {
  if (!/^(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d{1,6})?$/.test(raw)) invalid();
  const num = Number(raw.replaceAll(',', ''));
  if (num <= 0) invalid();
  return num;
}

function polygon(raw: string, expected: number): Point[] {
  if (raw.length > 1024) invalid();
  let points: unknown;
  try { points = JSON.parse(raw); } catch { invalid(); }
  // The 04-5 schedule check currently supports a rectangle or a single step.
  if (!Array.isArray(points) || ![4, 6].includes(points.length) ||
    !points.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) invalid();
  const ring = massRing(points);
  if (ring.length !== points.length) invalid();
  let perimeter = 0;
  for (const [i, [x, y]] of ring.entries()) {
    const [u, v] = ring[(i + 1) % ring.length];
    if (Math.min(Math.abs(x - u), Math.abs(y - v)) > .000012 || Math.hypot(x - u, y - v) > 10000) invalid();
    perimeter += Math.hypot(x - u, y - v);
  }
  // The exporter rounds each coordinate to 10⁻⁶ m and each area to 10⁻⁶ m².
  if (Math.abs(ringArea(ring) - expected) > (perimeter + 1) * 1e-6)
    throw new Error('검토표의 면적이 도형 좌표와 일치하지 않습니다. 수정안 검토표를 다시 내려받으세요.');
  return ring;
}

// With a rectangle or one step every horizontal and vertical slice is connected.
// Testing the corners also rejects a different plan shifted to another origin.
function inside([x, y]: Point, ring: Point[]) {
  let hit = false;
  for (const [i, [a, b]] of ring.entries()) {
    const [u, v] = ring[(i + 1) % ring.length];
    if ((b > y) !== (v > y) && a + (u - a) * (y - b) / (v - b) > x) hit = !hit;
  }
  return hit;
}

// Import only the printed proposal fields. Do not interpret links, filenames,
// arbitrary CAD annotations, or the rest of the legal review as instructions.
export function parseDesignSource(text: string): DesignSource {
  if (typeof text !== 'string' || text.length > MAX_DESIGN_BYTES ||
      new TextEncoder().encode(text).length > MAX_DESIGN_BYTES)
    throw new Error('1MB 이하의 수정안 검토표 TXT를 선택하세요.');
  const src = text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFD]/u.test(src.replaceAll('\n', ''))) invalid();
  const lines = src.split('\n');
  if (lines.length > 12000) invalid();
  const one = (prefix: string) => {
    const index = lines.findIndex(s => s.startsWith(prefix));
    if (index < 0 || lines.some((s, i) => i !== index && s.startsWith(prefix))) invalid();
    return index;
  };
  if (one('LV LAB   /   배치 수정 검토') !== 0) invalid();
  const label = /^LV LAB   \/   배치 수정 검토   \/   (오차 반영안|최소 조정안)$/.exec(lines[0])?.[1];
  const title = lines[1]?.trim();
  if (!label || !title || !/^[\p{L}\p{N}\p{M} .·(),_-]{1,140}$/u.test(title)) invalid();
  const variant = (label === '오차 반영안' ? 'A안 · ' : 'B안 · ') + label;

  const outline = one('05    외곽선과 수정안 면적');
  const review = one('06    수정안 법규 재검토');
  if (lines[outline] !== '05    외곽선과 수정안 면적  /  CAD 좌표 단위 m  /  설계 사전검토' ||
      review <= outline + 5 || one('마감 외곽 ') !== outline + 1 ||
      one('LV-MEAS-OUTER') !== outline + 2 || one('산정축 원안 ') !== outline + 3 ||
      one('LV-MEAS-FLOOR') !== outline + 5 || one('산정 대지 ') !== review + 1) invalid();
  const outerArea = /^마감 외곽 [\d,.]+ → ([\d,.]+)㎡ · 외곽 근거 /.exec(lines[outline + 1]);
  const floorArea = / = ([\d,.]+)㎡$/.exec(lines[outline + 3]);
  const plannedHeight = / · 높이 ([\d,.]+)m$/.exec(lines[review + 1]);
  const increase = /^증축 ([\d,.]+)㎡ · 연면적 /.exec(lines[review + 2]);
  if (!outerArea || !floorArea || !plannedHeight || !increase) invalid();
  const area = value(floorArea[1]), envelope = value(outerArea[1]);
  if (value(increase[1]) !== area || area > envelope) invalid();
  const outer = polygon(lines[outline + 2].slice('LV-MEAS-OUTER'.length), envelope);
  const floor = polygon(lines[outline + 5].slice('LV-MEAS-FLOOR'.length), area);
  if (!floor.every(p => inside(p, outer))) invalid();
  const height = value(plannedHeight[1]);
  if (height < .01 || height > 1000) invalid();
  const result = { title, variant, outer, height, area };
  const permit = one('[절차 확인] 증축 신고·허가');
  if (permit < review || !lines[permit + 1]?.startsWith('증축 ')) invalid();
  const parts = lines[permit + 1].split('높이 증감');
  if (parts.length === 1) return result;
  const increment = /^ ([\d,.]+)m\./.exec(parts[1]);
  if (parts.length !== 2 || !increment) invalid();
  const rise = value(increment[1]);
  if (rise < .01 || rise >= height) invalid();
  return { ...result, lower: Number((height - rise).toFixed(6)) };
}
