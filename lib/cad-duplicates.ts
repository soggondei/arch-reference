import type { CadScan } from './cad-client';

type Shape = CadScan['shapes'][number];
type Label = CadScan['texts'][number];
type Point = [number, number];
type Duplicate = {handle:string; kept:string; reason:string};

const compare = (a:Point,b:Point) => a[0]-b[0] || a[1]-b[1];

// The desktop reader supplies geometry only for verified XY-plane circles
// and straight, closed polylines. Neither area nor extents prove equality.
function canonicalRing(shape:Shape) {
  if (shape.type !== 'polyline' || !shape.ring) return;
  const points = shape.ring.filter((p,i,l) => !i || compare(p,l[i-1]) !== 0);
  if (points.length && !compare(points[0],points[points.length-1])) points.pop();
  const n = points.length;
  if (n < 3) return;
  let start = 0;
  for (let i=1; i<n; i++) if (compare(points[i],points[start])<0) start=i;
  if (points.some((p,i)=>i!==start && !compare(p,points[start]))) return;
  const direction = compare(points[(start+1)%n],points[(start+n-1)%n])<0 ? 1 : -1;
  return points.map((_,i)=>points[(start+n+direction*i)%n]);
}

// A translated array is usually another set of objects. Only consider
// annotated, same-size columns in a pair of views of the *same* floor.
// Tolerate floating-point noise in mm when checking the translation.
const close = (a:number,b:number)=>Math.abs(a-b)<=1e-6;
type Column = {handle:string; point:Point};
function columns(items:Shape[],w:number,h:number):Column[] | undefined {
  const result:Column[] = [];
  for (const shape of items) {
    const ring = canonicalRing(shape);
    if (!ring || ring.length!==4) return;
    const [[x,y],[x1,y1],[x2,y2],[x3,y3]] = ring;
    if (!(close(x1,x)&&close(y1,y+h)&&close(x2,x+w)&&close(y2,y+h)&&
      close(x3,x+w)&&close(y3,y)&&close(shape.area,w*h))) return;
    result.push({handle:shape.handle,point:[x,y]});
  }
  return result;
}

type Title = {handle:string; point:Point};
function pairedTitles(texts:Label[]) {
  const titles = new Map<string,Title[]>();
  for (const {text,layer,position,handle} of texts) {
    if (!position || !/^(?:지상|지하)?\s*\d{1,3}\s*층\s+\S/.test(text) ||
      (text.match(/\d+\s*층/g)??[]).length!==1) continue;
    const key = JSON.stringify([layer,text]);
    const locations = titles.get(key) ?? [];
    locations.push({handle,point:position});
    titles.set(key,locations);
  }
  return Array.from(titles.values()).filter(pair=>pair.length===2);
}

function repeatedColumns(items:Shape[],labels:Label[],titles:Title[][]):Duplicate[] {
  if (items.length<4 || items.length%2 || !titles.length) return [];
  const notes = labels.filter(t=>/기둥.*\d+\s*(?:곳|개|본)/.test(t.text));
  if (notes.length!==1) return [];
  const note = notes[0];
  const spec = /(?:^|\s)(\d{2,4})\s*[xX×]\s*(\d{2,4})\s*(?:mm)?\s*기둥\s*(?:위치|총)?\s*(\d+)\s*(?:곳|개|본)(?:\s|$|[.,/])/.exec(note.text);
  if (!spec || /층별|각\s*층|동별|각각|개소당|씩|제외|철거|취소/.test(note.text)) return [];
  const count = Number(spec[3]);
  if (count*2!==items.length) return [];
  const group = columns(items,Number(spec[1]),Number(spec[2]));
  if (!group) return [];
  const matches:Duplicate[][] = [];
  for (const axis of [0,1]) {
    const other = 1-axis;
    group.sort((a,b)=>a.point[axis]-b.point[axis] || a.point[other]-b.point[other]);
    const delta = group[count].point[axis]-group[0].point[axis];
    // Two disjoint views, with a clear gap between them.
    const width = group[count-1].point[axis]-group[0].point[axis]+Number(spec[axis+1]);
    if (delta < 2*width) continue;
    const title = titles.find(([{point:p},{point:q}]) =>
      close(Math.abs(q[axis]-p[axis]),delta) && close(p[other],q[other]));
    if (!title) continue;
    const first = group.slice(0,count);
    if (!first.every(({point:p},i)=>{
      const q = group[i+count].point;
      return close(p[axis]+delta,q[axis]) && close(p[other],q[other]);
    })) continue;
    const reason = '같은 층 표제 #'+title[0].handle+'·#'+title[1].handle+'와 기둥 '+count+
      '개 배열이 함께 이동 · 규격·수량 #'+note.handle;
    matches.push(first.map(({handle:kept},i)=>({handle:group[i+count].handle,kept,reason})));
  }
  return matches.length===1 ? matches[0] : [];
}

