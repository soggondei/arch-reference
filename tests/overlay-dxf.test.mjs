import test from 'node:test';
import assert from 'node:assert/strict';
import { revisionDxf } from '../lib/overlay-dxf.ts';
import { reviewOverlay, ringArea } from '../lib/overlay-geometry.ts';

// Synthetic non-rectangular plot. The map corner is deliberately not exactly
// where the fitted CAD vertex projects, and the CAD winding is reversed.
const plot = [[0,0],[12,0],[12,11],[5,14],[0,11]];
const toMap = ([x,y]) => [x+200000,y+550000];
const toCad = ([x,y]) => [708.34+x*.8+y*.6,-308.82-x*.6+y*.8];
const siteRing = plot.map(toCad).reverse();
const map = {
  ring: [[.08,.03],[6,.015],...plot.slice(1)].map(toMap),
  near: [], limits: [{id:'L',points:[[11,0],[11,11]].map(toMap)}],
};
const site = {ring:siteRing,area:ringArea(siteRing)};
const shape = (kind,handle,pts) => ({kind,handle,layer:'PRIVATE-LAYER',points:pts.map(toCad)});
function plan(x) {
  const {output,message} = reviewOverlay(map,site,[
    shape('기둥','DEAD',[[x,1],[x,1.25],[x-.25,1.25],[x-.25,1],[x,1]]),
    shape('벽체선','BEEF',[[x,1],[x,8]]),
    shape('외곽','FACE',[[2,1],[x,1],[x,8],[2,8],[2,1]]),
  ]);
  assert.ok(output,message);
  return output;
}
const before = plan(11.8), after = plan(10.7);
const produce = (o={}) => revisionDxf({before,after,scale:.001,label:'Option A',...o});
function read(src) {
  const lines=src.slice(0,-2).split('\r\n');
  assert.equal(lines.length%2,0);
  const pairs=[];
  for (let i=0;i<lines.length;i+=2) {
    assert.match(lines[i],/^\d+$/);
    pairs.push([Number(lines[i]),lines[i+1]]);
  }
  const records=[];
  for (const [key,val] of pairs) {
    if (key===0 || key===9) records.push({type:val,fields:{}});
    else (records.at(-1).fields[key]??=[]).push(val);
  }
  function field(record,code) {
    const values = record.fields[code];
    assert.equal(values?.length,1,record.type+' / '+code);
    return values[0];
  }
  const one = type => records.find(r=>r.type===type);
  const header = (type,code) => Number(field(one(type),code));
  const paths = records.filter(r=>r.type==='LWPOLYLINE');
  const get = layer => {
    const r=paths.find(p=>field(p,8)===layer);
    assert.ok(r,layer);
    return r.fields[10].map((x,i)=>[Number(x),Number(r.fields[20][i])]);
  };
  return {records,paths,get,field,one,header};
}
function same(actual,expected) {
  assert.equal(actual.length,expected.length);
  actual.forEach(([x,y],i)=>{
    assert.ok(Math.hypot(x-expected[i][0],y-expected[i][1])<.000002);
  });
}

test('DXF inverse transform preserves CAD units, residual, winding, original and proposed shapes',()=>{
  assert.ok(before.fit.max>.02);
  for (const [scale,units] of [[1,6],[.01,5],[.001,4],[.0254,1],[.3048,2]]) {
    const {get,header}=read(produce({scale}));
    const raw=([x,y])=>[x/scale,y/scale];
    const cad=p=>raw(toCad(p));
    assert.equal(header('$INSUNITS',70),units);
    same(get('LV-CAD-SITE'),siteRing.map(raw));
    same(get('LV-OLD-FACE'),[[11.8,1],[11.8,8]].map(cad));
    same(get('LV-NEW-WALL'),[[10.7,1],[10.7,8]].map(cad));
    same(get('LV-NEW-COL'),[[10.7,1],[10.7,1.25],[10.45,1.25],[10.45,1]].map(cad));
    const project=([x,y])=>before.fit.project([x*scale,y*scale]);
    same(get('LV-MAP').map(project),map.ring);
    same(get('LV-LIMIT').map(project),map.limits[0].points);
  }
});

