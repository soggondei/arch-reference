type Point = [number, number];
type Edge = { left: Point; right: Point; ring: number };

// Bound both the pairwise intersection pass and the work scanning slabs in
// the browser. A complex group must be reviewed without a partial total.
const MAX_VERTICES = 1024;
const MAX_SLAB_WORK = 1_200_000;

const same = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];
const turn = (a: Point, b: Point, c: Point) =>
  (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]);

function intersects(a: Point, b: Point, c: Point, d: Point) {
  for (const k of [0,1]) {
    if (Math.min(a[k],b[k]) > Math.max(c[k],d[k]) ||
        Math.min(c[k],d[k]) > Math.max(a[k],b[k])) return false;
  }
  return Math.sign(turn(a,b,c))*Math.sign(turn(a,b,d)) <= 0 &&
    Math.sign(turn(c,d,a))*Math.sign(turn(c,d,b)) <= 0;
}

function simpleArea(points: Point[]) {
  const n = points.length;
  if (n < 3) return;
  let twice = 0;
  for (let i=0; i<n; i++) {
    const a = points[i], b = points[(i+1)%n], c = points[(i+2)%n];
    if (same(a,b)) return;
    // Consecutive collinear edges may continue forward but cannot backtrack.
    if (turn(a,b,c) === 0 && (b[0]-a[0])*(c[0]-b[0]) + (b[1]-a[1])*(c[1]-b[1]) <= 0) return;
    for (let j=i+2; j<n; j++) {
      if (i===0 && j===n-1) continue;
      if (intersects(a,b,points[j],points[(j+1)%n])) return;
    }
    twice += turn(points[0],a,b);
  }
  return Math.abs(twice)/2;
}

function at(edge: Edge, x: number) {
  const {left:[x0,y0], right:[x1,y1]} = edge;
  if (x === x0) return y0;
  if (x === x1) return y1;
  return y0 + (y1-y0)*((x-x0)/(x1-x0));
}

/** Union of independent, filled, simple XY polygons in square drawing units.
 * Ring winding is irrelevant. Holes cannot be specified as additional rings.
 * Invalid or excessive input yields no estimate. */
export function unionArea(rings: Point[][]): number | undefined {
  if (!Array.isArray(rings) || !rings.length || rings.length > MAX_VERTICES/3) return;
  const edges: Edge[] = [];
  const events = new Set<number>();
  let vertices = 0, largest = 0, total = 0;
  let origin: Point | undefined;
  for (const [ring,input] of rings.entries()) {
    if (!Array.isArray(input) || input.length < 3 || input.length > MAX_VERTICES+1) return;
    const points: Point[] = [];
    for (const point of input) {
      if (!Array.isArray(point) || point.length !== 2 || !Number.isFinite(point[0]) ||
          !Number.isFinite(point[1]) || Math.abs(point[0])>=1e18 || Math.abs(point[1])>=1e18) return;
      // Preserve small offsets in drawings using large survey coordinates.
      origin ??= point;
      points.push([point[0]-origin[0], point[1]-origin[1]]);
    }
    if (same(input[0],input[input.length-1])) points.pop();
    vertices += points.length;
    if (vertices > MAX_VERTICES) return;
    const area = simpleArea(points);
    if (!area || !Number.isFinite(area)) return;
    // Extremely distant rings can lose small dimensions when translated
    // to a common origin. Cross-check with each ring's own local origin.
    let original = 0;
    for (let i=2; i<points.length; i++) original += turn(input[0],input[i-1],input[i]);
    if (Math.abs(Math.abs(original)/2-area) > area*1e-9) return;
    largest = Math.max(largest,area);
    total += area;
    for (let i=0; i<points.length; i++) {
      const a = points[i], b = points[(i+1)%points.length];
      events.add(a[0]);
      // Vertical sides lie on slab boundaries and have zero width.
      if (a[0] !== b[0]) edges.push({ring, left:a[0]<b[0]?a:b, right:a[0]<b[0]?b:a});
    }
  }
  if (rings.length === 1) return total;

  // Only a strict interior crossing can change edge order between vertices.
  // Endpoint contacts and collinear shared edges already have all their events.
  for (let i=0; i<edges.length; i++) {
    const a = edges[i];
    for (let j=0; j<i; j++) {
      const b = edges[j];
      if (a.ring === b.ring) continue;
      const x0 = Math.max(a.left[0],b.left[0]), x1 = Math.min(a.right[0],b.right[0]);
      if (x0 >= x1) continue;
      const d0 = at(a,x0)-at(b,x0), d1 = at(a,x1)-at(b,x1);
      if (Math.sign(d0)*Math.sign(d1) >= 0) continue;
      events.add(x0 + (x1-x0)*(d0/(d0-d1)));
      if (events.size*edges.length > MAX_SLAB_WORK) return;
    }
  }

  const xs = Array.from(events).sort((a,b)=>a-b);
  let area = 0;
  for (let i=1; i<xs.length; i++) {
    const x0 = xs[i-1], x1 = xs[i];
    const cuts: {ring:number; y:number}[] = [];
    for (const edge of edges) {
      if (edge.left[0] > x0 || edge.right[0] < x1) continue;
      cuts.push({ring:edge.ring, y:(at(edge,x0)+at(edge,x1))/2});
    }
    // Each edge is affine and their order is fixed throughout this slab.
    // Averaging the endpoint heights therefore integrates each trapezoid
    // exactly. Toggle parity per ring so shared interiors count only once.
    cuts.sort((a,b)=>a.y-b.y);
    const inside = new Set<number>();
    let bottom = 0;
    for (const {ring,y} of cuts) {
      if (!inside.size) bottom = y;
      if (!inside.delete(ring)) inside.add(ring);
      if (!inside.size) area += (x1-x0)*(y-bottom);
    }
    if (inside.size) return;
  }
  if (!Number.isFinite(area) || area < largest*(1-1e-9) || area > total*(1+1e-9)) return;
  return Math.min(total, Math.max(largest,area));
}
