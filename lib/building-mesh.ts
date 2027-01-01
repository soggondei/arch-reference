import type {Facade,Mesh,Opening,Point3Plan as Point,Storey} from './building-types';
import {massRing} from './design-mass';

type Vec=[number,number,number];
type Color=Vec;
type Surface='wall'|'roof'|'frame'|'glass';
type Group={floor:number;role:Storey['role'];surface:Surface;start:number;count:number};
type Model=Mesh&{groups:Group[]};
type Edge={a:Point;b:Point;dx:number;dy:number;width:number;cuts:Cut[]};
type Cut=Pick<Opening,'kind'|'section'>&{from:number;to:number};
type Quad=(a:Vec,b:Vec,c:Vec,d:Vec,color:Color,material?:Surface)=>void;
const eps=1e-7;
const colors:Record<Facade,Color>={stone:[.83,.76,.65],brick:[.69,.35,.22],metal:[.40,.49,.52],white:[.94,.93,.89]};
const existing:Color=[.81,.795,.75],roof:Color=[.69,.68,.64],frame:Color=[.19,.21,.22];
const tint=(c:Color,k:number):Color=>[Math.min(1,c[0]*k),Math.min(1,c[1]*k),Math.min(1,c[2]*k)];
const fail=():never=>{throw new Error('층별 높이·외곽선과 창호 위치를 확인하세요. 겹치는 층이나 창호는 분리해야 합니다.');};
const point=(a:Point)=>Array.isArray(a)&&a.length===2&&a.every(Number.isFinite);
const next=(ring:Point[],i:number)=>ring[(i+1)%ring.length];

// Retain all original CAD vertices in plan coordinates. Only remove points
// lying on the same straight run, so a window can span a line break.
export function wallRing(points:Point[]){
  const ring=massRing(points);
  return ring.filter(([x,y],i)=>{
    const [a,b]=ring[(i+ring.length-1)%ring.length],[u,v]=next(ring,i);
    return Math.abs((x-a)*(v-y)-(y-b)*(u-x))>1e-10;
  });
}

function walls(ring:Point[],openings:Opening[]){
  const result:Edge[]=ring.map((a,i)=>{
    const b=next(ring,i),x=b[0]-a[0],y=b[1]-a[1],width=Math.hypot(x,y);
    if(width>10000)return fail();
    return {a,b,dx:x/width,dy:y/width,width,cuts:[]};
  });
  for(const o of openings){
    if(!o||!point(o.a)||!point(o.b)||!['window','door'].includes(o.kind))fail();
    const matches=result.flatMap(edge=>{
      const {a:[x,y],dx,dy,width}=edge;
      const project=([u,v]:Point)=>(u-x)*dx+(v-y)*dy;
      const distance=([u,v]:Point)=>Math.abs((u-x)*dy-(v-y)*dx);
      const [l,r]=[project(o.a),project(o.b)].sort((x,y)=>x-y);
      const error=Math.max(distance(o.a),distance(o.b));
      if(error>.050001||l<-.002001||r>width+.002001||r-l<.15999)return [];
      return [{edge,from:Math.max(0,l),to:Math.min(width,r),error}];
    }).sort((a,b)=>a.error-b.error);
    if(!matches.length||matches[1]?.error===matches[0].error)fail();
    const {edge,from,to}=matches[0];
    edge.cuts.push({from,to,kind:o.kind,section:o.section});
  }
  for(const {cuts} of result){
    cuts.sort((a,b)=>a.from-b.from);
    for(let i=1;i<cuts.length;i++)if(cuts[i].from<cuts[i-1].to-eps)fail();
  }
  return result;
}

