import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hooks=registerHooks({resolve:(s,c,next)=>next(/^\.\/(building-mesh|design-mass|cad-edit-dxf)$/.test(s)?s+'.ts':s,c)});
const {planMesh,planDxf}=await import('../lib/cad-plan-export.ts');
const {exportGlb}=await import('../lib/building-mesh.ts');
hooks.deregister();

function sample(x=6,y=1.8,door=7){
  const walls=[{x0:x-.2,x1:x,y0:.2,y1:y+.2},{x0:x,x1:door,y0:y,y1:y+.2},
    {x0:door+.8,x1:8.8,y0:y,y1:y+.2}];
  const roomArea=(8.8-x)*(y-.2),usableArea=8.6*4.6-3.5*1.3;
  const wallArea=walls.reduce((a,b)=>a+(b.x1-b.x0)*(b.y1-b.y0),0);
  return {plan:'A',floor:4,bottom:11,height:3.6,wallHeight:2.7,doorHeight:2.1,
    t:.2,shell:.2,room:{x0:x,y0:.2,x1:8.8,y1:y},stair:{x0:.2,x1:3.7,y0:3.5,y1:4.8},
    entry:{x:2,width:.8},door:{x:door,width:.8},walls,
    outer:[[0,0],[9,0],[9,5],[0,5]],inner:[[.2,.2],[8.8,.2],[8.8,4.8],[.2,4.8]],
    usable:[[.2,.2],[8.8,.2],[8.8,4.8],[3.7,4.8],[3.7,3.5],[.2,3.5]],
    roomArea,wallArea,thresholdArea:.16,usableArea,add:37,storageArea:usableArea-wallArea-roomArea-.16,
    notes:['private text']};
}

function roofAt({positions, normals},x,y){
  // Highest visible horizontal plane at interior test points.
  const z=[];
  for(let i=0;i<positions.length;i+=9){
    if(normals[i+2]!==1)continue;
    const [a,b,h,c,d,,e,f]=positions.slice(i,i+9);
    if(Math.min(a,c,e)<x&&x<Math.max(a,c,e)&&Math.min(b,d,f)<y&&y<Math.max(b,d,f))z.push(h);
  }
  return Math.max(...z);
}

test('cutaway has dynamic jambs, lintel voids and a moving inward leaf in absolute XYZ',()=>{
  const p=sample(),copy=structuredClone(p),m=planMesh(p),move=planMesh(sample(6,1.8,6.6));
  assert.deepEqual(p,copy);
  assert.equal(m.positions.length,m.normals.length);
  assert.equal(m.positions.length,m.colors.length);
  assert.equal(roofAt(m,7.02,1.57),13.075);
  assert.equal(roofAt(move,7.02,1.57),11);
  assert.equal(roofAt(move,6.62,1.57),13.075);
  assert.equal(roofAt(m,5.9,.9),13.7);
  assert.equal(roofAt(planMesh(sample(5.7)),5.9,.9),11);
  assert.equal(roofAt(m,6.41,1.9),13.7);
  assert.equal(roofAt(planMesh(sample(6,2.1)),6.41,1.9),11);
  assert.equal(roofAt(m,4.95,.06),11.3);
  let soffit=0;
  for(let k=0;k<m.positions.length;k+=9)if(m.normals[k+2]===-1&&m.positions[k+2]===13.1){
    const [a,b,,c,d,,e,f]=m.positions.slice(k,k+9);
    soffit+=Math.abs((c-a)*(f-b)-(d-b)*(e-a))/2;
  }
  assert.ok(Math.abs(soffit-.32)<1e-8);
  const glb=exportGlb(m),size=new DataView(glb.buffer).getUint32(12,true);
  const data=JSON.parse(new TextDecoder().decode(glb.slice(20,20+size)));
  assert.equal(data.nodes[0].name,'ADDITION-4F');
  assert.ok(Math.abs(data.accessors[0].min[1]-10.9)<1e-5);
  assert.ok(Math.abs(data.accessors[0].max[1]-13.7)<1e-5);
});

test('editable comparison DXF retains revised coordinates, fixed stair, door arcs and areas',()=>{
  const a=sample(),b=sample(5.7,2.1,6.6),doc=planDxf(a,b);
  assert.match(doc,/\$INSUNITS\r\n70\r\n4\r\n/);
  assert.ok(!doc.includes('private text'));
  const items=doc.split('\r\nENTITIES\r\n')[1].split('\r\n0\r\nENDSEC')[0].split(/\r\n0\r\n(?=ARC|TEXT|LWPOLYLINE)/);
  assert.equal(items.filter(t=>t.includes('LV-NEW-WALL')).length,3);
  assert.equal(items.filter(t=>t.includes('AcDbArc')).length,4);
  const arc=items.find(t=>t.includes('LV-NEW-DOOR')&&t.includes('AcDbArc'));
  assert.ok(arc.includes('\r\n10\r\n6600\r\n20\r\n2100\r\n'));
  assert.ok(arc.includes('\r\n40\r\n800\r\n'));
  assert.ok(doc.includes('WC CLEAR 3100 x 1900'));
  assert.ok(doc.includes('WC 5.890'));
  assert.ok(doc.includes('LEFT JAMB OFFSET 900'));
});

test('rejects invalid geometry and unrelated floor comparisons',()=>{
  const a=sample();
  assert.throws(()=>planDxf(a,{...a,plan:'B'}));
  assert.throws(()=>planDxf(a,{...a,outer:[...a.outer,[1,2]]}));
  assert.throws(()=>planMesh({...a,doorHeight:3}));
  assert.throws(()=>planMesh({...a,door:{x:8.6,width:.8}}));
  assert.throws(()=>planMesh({...a,storageArea:NaN}));
  assert.throws(()=>planMesh({...a,outer:[[0,0],[9,0],[9,5],[.5,5]]}));
});
