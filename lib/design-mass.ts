type Point = [number, number];
export type MassInput = {
  outer: Point[];
  base?: Point[];
  /** Total height and bottom elevation of the addition, both in metres. */
  height: number;
  lower: number;
  view: 0 | 1 | 2 | 3;
  material: 'stone' | 'brick' | 'metal' | 'white';
  light: 'day' | 'evening';
};

const invalid = (): never => { throw new Error('닫힌 외곽선의 교차·길이와 전체 높이 및 하부 높이를 확인하세요.'); };
const edges = (p: Point[]) => p.map((a,i) => [a,p[(i+1)%p.length]] as const);
const minus = ([x,y]:Point,[u,v]:Point):Point => [x-u,y-v];
const cross = ([x,y]:Point,[u,v]:Point) => x*v-y*u;
const sign = (n:number) => Math.abs(n)<1e-9 ? 0 : Math.sign(n);
function intersects(a:Point,b:Point,c:Point,d:Point) {
  const side = (p:Point,q:Point,t:Point) => sign(cross(minus(q,p),minus(t,p)));
  return [0,1].every(i => Math.max(a[i],b[i])>=Math.min(c[i],d[i]) && Math.max(c[i],d[i])>=Math.min(a[i],b[i]))
    && side(a,b,c)*side(a,b,d)<=0 && side(c,d,a)*side(c,d,b)<=0;
}

// Work on a private, counter-clockwise ring. Closed CAD polylines can repeat
// their first vertex. Reversed or cyclically shifted inputs give the same view.
export function massRing(input:Point[]) {
  if (!Array.isArray(input)||input.length>129) invalid();
  const p=Array.from(input,point => {
    if(!Array.isArray(point)||point.length!==2||!Number.isFinite(point[0])||!Number.isFinite(point[1])
      ||Math.max(Math.abs(point[0]),Math.abs(point[1]))>1e8) invalid();
    return [point[0],point[1]] as Point;
  });
  if(p.length>3 && Math.hypot(...minus(p[0],p[p.length-1]))<1e-7) p.pop();
  if(p.length<3||p.length>128) invalid();
  const lines=edges(p);
  let area=0;
  lines.forEach(([a,b],i) => {
    const incoming=minus(b,a),outgoing=minus(p[(i+2)%p.length],b);
    if(Math.hypot(...incoming)<.0001||(!sign(cross(incoming,outgoing)) &&
      incoming[0]*outgoing[0]+incoming[1]*outgoing[1]<0)) invalid();
    for(let j=i+2;j<p.length;j++) {
      if(!(i===0 && j===p.length-1) && intersects(a,b,...lines[j])) invalid();
    }
    area+=cross(minus(a,p[0]),minus(b,p[0]))/2;
  });
  if(Math.abs(area)<.01) invalid();
  if(area<0) p.reverse();
  const start=p.reduce((first,a,i) => a[0]<p[first][0]||(a[0]===p[first][0]&&a[1]<p[first][1]) ? i : first,0);
  return p.slice(start).concat(p.slice(0,start));
}

// A visible vertical face runs left to right in this projection. Averages of
// endpoint depths can give the wrong order on re-entrant plans. Compare at
// each shared horizontal interval and draw the farthest overlapping face first.
function visibleFaces(points:Point[]) {
  const visible=edges(points).filter(([p,q])=>q[0]-p[0]>1e-7);
  const depth = (i:number,x:number) => {
    const [p,q]=visible[i];
    return p[1]+(x-p[0])*(q[1]-p[1])/(q[0]-p[0]);
  };
  const behind=visible.map(()=>new Set<number>());
  visible.forEach(([a,b],i) => {
    for(let j=0;j<i;j++){
      const [c,d]=visible[j];
      const l=Math.max(a[0],c[0]),r=Math.min(b[0],d[0]);
      if(r<=l) continue;
      const x=(l+r)/2;
      if(depth(i,x)>depth(j,x)) behind[i].add(j);
      else behind[j].add(i);
    }
  });
  const order:(typeof visible[number])[]=[];
  const left=new Set(visible.keys());
  while(left.size) {
    const i=Array.from(left).find(i=>behind[i].size===0);
    if(i===undefined) return invalid();
    order.push(visible[i]);
    left.delete(i);
    behind.forEach(set=>set.delete(i));
  }
  return order;
}