test('DXF model space contains explicit visible layers, valid ownership and a centered viewport',()=>{
  const {records,paths,one,header,field}=read(produce());
  assert.equal(records.at(-1).type,'EOF');
  assert.equal(records.filter(r=>r.type==='SECTION').length,records.filter(r=>r.type==='ENDSEC').length);
  const handles=records.flatMap(r=>r.fields[5]??[]);
  assert.equal(handles.length,new Set(handles).size);
  for (const r of records) if (r.fields[330]) {
    const owner=field(r,330);
    assert.ok(owner==='0'||handles.includes(owner));
  }
  assert.equal(paths.length,9);
  const names=records.filter(r=>r.type==='LAYER').map(r=>field(r,2));
  const x0=header('$EXTMIN',10),x1=header('$EXTMAX',10),y0=header('$EXTMIN',20),y1=header('$EXTMAX',20);
  const vp=one('VPORT');
  assert.equal(field(vp,2),'*ACTIVE');
  same([[Number(field(vp,12)),Number(field(vp,22))]],[[(x0+x1)/2,(y0+y1)/2]]);
  assert.ok(Number(field(vp,40))>=Math.max(y1-y0,x1-x0));
  for (const r of paths) {
    const layer=field(r,8);
    assert.ok(names.includes(layer));
    assert.equal(+field(r,90),r.fields[10].length);
    assert.equal(+field(r,90),r.fields[20].length);
    assert.equal(+field(r,70),/LIMIT|WALL|FACE/.test(layer)?0:1);
    assert.ok(r.fields[10].every(x=>+x>=x0 && +x<=x1));
    assert.ok(r.fields[20].every(y=>+y>=y0 && +y<=y1));
  }
  const text=records.filter(r=>r.type==='TEXT');
  assert.ok(text.every(r=>+field(r,10)>Math.max(...paths.flatMap(p=>p.fields[10].map(Number)))));
  assert.ok(text.some(r=>field(r,1).includes('NOT FOR CONSTRUCTION')));
  assert.ok(text.some(r=>field(r,1).includes('Option A')));
});

test('untrusted names, handles, CAD control sequences and invalid coordinates cannot leak into export',()=>{
  const src=produce({label:'제목\r\n0\r\nINSERT\r\n2\r\nXREF%<bad>'});
  assert.doesNotMatch(src,/[^ -~\r\n]|PRIVATE-LAYER|DEAD|BEEF|INSERT|XREF|%<bad>/);
  assert.equal(read(src).paths.length,9);
  for(const scale of [0,.1,Infinity,NaN]) assert.throws(()=>produce({scale}));
  const bad={...after,mapped:structuredClone(after.mapped)};
  bad.mapped[0].points[0][0]=NaN;
  assert.throws(()=>produce({after:bad}));
  assert.throws(()=>produce({after:{...after,base:[[0,0]]}}));
});

test('measured outlines lead the model as closed CAD-unit polylines with separate layers and m2 legends',()=>{
  const outer=[[2,1],[10.7,1],[10.7,8],[2,8]].map(toCad);
  const floor=[[2.3,1.3],[10.4,1.3],[10.4,7.6],[7,7.6],[7,7.7],[2.3,7.7]].map(toCad);
  for(const [scale,basis,desc] of [[.001,'columns','COL AXES'],[1,'walls','WALL AXES'],[.01,undefined,'CHECK BASIS']]){
    const src=produce({scale,measurement:{outer,floor,basis}});
    const {paths,get,field,records}=read(src);
    const layers=records.filter(r=>r.type==='LAYER'&&field(r,2).startsWith('LV-MEAS-'));
    assert.equal(layers.length,2);
    assert.notEqual(field(layers[0],62),field(layers[1],62));
    for (const [i,expected] of [outer,floor].entries()){
      const layer=['LV-MEAS-OUTER','LV-MEAS-FLOOR'][i];
      assert.equal(field(paths[i],8),layer);
      assert.equal(field(paths[i],70),'1');
      assert.equal(Number(field(paths[i],90)),expected.length);
      assert.equal(paths.filter(p=>field(p,8)===layer).length,1);
      same(get(layer),expected.map(([x,y])=>[x/scale,y/scale]));
      const area=ringArea(get(layer))*scale*scale;
      assert.ok(Math.abs(area-ringArea(expected))<1e-7);
      assert.ok(src.includes(area.toFixed(4)+' m2'));
    }
    assert.ok(src.includes(desc));
    assert.equal(paths.filter(r=>field(r,8)==='LV-OLD-RING').length,1);
    assert.equal(paths.filter(r=>field(r,8)==='LV-NEW-FOOTPRINT').length,0);
  }
});

test('unavailable floor stays absent and no extra measurement layers are emitted in legacy exports',()=>{
  const outer=[[2,1],[10.7,1],[10.7,8],[2,8]].map(toCad);
  const src=produce({measurement:{outer}});
  assert.match(src,/LV-MEAS-OUTER/);
  assert.doesNotMatch(src,/LV-MEAS-FLOOR|FLOOR EST/);
  assert.doesNotMatch(produce(),/LV-MEAS-/);
  for(const floor of [[],outer.slice(0,2),[...outer,outer[0]],[[0,0],[1,1],[2,2]],[[0,0],[1,1],[NaN,1]],[[0,0],[100,0],[0,100]]]){
    assert.throws(()=>produce({measurement:{outer,floor}}));
  }
});