// Horizontal terrace or soffit. Sweep the difference between the two
// touching plans (including their intersections). This covers stepped,
// concave plans and setbacks without coplanar slab faces inside the model.
function slab(draw:Quad,ring:Point[],z:number,up:boolean,other:Point[]=[]){
  const segments=(p:Point[],mask:number)=>p.flatMap(([x,y],i)=>{
    const [u,v]=next(p,i);
    if(Math.abs(x-u)<eps)return [];
    const slope=(v-y)/(u-x);
    return [{mask,lo:Math.min(x,u),hi:Math.max(x,u),slope,at:(s:number)=>y+(s-x)*slope}];
  });
  const edges=segments(ring,1),above=segments(other,2);
  const xs=new Set([...ring,...other].map(p=>p[0]));
  for(const l of edges)for(const r of above){
    const lo=Math.max(l.lo,r.lo),hi=Math.min(l.hi,r.hi);
    if(hi<=lo||l.slope===r.slope)continue;
    const x=lo+(r.at(lo)-l.at(lo))/(l.slope-r.slope);
    if(x>lo&&x<hi)xs.add(x);
  }
  const all=[...edges,...above],cuts=Array.from(xs).sort((a,b)=>a-b);
  if(cuts.length>4096)fail();
  for(let i=1;i<cuts.length;i++){
    const x=cuts[i-1],u=cuts[i],mid=(x+u)/2;
    if(u-x<=eps)continue;
    const active=all.filter(s=>s.lo<mid&&s.hi>mid).sort((a,b)=>a.at(mid)-b.at(mid));
    let inside=0;
    for(let k=1;k<active.length;k++){
      const low=active[k-1],high=active[k];
      inside^=low.mask;
      if(inside!==1||high.at(mid)-low.at(mid)<=eps)continue;
      const a:Vec=[x,low.at(x),z],b:Vec=[u,low.at(u),z],c:Vec=[u,high.at(u),z],d:Vec=[x,high.at(x),z];
      if(up)draw(a,b,c,d,roof,'roof');
      else draw(d,c,b,a,tint(existing,.72));
    }
  }
}

// Use the same clamped recess, glazing divisions and fins for quantity
// takeoff and mesh generation, including windows next to a short return.
function aperture({from:l,to:r,kind,section}:Cut,width:number,h:number,addition:boolean){
  if(section&&(!addition||kind!=='window'||!Number.isFinite(section.sill+section.head+section.depth)||
    section.sill<0||section.head>h+eps||section.depth<=0||section.depth>.25))fail();
  const sill=section?.sill??(kind==='door'?0:Math.min(.9,h*.4)),head=section?.head??Math.min(h-.10,2.4);
  if(head-sill<.2-eps)fail();
  const d=Math.max(0,Math.min(section?.depth??.11,(r-l)*.2,l*.75,(width-r)*.75));
  const border=Math.min(.055,(r-l)*.12);
  const panels=Math.max(1,Math.min(32,Math.ceil((r-l)/1.5)));
  const fins=section?.fins&&d>.025?Math.min(96,Math.max(1,Math.round((r-l)/.235))):0;
  return {sill,head,d,border,panels,fins};
}

export function additionWalls(level:Storey){
  const h=level.top-level.bottom;
  if(level.role!=='addition'||!Number.isFinite(h)||h<=0||level.openings.some(o=>o.kind!=='window'||!o.section))fail();
  return walls(wallRing(level.ring),level.openings).map(({width,cuts})=>({
    width,openings:cuts.map(cut=>{
      const {head,sill,d,border,panels,fins}=aperture(cut,width,h,true);
      const span=cut.to-cut.from,rise=head-sill;
      return {from:cut.from,sill,span,rise,fins,depth:d,glass:(span-border*(panels+1))*(rise-2*border)};
    })
  }));
}