const f=(n:number)=>String(+n.toFixed(5));
const poly=(points:Point[],attrs='')=>'<polygon points="'+points.map(([x,y])=>f(x)+','+f(y)).join(' ')+'" '+attrs+'/>';
const matrix=(...v:number[])=>'matrix('+v.map(f).join(' ')+')';
const palette={
  stone:['#dfccb0','#9e8a75','#f2dfbe','#75665e'],
  brick:['#bf6a48','#803e2d','#e58e58','#6d3c36'],
  metal:['#acc6cd','#4a636e','#e3bf96','#3a5064'],
  white:['#faf8ed','#c5c7c2','#ffebc8','#78889a'],
};
function texture(material:MassInput['material'],id:string) {
  // Pattern units in each façade's own length and elevation coordinates.
  const pattern=(w:number,h:number,art:string)=>
    '<pattern id="'+id+'" width="'+w+'" height="'+h+'" patternUnits="userSpaceOnUse">'+art+'</pattern>';
  switch(material) {
    case 'brick':return pattern(.96,.32,
      '<path fill="#662a1c" opacity=".24" d="M0 0h.24v.08H0z M.48 .16h.24v.08H.48z M.12 .24h.24v.08H.12z"/>'+
      '<path fill="#ffd7ac" opacity=".24" d="M.6 .08h.24v.08H.6z M.24 .16h.24v.08H.24z"/>'+
      '<path stroke="#fce8cd" stroke-width=".01" opacity=".68" fill="none" d="M0 .005H.96M0 .085H.96M0 .165H.96M0 .245H.96M.005 0V.08M.245 0V.08M.485 0V.08M.725 0V.08M.125 .08V.16M.365 .08V.16M.605 .08V.16M.845 .08V.16M.005 .16V.24M.245 .16V.24M.485 .16V.24M.725 .16V.24M.125 .24V.32M.365 .24V.32M.605 .24V.32M.845 .24V.32"/>');
    case 'metal':return pattern(.47,1,
      '<rect width=".032" height="1" fill="#102732" opacity=".5"/><rect x=".032" width=".024" height="1" fill="white" opacity=".72"/>'+
      '<rect x=".06" width=".08" height="1" fill="#263c4c" opacity=".13"/>');
    case 'stone':return pattern(2.4,1.2,
      '<path fill="#fff2db" opacity=".09" d="M0 0h1.2v.6H0z M1.2 .6h1.2v.6H1.2z"/>'+
      '<path stroke="#533a28" stroke-width=".018" opacity=".51" fill="none" d="M.009 0V1.2M1.209 0V1.2M0 .009H2.4M0 .609H2.4"/>'+
      '<path stroke="#fff" stroke-width=".012" opacity=".45" fill="none" d="M.025 0V1.2M1.225 0V1.2M0 .025H2.4M0 .625H2.4"/>');
    case 'white':return '';
  }
}

/** Orthographic mass study only. No camera, opening or floor information is
 * inferred. A missing lower plan repeats the proposed footprint as a proxy. */