// Only a coplanar hatch that fills its ENTIRE axis-aligned rectangle
// can be paired with the verified rectangular boundary of that fill.
function filledBox(o:Shape){
  if(!o.bounds || !(o.flat&&o.type==='hatch'||o.ring?.length===4))return;
  const [x,y,r,t]=o.bounds, box=(r-x)*(t-y);
  if(box<=0||Math.abs(box-o.area)>box*1e-10)return;
  if(o.ring&&(!o.ring.every(([a,b])=>(a===x||a===r)&&(b===y||b===t))||
    new Set(o.ring.map(p=>JSON.stringify(p))).size!==4))return;
  return JSON.stringify([o.layer,...o.bounds.map(n=>n.toFixed(7))]);
}

export function cadDuplicates(scan:CadScan):Duplicate[] {
  const seen = new Map<string,string>();
  const found:Duplicate[] = [];
  const layers = new Map<string,Shape[]>();
  const outlines=new Map<string,Shape>();
  for (const shape of scan.shapes) {
    if(shape.type!=='polyline')continue;
    const key=filledBox(shape);
    if(key&&!outlines.has(key))outlines.set(key,shape);
  }
  for (const shape of scan.shapes) {
    if(shape.type==='hatch' && shape.flat){
      const outline=outlines.get(filledBox(shape)??'');
      if(outline && Math.abs(shape.area-outline.area)<=shape.area*1e-10 &&
        outline.bounds!.every((n,i)=>Math.abs(n-shape.bounds![i])<=Math.sqrt(shape.area)*1e-9)){
        found.push({handle:shape.handle,kept:outline.handle,reason:'같은 레이어 · 직사각형 전체를 채운 동일 평면 해치'});
        continue;
      }
    }
    const geometry = shape.type==='circle' ? shape.circle : canonicalRing(shape);
    if (geometry) {
      const key = JSON.stringify([shape.layer,shape.type,geometry]);
      const kept = seen.get(key);
      if (kept) {
        const reason = shape.type==='circle' ? '같은 레이어 · 중심과 반지름 일치' : '같은 레이어 · 폐합선의 모든 꼭짓점과 경로 일치';
        found.push({handle:shape.handle,kept,reason});
        continue;
      }
      seen.set(key,shape.handle);
    }
    const items = layers.get(shape.layer) ?? [];
    items.push(shape);
    layers.set(shape.layer,items);
  }

  if (scan.units!==4 || scan.scope!=='model' || scan.failed || scan.omitted) return found;
  const titles = pairedTitles(scan.texts);
  const labels = new Map<string,Label[]>();
  for (const text of scan.texts) {
    const items = labels.get(text.layer) ?? [];
    items.push(text);
    labels.set(text.layer,items);
  }
  const moved = new Map<string,Duplicate>();
  for (const [layer,items] of layers) {
    for (const match of repeatedColumns(items,labels.get(layer)??[],titles)) moved.set(match.handle,match);
  }
  // An exact copy on the repeated view must reference a surviving object.
  for (const duplicate of found) {
    const target = moved.get(duplicate.kept);
    if (target) {
      duplicate.reason += ' (#'+duplicate.kept+') · '+target.reason;
      duplicate.kept = target.kept;
    }
  }
  return found.concat(Array.from(moved.values()));
}