// Local coordinates along the façade, up from the storey, and inward.
// Recesses are actual gaps in the wall surface, not glass over an opaque wall.
function facade(draw:Quad,edge:Edge,level:Storey,finish:Facade,base:Color){
  const {a,dx,dy,width,cuts}=edge;
  const {bottom,top,role}=level,h=top-bottom;
  const pt=(u:number,v:number,d=0):Vec=>[a[0]+dx*u-dy*d,a[1]+dy*u+dx*d,bottom+v];
  function rect(l:number,r:number,b:number,t:number,d:number,color:Color,surface:Surface='wall'){
    if(r-l>eps&&t-b>eps)draw(pt(l,b,d),pt(r,b,d),pt(r,t,d),pt(l,t,d),color,surface);
  }
  const addition=role==='addition';
  const wall=addition?colors[finish]:base;
  const pitch=finish==='metal' ? .58 : finish==='stone' ? 1.2 : 0;
  const panel=addition&&pitch>0&&width/pitch<100;
  function cladding(l:number,r:number,b:number,t:number,color:Color){
    if(!panel){rect(l,r,b,t,0,color);return;}
    const n=Math.ceil(width/pitch),step=width/n;
    for(let i=Math.floor(l/step);i<n&&i*step<r;i++){
      const u=Math.max(l,i*step),v=Math.min(r,(i+1)*step);
      const joint=i*step+.014;
      rect(u,Math.min(v,joint),b,t,0,tint(color,.61));
      rect(Math.max(u,joint),v,b,t,0,tint(color,1-(i%3)*.021));
    }
  }
  function band(l:number,r:number,b:number,t:number){
    if(r-l<=eps||t-b<=eps)return;
    // Fine bands lie entirely on the supplied envelope, with no projection.
    const line=h-Math.min(.075,h*.05),cap=h-Math.min(.032,h*.02);
    if(addition&&finish==='brick'&&h<8){
      const end=Math.min(t,line);
      for(let i=Math.floor(b/.08);i*.08<end;i++){
        const y=i*.08;
        rect(l,r,Math.max(b,y),Math.min(end,y+.008),0,[.77,.65,.55]);
        rect(l,r,Math.max(b,y+.008),Math.min(end,(i+1)*.08),0,tint(wall,1-(i%5)*.009));
      }
    }else cladding(l,r,b,Math.min(t,line),wall);
    rect(l,r,Math.max(b,line),Math.min(cap,t),0,tint(wall,.57));
    rect(l,r,Math.max(b,cap),t,0,tint(wall,1.07));
  }
  let pos=0;
  for(const cut of cuts){
    const {from:l,to:r,section}=cut;
    const {sill,head,d,border,panels,fins}=aperture(cut,width,h,addition);
    band(pos,l,0,h);band(l,r,0,sill);band(l,r,head,h);
    // Section dimensions and pane divisions are illustrative. Near a
    // return, limit the inset so adjoining corner windows do not cross.
    if(d>eps){
      const reveal=tint(wall,.71);
      draw(pt(l,sill),pt(l,sill,d),pt(l,head,d),pt(l,head),reveal);
      draw(pt(r,sill,d),pt(r,sill),pt(r,head),pt(r,head,d),reveal);
      draw(pt(l,sill),pt(r,sill),pt(r,sill,d),pt(l,sill,d),tint(wall,1.06));
      draw(pt(l,head,d),pt(r,head,d),pt(r,head),pt(l,head),tint(wall,.53));
    }
    const s=sill+border,t=head-border;
    rect(l,r,sill,s,d,frame,'frame');rect(l,r,t,head,d,frame,'frame');
    const step=(r-l)/panels;
    for(let i=0;i<panels;i++){
      const from=l+step*i,to=l+step*(i+1);
      const x=from+(i ? .5 : 1)*border,y=to-(i===panels-1?1:.5)*border;
      rect(from,x,s,t,d,frame,'frame');rect(y,to,s,t,d,frame,'frame');
      rect(x,y,s,t,d,tint(section?[.15,.245,.31]:[.32,.45,.51],1-(i%3)*.04),'glass');
    }
    if(fins){
      // Both edges of each metal fin are inside the recess. The sill and
      // head close the ends. Keep this surface separate from wall finishes.
      const n=fins;
      const front=.012,back=d-.01;
      for(let i=0;i<n;i++){
        const center=l+(i+.5)*(r-l)/n,x=center-.033,y=center+.033;
        rect(x,y,sill,head,front,[.83,.72,.55],'frame');
        draw(pt(x,sill,back),pt(x,sill,front),pt(x,head,front),pt(x,head,back),[.42,.36,.29],'frame');
        draw(pt(y,sill,front),pt(y,sill,back),pt(y,head,back),pt(y,head,front),[.54,.44,.32],'frame');
        draw(pt(y,sill,back),pt(x,sill,back),pt(x,head,back),pt(y,head,back),[.33,.30,.25],'frame');
      }
    }
    pos=r;
  }
  band(pos,width,0,h);
}