export function massSvg(input:MassInput):string {
  if(!input||![0,1,2,3].includes(input.view)||!['metal','brick','stone','white'].includes(input.material)||
    !['day','evening'].includes(input.light)) return invalid();
  const {height,lower,view,material}=input;
  if(!Number.isFinite(height)||height>1000||!Number.isFinite(lower)||lower<0||height-lower<.01) return invalid();
  const outer=massRing(input.outer);
  const proxy=input.base===undefined?outer:massRing(input.base);
  const base=lower===0?outer:proxy;
  const bounds=(p:Point[],i:number) => {
    const a=p.map(v=>v[i]);
    return [Math.min(...a),Math.max(...a)];
  };
  const all=[...outer,...base];
  const [x0,x1]=bounds(all,0),[y0,y1]=bounds(all,1);
  if(Math.max(x1-x0,y1-y0)>10000) return invalid();
  const theta=(32+view*90)*Math.PI/180, ca=Math.cos(theta),sa=Math.sin(theta);
  const elevation=(lower?29:33)*Math.PI/180, rise=Math.sin(elevation),up=Math.cos(elevation);
  const rotate=([u,v]:Point):Point=>{
    const x=u-(x0+x1)/2,y=v-(y0+y1)/2;
    return [x*ca+y*sa,x*sa-y*ca];
  };
  const upper=outer.map(rotate),block=base.map(rotate);
  const elevations=(p:Point[],z:number)=>p.map(([x,d]):Point=>[x,d*rise-z*up]);
  const corners=[...elevations(block,0),...elevations(block,lower),...elevations(upper,lower),...elevations(upper,height)];
  const [l,r]=bounds(corners,0),[top,bottom]=bounds(corners,1);
  const scale=Math.min(1000/(r-l),698/(bottom-top));
  const cx=609-scale*(r+l)/2,cy=438-scale*(top+bottom)/2;
  const project=([x,d]:Point,z:number):Point=>[cx+scale*x,cy+scale*(d*rise-z*up)];
  const plan=(p:Point[],z:number)=>p.map(a=>project(a,z));
  const night=input.light==='evening';
  const colors=palette[material];
  const shade=night?'#13253d':'#384551';
  const url=(id:string)=>'url(#'+id+')';
  const grd=(id:string,a:string,b:string)=>'<linearGradient id="'+id+'" x2="0" y2="1"><stop stop-color="'+a+'"/><stop offset="1" stop-color="'+b+'"/></linearGradient>';
  const soft=(id:string,blur:number)=>'<filter id="'+id+'" filterUnits="userSpaceOnUse" x="-100" y="-100" width="1480" height="1100"><feGaussianBlur stdDeviation="'+blur+'"/></filter>';
  const roof=plan(block,lower);
  const grid=Math.max(1,Math.round(67/scale));
  const defs='<defs>'+
    '<radialGradient id="paper" cx=".32" cy=".27" r=".91"><stop stop-color="'+(night?'#636c81':'#f0eee7')+'"/><stop offset="1" stop-color="'+(night?'#25364c':'#c9d4d4')+'"/></radialGradient>'+
    '<pattern id="grid" width="'+grid+'" height="'+grid+'" patternUnits="userSpaceOnUse" patternTransform="'+
      matrix(scale*ca,scale*sa*rise,scale*sa,-scale*ca*rise,cx,cy)+'">'+
      '<path fill="none" stroke="'+(night?'#d6e3ee':'#586e70')+'" stroke-width="'+f(1.25/scale)+'" d="M0 '+grid+'V0H'+grid+'"/></pattern>'+
    grd('faces','#ffffff','#152739')+grd('top',night?'#eedcc3':'#fffefa',night?'#9eabbd':'#f9f7ee')+
    texture(material,'skin')+soft('blur',12)+soft('contact',4)+
    '<clipPath id="clip">'+poly(roof)+'</clipPath></defs>';
  // Extrude the complete silhouette onto the receiving plane along a common
  // light vector. Paint all overlapping faces opaquely before applying opacity.
  const offset=(points:Point[],z:number)=>points.map(([x,y]):Point=>[x+scale*z*(night ? .95 : .64),y-scale*z*rise*.48]);
  const shadow=(points:Point[],z:number)=>{
    const end=offset(points,z);
    return poly(points)+poly(end)+edges(points).map(([a,b],i)=>poly([a,b,end[(i+1)%points.length],end[i]])).join('');
  };
  const ground=plan(block,0);
  const cast=(opacity:number,art:string,filter='')=>'<g fill="'+shade+'" opacity="'+opacity+'"'+(filter?' filter="'+url(filter)+'"':'')+'>'+art+'</g>';
  const silhouette=(lower?shadow(ground,lower):'')+shadow(offset(plan(upper,0),lower),height-lower);
  const plane='<rect width="1280" height="900" fill="url(#paper)"/>'+
    '<rect width="1280" height="900" fill="url(#grid)" opacity=".15"/>'+
    cast(.19,silhouette,'blur')+cast(.14,silhouette)+cast(.42,poly(ground),'contact');
  function volume(p:Point[],z0:number,z1:number,addition:boolean) {
    const sides=visibleFaces(p).map(([a,b])=>{
      const [dx,dd]=minus(b,a),span=Math.hypot(dx,dd),h=z1-z0;
      const [x,y]=project(a,z1);
      const transform=matrix(scale*dx/span,scale*rise*dd/span,0,scale*up,x,y);
      const lum=(dd*.8+dx*.6)/span;
      const bright=lum>0;
      const fill=addition?colors[(night?2:0)+(bright?0:1)]:night?(bright?'#9e9691':'#4c5c72'):(bright?'#dbdcd5':'#9faead');
      const rect=(color:string,attrs='')=>'<rect width="'+f(span)+'" height="'+f(h)+'" fill="'+color+'" '+attrs+'/>';
      return '<g transform="'+transform+'">'+
        rect(fill,'stroke="'+fill+'" stroke-width="'+f(.7/scale)+'"')+
        rect('url(#faces)', 'opacity="'+(addition ? .15 : .22)+'"')+
        rect(lum>0?'#fff8da':'#12243a','opacity="'+f(Math.abs(lum)*.13)+'"')+
        (addition&&material!=='white'?rect('url(#skin)'):'')+
        '<path d="M0 0H'+f(span)+'" stroke="#fffdf2" stroke-width="'+f(1.65/scale)+'" opacity=".7"/></g>';
    }).join('');
    const face=poly(plan(p,z1),'fill="'+(addition?'url(#top)':night?'#aeb8c6':'#e1e3dd')+'" stroke="'+(night?'#eadacc':'#fffcf4')+'" stroke-width="1.2"');
    return sides+face;
  }
  const podium=lower?volume(block,0,lower,false)+'<g clip-path="url(#clip)">'+
    cast(.35,shadow(plan(upper,lower),height-lower))+cast(.55,poly(plan(upper,lower)),'contact')+'</g>':'';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="900" viewBox="0 0 1280 900">'+
    defs+plane+podium+volume(upper,lower,height,true)+'</svg>';
}
