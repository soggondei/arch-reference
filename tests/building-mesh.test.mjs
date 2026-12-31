import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hook=registerHooks({
  resolve(name,ctx,next){return next(name==='./design-mass'?'./design-mass.ts':name,ctx);}
});
const {buildMesh,exportGlb,exportBuildingDxf}=await import('../lib/building-mesh.ts');
hook.deregister();

const plan=[[0,0],[3,0],[8,0],[8,5],[0,5]];
const base={floor:1,ring:plan,openings:[],handles:[],basis:'test',bottom:0,top:3,role:'existing'};
const addition={...base,floor:2,bottom:3,top:6,role:'addition'};
const opening={a:[4,0],b:[2,0],kind:'window',handle:'A'};
const near=(a,b,eps=1e-7)=>assert.ok(Math.abs(a-b)<eps,a+' differs from '+b);
const xyz=(m,g)=>m.positions.slice(3*g.start,3*(g.start+g.count));
const axis=(p,n)=>p.filter((_,i)=>i%3===n);
const shift=(p,x,y)=>p.map(([u,v])=>[x+u,y+v]);

// Compute signed volume from the unindexed triangles, independently of
// the generator. Also check for degenerate faces and inverted normals.
function inspect({positions:p,normals:n,colors:c}){
  assert.equal(p.length%9,0);
  assert.equal(p.length,n.length);
  assert.equal(p.length,c.length);
  assert.ok(c.every(k=>k>=0&&k<=1));
  let volume=0;
  const up=new Map(),down=new Map();
  for(let i=0;i<p.length;i+=9){
    const [x,y,z]=p.slice(i,i+3);
    const a=p[i+3]-x,b=p[i+4]-y,d=p[i+5]-z;
    const e=p[i+6]-x,f=p[i+7]-y,g=p[i+8]-z;
    const normal=[b*g-d*f,d*e-a*g,a*f-b*e];
    const twiceArea=Math.hypot(...normal);
    assert.ok(twiceArea>1e-10);
    for(let j=0;j<9;j++)near(n[i+j],normal[j%3]/twiceArea);
    volume+=(normal[0]*x+normal[1]*y+normal[2]*z)/6;
    if(Math.abs(normal[2])===twiceArea){
      const horizontal=normal[2]>0?up:down;
      horizontal.set(z,(horizontal.get(z)??0)+twiceArea/2);
    }
  }
  return {volume,up,down};
}

test('concave setback has only exposed roofs and hanging soffits at the shared level',()=>{
  const first={...base,ring:[[0,0],[0,5],[3,5],[3,2],[8,2],[8,0],[0,0]]}; // 25 m²
  const last={...addition,ring:[[1,1],[7,1],[7,4],[1,4]]}; // 18 m², 10 m² overlap
  const levels=[last,first],copy=structuredClone(levels);
  const m=buildMesh(levels,'stone');
  const {volume,up,down}=inspect(m);
  near(volume,129);
  near(down.get(0),25);
  near(up.get(3),15);
  near(down.get(3),8);
  near(up.get(6),18);
  assert.deepEqual(levels,copy);
  assert.deepEqual(m,buildMesh([first,last],'stone'));
  assert.ok(!m.groups.some(g=>g.surface==='glass'||g.surface==='frame'));
});

test('intersecting oblique edges and coincident floor plans produce no doubled horizontal caps',()=>{
  const first={...base,ring:[[0,0],[4,0],[2,4]]};
  const last={...addition,ring:[[0,4],[2,0],[4,4]]};
  const {volume,up,down}=inspect(buildMesh([first,last],'metal'));
  near(volume,48);
  near(up.get(3),4);
  near(down.get(3),4);
  const same=inspect(buildMesh([base,addition],'white'));
  assert.deepEqual(Array.from(same.up.keys()),[6]);
  assert.deepEqual(Array.from(same.down.keys()),[0]);
});

test('only specified openings cut the envelope, with the requested sill, head and physical recess',()=>{
  for(const kind of ['window','door']){
    const m=buildMesh([{...base,openings:[{...opening,kind}]}],'white');
    const sill=kind==='door'?0:.9;
    near(inspect(m).volume,120-2*(2.4-sill)*.11);
    const frame=xyz(m,m.groups.find(g=>g.surface==='frame'));
    near(Math.min(...axis(frame,0)),2);
    near(Math.max(...axis(frame,0)),4);
    near(Math.min(...axis(frame,2)),sill);
    near(Math.max(...axis(frame,2)),2.4);
    assert.ok(axis(frame,1).every(y=>y===.11));
    const g=m.groups.find(g=>g.surface==='glass');
    assert.equal(g.count,12);
    near(m.normals[3*g.start+1],-1);
    assert.ok(axis(xyz(m,g),1).every(y=>y===.11));
  }
});

