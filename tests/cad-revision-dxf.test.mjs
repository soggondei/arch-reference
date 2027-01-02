import assert from 'node:assert/strict';
import test from 'node:test';
import {revisionDxfGeometry as draw} from '../lib/cad-revision-dxf.ts';

const layout={floor:'1F',bounds:[-13000,-1000,-2300,7000],context:[[-10100,-200,-9200,-200,-9200,0]]};
const next={floor:'4F+5F',bounds:[-13000,7200,-2300,16200],context:[]};
const mark={id:3,floor:'1F',kind:'벽체',action:'이동',before:[-8600,-300,-8600,100],after:[-8200,-300,-8200,100]};

test('R12 overlay preserves WCS lines, shared-floor labels, units and visible layers',()=>{
  const dxf=draw([layout,next],[mark,{...mark,id:18,floor:next.floor,before:[],after:[-8000,8300]}]);
  assert.ok([...dxf].every(c=>c==='\n'||c==='\r'||c>=' '&&c<='~'));
  const tags=dxf.trimEnd().split('\r\n');
  assert.equal(tags.length%2,0);
  tags.forEach((v,i)=>{if(i%2===0)assert.match(v,/^\d+$/);});
  assert.ok(dxf.includes('$ACADVER\r\n1\r\nAC1009\r\n'));
  assert.ok(dxf.endsWith('0\r\nENDSEC\r\n0\r\nEOF\r\n'));
  assert.equal(dxf.match(/\r\nENDSEC\r\n/g)?.length,4);
  const rows=tags.join('|');
  for(const [name,color] of [['BASE',8],['OLD',30],['NEW',3],['PIN',1],['ID',-4]])
    assert.ok(rows.includes('LAYER|2|LV616-'+name+'|70|0|62|'+color+'|'));
  assert.ok(rows.includes('LINE|8|LV616-BASE|10|-10100|20|-200|30|0|11|-9200|21|-200|'));
  assert.ok(rows.includes('LINE|8|LV616-OLD|10|-8600|20|-300|'));
  assert.ok(rows.includes('LINE|8|LV616-NEW|10|-8200|20|-300|'));
  assert.ok(rows.includes('CIRCLE|8|LV616-PIN|10|-8000|20|8300|'));
  assert.ok(rows.includes('D03 WALL MOVE'));
  assert.ok(rows.includes('FLOOR 4F+5F'));
  assert.ok(rows.includes('WCS mm'));
  assert.ok(!rows.includes('LWPOLYLINE'));
  assert.ok(+tags[tags.indexOf('$EXTMIN')+4]<-1000);
  assert.ok(+tags[tags.indexOf('$EXTMAX')+4]>16200);
});

test('deleted items are marked at the old position and raw CAD text cannot become DXF tags',()=>{
  const d=draw([layout],[{...mark,kind:'\r\n0\r\nINSERT',action:'injected',after:[]}]);
  assert.ok(d.includes('CIRCLE\r\n8\r\nLV616-PIN\r\n10\r\n-8600\r\n20\r\n-300\r\n'));
  assert.ok(d.includes('D03 ITEM CHANGE'));
  assert.ok(!/INSERT|injected/.test(d));
  assert.ok(draw([layout],[]).includes('0 CHANGES'));
});

test('invalid floor references, repeated IDs, missing or malformed geometry are rejected',()=>{
  for(const m of [{id:0},{floor:'3F'},{before:[1,2,3]},{after:[1,NaN]},{before:[],after:[]}])
    assert.throws(()=>draw([layout],[{...mark,...m}]));
  assert.throws(()=>draw([layout],[mark,mark]));
  assert.throws(()=>draw([layout,layout],[]));
  assert.throws(()=>draw([],[]));
  for(const patch of [{floor:'1F\r\n0'},{bounds:[0,0,5000,Infinity]},{context:[[1,2,'3',4]]},{context:[[NaN,2]]}])
    assert.throws(()=>draw([{...layout,...patch}],[]));
});