/** Unindexed triangles in metres, CAD XYZ (Z up), flat normals, sRGB. */
export function buildMesh(storeys:Storey[],material:Facade,existingFinish:'unknown'|'brick'='unknown'):Model{
  if(!Array.isArray(storeys)||!storeys.length||storeys.length>80||!Object.hasOwn(colors,material))fail();
  const levels=storeys.map(s=>{
    if(!s||!Number.isInteger(s.floor)||!['existing','addition','stair'].includes(s.role)||
      !Array.isArray(s.openings)||s.openings.length>256||!Number.isFinite(s.bottom)||!Number.isFinite(s.top)||
      s.bottom< -1000||s.top>3000||s.top-s.bottom<.05)fail();
    return {...s,ring:wallRing(s.ring)};
  }).sort((a,b)=>a.bottom-b.bottom);
  if(levels.reduce((n,r)=>n+r.openings.length,0)>1200)fail();
  const mesh:Model={positions:[],normals:[],colors:[],groups:[]};
  const {positions,normals,colors:rgb,groups}=mesh;
  levels.forEach((level,i)=>{
    const {floor,role,ring,bottom,top}=level;
    const before=levels[i-1],after=levels[i+1];
    if(before&&before.top>bottom+eps)fail();
    // Gather by surface before packing, so each storey exports only a small
    // number of glTF draw calls even for a long row of glazing.
    const buckets=new Map<Surface,{points:number[];normals:number[];rgb:number[]}>();
    let count=0;
    const draw:Quad=(a,b,c,d,color,material='wall')=>{
      if(++count>25000||positions.length+count*18>1800000)fail();
      let block=buckets.get(material);
      if(!block){block={points:[],normals:[],rgb:[]};buckets.set(material,block);}
      for(const [p,q] of [[b,c],[c,d]]){
        const x=p[0]-a[0],y=p[1]-a[1],z=p[2]-a[2],u=q[0]-a[0],v=q[1]-a[1],w=q[2]-a[2];
        const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u,length=Math.hypot(nx,ny,nz);
        if(length<1e-10)continue;
        block.points.push(...a,...p,...q);
        for(let i=0;i<3;i++){
          block.normals.push(nx/length,ny/length,nz/length);
          block.rgb.push(...color);
        }
      }
    };
    const base=existingFinish==='brick'?colors.brick:existing;
    for(const edge of walls(ring,level.openings))facade(draw,edge,level,material,base);
    slab(draw,ring,top,true,after&&Math.abs(top-after.bottom)<eps?after.ring:[]);
    slab(draw,ring,bottom,false,before&&Math.abs(bottom-before.top)<eps?before.ring:[]);
    for(const [surface,b] of buckets)if(b.points.length){
      groups.push({floor,role,surface,start:positions.length/3,count:b.points.length/3});
      for(const n of b.points)positions.push(n);
      for(const n of b.normals)normals.push(n);
      for(const n of b.rgb)rgb.push(n);
    }
  });
  return mesh;
}

const finishes={
  wall:[.78,0],roof:[.85,0],frame:[.41,.45],glass:[.14,.32]
};
function surfaces(mesh:Mesh):Group[]{
  const n=mesh.positions.length;
  if(!n||n%9||mesh.normals.length!==n||mesh.colors.length!==n||
     !mesh.positions.every(Number.isFinite)||!mesh.normals.every(Number.isFinite)||
     !mesh.colors.every(c=>c>=0&&c<=1))fail();
  const groups=(mesh as Partial<Model>).groups;
  if(!groups)return [{floor:1,role:'existing',surface:'wall',start:0,count:n/3}];
  let next=0;
  for(const {floor,role,surface,start,count} of groups){
    if(!Number.isSafeInteger(floor)||!['existing','addition','stair'].includes(role)||
       !Object.hasOwn(finishes,surface)||start!==next||!Number.isInteger(count)||count%3||count<3)fail();
    next+=count;
  }
  if(next!==n/3)fail();
  return groups;
}

