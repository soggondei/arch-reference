import type { Evidence } from './overlay-geometry';
import type { XY } from './overlay-provider';

type Trace={ring?:XY[];reason:string;handles:string[];omitted:number};
type Segment={a:number;b:number;handle:string;nodes:Set<number>};
const snap=.001; // metres, including T junctions. Never extend a missing wall.
const tiny=1e-8;
const sub=(a:XY,b:XY):XY=>[a[0]-b[0],a[1]-b[1]];
const cross=(a:XY,b:XY)=>a[0]*b[1]-a[1]*b[0];
const dot=(a:XY,b:XY)=>a[0]*b[0]+a[1]*b[1];
const dist=(a:XY,b:XY)=>Math.hypot(...sub(a,b));
const key=(a:number,b:number)=>a<b?a+':'+b:b+':'+a;
function eligible(e:Evidence){
  const k=e.layer.normalize('NFKC').toUpperCase().replace(/\s+/g,'');
  if(e.kind==='기둥'||/부속|돌출|기둥|기존[-_.]?RC|철거|보조|치수|중심|내벽|인테리어|(?:^|[-_.])(INT|INTERIOR|RC|COL|POST|EQUIP|ACCESSORY|PROJECTION|DIM|CENTER|GRID|DEMO)(?:$|[-_.])/.test(k))return false;
  return e.kind==='외곽'||/외벽|벽체|외장|마감|건물외곽|건축물외곽|(?:^|[-_.])(WALLS?|AWALL|EWALL|EXWALL|EXTWALL|FIN|FINISH|CLAD|CLADDING|FACADE|OUTLINE|FOOTPRINT)(?:$|[-_.])/.test(k);
}
function contains(p:XY,ring:XY[]){
  let inside=false;
  for(let i=0;i<ring.length;i++){
    const a=ring[i],b=ring[(i+1)%ring.length],v=sub(b,a),u=sub(p,a);
    if(Math.abs(cross(u,v))<tiny*Math.hypot(...v)&&dot(u,sub(p,b))<=tiny*tiny)return true;
    if((a[1]>p[1])!==(b[1]>p[1])&&u[0]<u[1]*v[0]/v[1])inside=!inside;
  }
  return inside;
}
function simplify(path:XY[]){
  // Remove only straight-through splits, not shallow setbacks.
  return path.filter((b,i)=>{
    const a=path[(i+path.length-1)%path.length],c=path[(i+1)%path.length];
    return Math.abs(cross(sub(b,a),sub(c,a)))>tiny*dist(a,c)||dot(sub(b,a),sub(c,b))<=0;
  });
}
function simple(ring:XY[]){
  // A sub-millimetre adjustment at a junction must not leave a crossing,
  // even if rounding has put an edge on an unrelated nearby vertex.
  const side=(a:XY,b:XY,p:XY)=>{
    const det=cross(sub(b,a),sub(p,a));
    return Math.abs(det)<=tiny*dist(a,b)?0:Math.sign(det);
  };
  for(let i=0;i<ring.length;i++){
    const a=ring[i],b=ring[(i+1)%ring.length];
    if(!side(a,b,ring[(i+2)%ring.length]))return false;
    for(let j=i+2;j<ring.length;j++){
      if(i===0&&j===ring.length-1)continue;
      const c=ring[j],d=ring[(j+1)%ring.length];
      if(Math.max(a[0],b[0])+tiny<Math.min(c[0],d[0])||Math.max(c[0],d[0])+tiny<Math.min(a[0],b[0])||
        Math.max(a[1],b[1])+tiny<Math.min(c[1],d[1])||Math.max(c[1],d[1])+tiny<Math.min(a[1],b[1]))continue;
      if(side(a,b,c)*side(a,b,d)<=0&&side(c,d,a)*side(c,d,b)<=0)return false;
    }
  }
  return true;
}

/** Trace a single exterior in model metres, not a statutory floor centreline.
 * Each edge must exist on an observed wall or finish polyline. Every selected
 * point must still lie in the resulting polygon (even after pruning spurs).
 */