test('finishes change only design surfaces, preserving existing geometry and true offsets',()=>{
  const last={...addition,ring:shift(plan,1,0)};
  const palette=new Set();
  for(const finish of ['brick','stone','metal','white']){
    const m=buildMesh([base,last],finish);
    const wall=m.groups.find(g=>g.role==='addition'&&g.surface==='wall');
    palette.add(m.colors.slice(3*wall.start,3*wall.start+3).join());
    near(inspect(m).volume,240);
    assert.ok(m.positions.length/9<15000);
    const first=m.groups.find(g=>g.role==='existing'&&g.surface==='wall');
    near(m.colors[first.start*3],.81);
    near(buildMesh([base,last],finish,'brick').colors[first.start*3],.69);
    near(Math.max(...axis(m.positions,0)),9);
  }
  assert.equal(palette.size,4);
});

test('malformed contours, vertically overlapping floors, overlapping or detached windows are rejected',()=>{
  for(const levels of [[],[base,base],[{...base,top:NaN}],[{...base,ring:[[0,0],[3,2],[3,0],[0,2]]}],
      [{...base,openings:[opening,opening]}],[{...base,openings:[{...opening,a:[1,2],b:[5,2]}]}]]){
    assert.throws(()=>buildMesh(levels,'stone'));
  }
  for(const fn of [exportGlb,exportBuildingDxf])assert.throws(()=>fn({positions:[],normals:[],colors:[]}));
});

test('GLB is self-contained, grouped by storey, Y-up in metres with linear vertex colors',()=>{
  const levels=[{...base,openings:[opening]},addition];
  const m=buildMesh(levels,'stone');
  const bytes=exportGlb(m),header=new DataView(bytes.buffer),u=i=>header.getUint32(i,true);
  assert.equal(u(0),0x46546c67);
  assert.equal(u(4),2);
  assert.equal(u(8),bytes.length);
  assert.equal(u(16),0x4e4f534a);
  const end=20+u(12),doc=JSON.parse(new TextDecoder().decode(bytes.subarray(20,end)));
  assert.equal(u(end+4),0x004e4942);
  assert.equal(u(end),doc.buffers[0].byteLength);
  assert.equal(end+8+u(end),bytes.length);
  assert.equal(doc.buffers[0].uri,undefined);
  assert.equal(doc.meshes.length,2);
  assert.ok(doc.materials.find(m=>m.name==='glass'));
  const prim=doc.meshes.flatMap(m=>m.primitives);
  assert.equal(prim.length,m.groups.length);
  for(const [i,g] of m.groups.entries()){
    const attr=prim[i].attributes;
    const read=key=>{
      const accessor=doc.accessors[attr[key]];
      const view=doc.bufferViews[accessor.bufferView];
      assert.equal(accessor.count,g.count);
      assert.ok(accessor.byteOffset+12*g.count<=view.byteLength);
      const values=new Float32Array(bytes.buffer,end+8+view.byteOffset+accessor.byteOffset,g.count*3);
      if(key==='POSITION')for(let j=0;j<3;j++){
        near(Math.min(...axis(values,j)),accessor.min[j]);
        near(Math.max(...axis(values,j)),accessor.max[j]);
      }
      return values;
    };
    const pos=read('POSITION'),norm=read('NORMAL'),rgb=read('COLOR_0');
    for(let j=0;j<g.count*3;j+=3){
      const k=3*g.start+j;
      for(const [source,out] of [[m.positions,pos],[m.normals,norm]]){
        near(out[j],source[k],1e-5);
        near(out[j+1],source[k+2],1e-5);
        near(out[j+2],-source[k+1],1e-5);
      }
      near(rgb[j],((m.colors[k]+.055)/1.055)**2.4);
    }
  }
});

test('CAD DXF contains one Z-up 3DFACE per triangle on role and surface layers, in millimetres',()=>{
  const m=buildMesh([{...base,ring:shift(plan,10001,-72345)}],'white');
  const dxf=exportBuildingDxf(m);
  assert.ok(dxf.includes('$INSUNITS\r\n70\r\n4\r\n'));
  assert.ok(dxf.endsWith('0\r\nEOF\r\n'));
  assert.ok(dxf.includes('LV-EXISTING-1F-ROOF'));
  const faces=dxf.split('0\r\n3DFACE\r\n').slice(1);
  assert.equal(faces.length,m.positions.length/9);
  for(const [i,face] of faces.entries()){
    const fields=face.split('\r\n');
    const row=new Map();
    for(let k=0;k<fields.length;k+=2)row.set(Number(fields[k]),fields[k+1]);
    for(let j=0;j<4;j++)for(let a=0;a<3;a++){
      near(Number(row.get(10*(a+1)+j)),m.positions[i*9+Math.min(j,2)*3+a]*1000,1e-5);
    }
  }
});