const linear=(c:number)=>c<=.04045 ? c/12.92 : ((c+.055)/1.055)**2.4;
const nameOf=(g:Group)=>g.role.toUpperCase()+'-'+g.floor+'F';
function bounds(points:ArrayLike<number>,start:number,count:number){
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let i=start*3;i<(start+count)*3;i++){
    min[i%3]=Math.min(min[i%3],points[i]);
    max[i%3]=Math.max(max[i%3],points[i]);
  }
  return {min,max};
}

/** Self-contained glTF 2.0. Rotate CAD +Z into +Y without mirroring.
 * For georeferenced plans, store the large offset in node transforms to
 * avoid erasing small façade details when writing single-precision positions.
 */
export function exportGlb(mesh:Mesh):Uint8Array<ArrayBuffer>{
  const groups=surfaces(mesh);
  const {positions:p,normals:n,colors:c}=mesh;
  const ox=Math.abs(p[0])>1000?Math.round(p[0]):0,oy=Math.abs(p[1])>1000?Math.round(p[1]):0;
  const data=new Float32Array(p.length*3);
  for(let i=0;i<p.length;i+=3){
    data.set([p[i]-ox,p[i+2],oy-p[i+1]],i);
    data.set([n[i],n[i+2],-n[i+1]],p.length+i);
    data.set([linear(c[i]),linear(c[i+1]),linear(c[i+2])],p.length*2+i);
  }
  const kinds=Array.from(new Set(groups.map(g=>g.surface)));
  const materials=kinds.map(name=>{
    const [roughnessFactor,metallicFactor]=finishes[name];
    return {name,pbrMetallicRoughness:{roughnessFactor,metallicFactor}};
  });
  const accessors:object[]=[];
  const levels=new Map<string,object[]>();
  for(const g of groups){
    const name=nameOf(g),i=accessors.length;
    const common={componentType:5126,type:'VEC3',byteOffset:g.start*12,count:g.count};
    accessors.push({...common,bufferView:0,...bounds(data,g.start,g.count)},
                   {...common,bufferView:1},{...common,bufferView:2});
    const primitives=levels.get(name)??[];
    primitives.push({attributes:{POSITION:i,NORMAL:i+1,COLOR_0:i+2},material:kinds.indexOf(g.surface)});
    levels.set(name,primitives);
  }
  const meshes=Array.from(levels,([name,primitives])=>({name,primitives}));
  const nodes=meshes.map(({name},mesh)=>({name,mesh,translation:[ox,0,-oy]}));
  const json=new TextEncoder().encode(JSON.stringify({
    asset:{version:'2.0',generator:'LV LAB'},scene:0,scenes:[{nodes:nodes.map(n=>n.mesh)}],
    nodes,meshes,materials,accessors,buffers:[{byteLength:data.byteLength}],
    bufferViews:[0,1,2].map(i=>({buffer:0,target:34962,byteOffset:i*p.length*4,byteLength:p.length*4}))
  }));
  const jsonSize=Math.ceil(json.length/4)*4;
  const bytes=new Uint8Array(28+jsonSize+data.byteLength);
  const header=new DataView(bytes.buffer);
  [0x46546c67,2,bytes.byteLength,jsonSize,0x4e4f534a].forEach((v,i)=>header.setUint32(i*4,v,true));
  bytes.fill(32,20,20+jsonSize);
  bytes.set(json,20);
  header.setUint32(20+jsonSize,data.byteLength,true);
  header.setUint32(24+jsonSize,0x004e4942,true);
  for(let i=0;i<data.length;i++)header.setFloat32(28+jsonSize+i*4,data[i],true);
  return bytes;
}

/** ASCII DXF 2000. Z remains up. Each triangle is an independent 3DFACE
 * on a role/storey/surface layer, with the third vertex repeated as fourth.
 */