export function traceEnvelope(items:Evidence[]):Trace{
  const selected=items.filter(eligible),omitted=items.length-selected.length;
  const fail=(reason:string):Trace=>({reason,handles:[],omitted});
  const limit='외벽 선분이 많거나 교차 지점이 복잡합니다. 한 층의 도형으로 범위를 줄이세요.';
  const open='외곽이 닫히지 않았거나 분리된 선이 있습니다. 외벽과 마감선의 끝점을 확인하세요.';
  const ambiguous='경계가 여러 개이거나 교차합니다. 외곽과 내부 경계를 구분하세요.';
  if(!selected.length)return fail('외벽과 마감 또는 건물 외곽 레이어를 확인하세요.');
  if(items.length>1500||items.reduce((n,e)=>n+e.points.length,0)>4500||
    selected.reduce((n,e)=>n+e.points.length-1,0)>1000)return fail(limit);
  if(items.some(e=>e.points.length<2||e.points.some(p=>p.length!==2||p.some(x=>!Number.isFinite(x)||Math.abs(x)>1e9))))
    return fail('도형의 꼭짓점이나 단위를 확인하세요.');
  const vertices:XY[]=[],edges:Segment[]=[];
  let conflict=false;
  // The representative never moves. A chain of close points cannot advance a
  // junction arbitrarily; a point belonging to two junctions is ambiguous.
  function node(p:XY){
    let found=-1;
    for(let i=0;i<vertices.length;i++){
      const q=vertices[i];
      if(Math.abs(p[0]-q[0])<=snap&&dist(p,q)<=snap+1e-11){
        if(found!==-1)conflict=true;
        found=i;
      }
    }
    return found<0?vertices.push([p[0],p[1]])-1:found;
  }
  for(const e of selected){
    let a=node(e.points[0]);
    for(const p of e.points.slice(1)){
      const b=node(p);
      if(a!==b)edges.push({a,b,handle:e.handle,nodes:new Set([a,b])});
      a=b;
    }
  }
  if(conflict)return fail(ambiguous);
  if(edges.length<3)return fail(open);

  // Split through-segments both at endpoints on their interiors (including
  // collinear overlaps) and at true crossings before traversing the faces.
  let cuts=0;
  for(let i=0;i<edges.length;i++){
    const e=edges[i],a=vertices[e.a],b=vertices[e.b],v=sub(b,a);
    const len=Math.hypot(...v);
    for(let j=0;j<vertices.length;j++){
      const p=vertices[j],u=sub(p,a);
      if(dot(u,v)>0&&dot(sub(p,b),v)<0&&Math.abs(cross(u,v))<=(snap+1e-11)*len){
        e.nodes.add(j);
        if(++cuts>20000)return fail(limit);
      }
    }
    for(let j=i+1;j<edges.length;j++){
      const f=edges[j];
      if(e.a===f.a||e.b===f.a||e.a===f.b||e.b===f.b)continue;
      const c=vertices[f.a],w=sub(vertices[f.b],c),den=cross(v,w);
      if(Math.abs(den)<1e-12*len*Math.hypot(...w))continue;
      const d=sub(c,a),t=cross(d,w)/den,u=cross(d,v)/den;
      if(t<=0||t>=1||u<=0||u>=1)continue;
      const k=node([a[0]+t*v[0],a[1]+t*v[1]]);
      if(conflict)return fail(ambiguous);
      if(++cuts>20000||vertices.length>3000)return fail(limit);
      e.nodes.add(k);f.nodes.add(k);
    }
  }
  const graph=vertices.map(()=>new Set<number>());
  const sources=new Map<string,Set<string>>();
  for(const e of edges){
    const axis=sub(vertices[e.b],vertices[e.a]);
    const ids=[...e.nodes].sort((a,b)=>dot(sub(vertices[a],vertices[b]),axis));
    for(let i=1;i<ids.length;i++){
      const a=ids[i-1],b=ids[i],k=key(a,b);
      graph[a].add(b);graph[b].add(a);
      if(!sources.has(k))sources.set(k,new Set());
      sources.get(k)!.add(e.handle);
    }
  }
  // Interior partitions can end freely. An exterior spur will fail the
  // containment check below, even if an inner room has its own closed loop.
  const queue=graph.flatMap((s,i)=>s.size===1?[i]:[]);
  for(const i of queue){
    for(const j of graph[i]){
      graph[j].delete(i);
      if(graph[j].size===1)queue.push(j);
    }
    graph[i].clear();
  }
  const next=graph.map((s,i)=>{
    const angle=(j:number)=>Math.atan2(vertices[j][1]-vertices[i][1],vertices[j][0]-vertices[i][0]);
    return [...s].sort((a,b)=>angle(a)-angle(b));
  });
  const seen=new Set<string>();
  let outside:number[]|undefined;
  for(const [start,links] of next.entries())for(const end of links){
    if(seen.has(start+'/'+end))continue;
    let a=start,b=end,twice=0;
    const walk:number[]=[];
    do{
      const tag=a+'/'+b;
      if(seen.has(tag))return fail(ambiguous);
      seen.add(tag);walk.push(a);
      twice+=cross(sub(vertices[a],vertices[start]),sub(vertices[b],vertices[start]));
      const turns=next[b];
      const c=turns[(turns.indexOf(a)+turns.length-1)%turns.length];
      a=b;b=c;
    }while(a!==start||b!==end);
    // Keeping the face on the left gives a clockwise unbounded face.
    if(twice>=-tiny)continue;
    if(outside||new Set(walk).size!==walk.length)return fail(ambiguous);
    outside=walk;
  }
  if(!outside)return fail(open);
  const ids=outside.reverse();
  const ring=simplify(ids.map(i=>vertices[i]));
  if(ring.length<3||ring.length>512||!simple(ring))return fail(ambiguous);
  if(vertices.some(p=>!contains(p,ring))||items.some(e=>e.kind==='기둥'&&e.points.some(p=>!contains(p,ring))))return fail(open);
  const names=new Set<string>();
  for(let i=0;i<ids.length;i++){
    const parents=sources.get(key(ids[i],ids[(i+1)%ids.length]));
    if(!parents)return fail(open);
    for(const h of parents)names.add(h);
  }
  return {ring,handles:[...names].sort(),reason:'',omitted};
}