export function exportBuildingDxf(mesh:Mesh):string{
  const groups=surfaces(mesh),p=mesh.positions;
  const records:string[]=[];
  const add=(...args:(number|string)[])=>{records.push(args.join('\r\n'));};
  let index=16;
  const id=()=>(index++).toString(16).toUpperCase();
  const model=id(),paper=id();
  const section=(name:string)=>add(0,'SECTION',2,name);
  const end=()=>add(0,'ENDSEC');
  const mm=(v:number)=>Number((v*1000).toFixed(6));
  const {min,max}=bounds(p,0,p.length/3);
  const layer=(g:Group)=>'LV-'+nameOf(g)+'-'+g.surface.toUpperCase();
  const layers=new Map([['0',7]]);
  for(const g of groups)layers.set(layer(g),{wall:g.role==='addition'?30:7,roof:9,glass:151,frame:8}[g.surface]);
  section('HEADER');
  add(9,'$ACADVER',1,'AC1015',9,'$HANDSEED',5,'100000',9,'$INSUNITS',70,4,9,'$MEASUREMENT',70,1,
      9,'$TILEMODE',70,1,9,'$INSBASE',10,0,20,0,30,0,
      9,'$EXTMIN',10,mm(min[0]),20,mm(min[1]),30,mm(min[2]),
      9,'$EXTMAX',10,mm(max[0]),20,mm(max[1]),30,mm(max[2]));
  end();
  section('TABLES');
  function table(type:string,length:number,write:(owner:string)=>void){
    const owner=id();
    add(0,'TABLE',2,type,5,owner,330,0,100,'AcDbSymbolTable',70,length);
    write(owner);
    add(0,'ENDTAB');
  }
  function record(type:string,owner:string,cls:string,name:string,h=id()){
    add(0,type,5,h,330,owner,100,'AcDbSymbolTableRecord',100,cls,2,name,70,0);
  }
  table('VPORT',1,owner=>{
    record('VPORT',owner,'AcDbViewportTableRecord','*ACTIVE');
    add(10,0,20,0,11,1,21,1,12,mm((min[0]+max[0])/2),22,mm((min[1]+max[1])/2),
        13,0,23,0,14,1,24,1,15,1,25,1,16,0,26,0,36,1,17,0,27,0,37,0,
        40,mm(Math.max(max[0]-min[0],max[1]-min[1])*1.2),41,1.5,42,50,71,0,72,1000,73,1,74,3);
  });
  table('LTYPE',3,owner=>{
    for(const name of ['BYBLOCK','BYLAYER','CONTINUOUS']){
      record('LTYPE',owner,'AcDbLinetypeTableRecord',name);
      add(3,'',72,65,73,0,40,0);
    }
  });
  table('LAYER',layers.size,owner=>{
    for(const [name,aci] of layers){
      record('LAYER',owner,'AcDbLayerTableRecord',name);
      add(62,aci,6,'CONTINUOUS');
    }
  });
  const spaces=[[model,'*Model_Space'],[paper,'*Paper_Space']];
  table('BLOCK_RECORD',2,owner=>{
    for(const [h,name] of spaces)record('BLOCK_RECORD',owner,'AcDbBlockTableRecord',name,h);
  });
  end();
  section('BLOCKS');
  for(const [h,name] of spaces){
    add(0,'BLOCK',5,id(),330,h,100,'AcDbEntity',67,Number(h===paper),8,'0',100,'AcDbBlockBegin',
        2,name,70,0,10,0,20,0,30,0,3,name,1,'',
        0,'ENDBLK',5,id(),330,h,100,'AcDbEntity',67,Number(h===paper),8,'0',100,'AcDbBlockEnd');
  }
  end();
  section('ENTITIES');
  for(const g of groups){
    const name=layer(g);
    for(let i=g.start*3;i<(g.start+g.count)*3;i+=9){
      add(0,'3DFACE',5,id(),330,model,100,'AcDbEntity',8,name,100,'AcDbFace');
      for(let j=0;j<4;j++){
        const k=i+Math.min(j,2)*3;
        add(10+j,mm(p[k]),20+j,mm(p[k+1]),30+j,mm(p[k+2]));
      }
      add(70,0);
    }
  }
  end();
  add(0,'EOF');
  return records.join('\r\n')+'\r\n';
}
