import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hook=registerHooks({resolve:(s,c,n)=>n(/^\.\/(facade-design|building-mesh|design-mass)$/.test(s)?s+'.ts':s,c)});
const {facadePair}=await import('../lib/facade-series.ts');
const {exportEditIfc}=await import('../lib/cad-edit-ifc.ts');
hook.deregister();

function fixtures(pattern='vertical'){
  const part=(id,x)=>({id,add:42,floors:[{role:'addition',floor:4,bottom:11.2,top:15.2,openings:[],
    handles:["file'name"],ring:[[2,3],[x,3],[x,8],[7,8],[7,8.1],[2,8.1]]}]});
  const study={count:3,models:[{id:'Before'},part('A',12),part('B',13)]};
  return facadePair(study,{corner:0,front:false},{finish:'brick',pattern}).designs;
}

test('IFC4 groups only the proposed envelope in one storey and references all window fills',()=>{
  for(const pattern of ['vertical','ribbon','screen'])for(const d of fixtures(pattern)){
    const input=structuredClone(d),src=exportEditIfc(d);
    assert.deepEqual(d,input);
    assert.ok(src.includes("FILE_SCHEMA(('IFC4'));"));
    assert.ok(src.endsWith('END-ISO-10303-21;\r\n'));
    assert.ok(src.includes("'Option "+d.model.id+"'"));
    assert.match(src,/IFCBUILDINGSTOREY\(.+'L4 addition',.+\.ELEMENT\.,11\.2\);/);
    assert.ok(src.includes('IFCCARTESIANPOINT((0.,0.,11.2))'));
    assert.ok(src.includes('IFCCARTESIANPOINT((2.,3.,0.))'));
    assert.ok(src.includes("IFCMATERIAL('Brick'"));
    assert.doesNotMatch(src,/file'name|Infinity|NaN|undefined/);
    const entries=src.split('\r\n').filter(l=>l.startsWith('#'));
    const ids=new Map(entries.map(line=>line.split('=')));
    assert.equal(ids.size,entries.length);
    const all=name=>[...ids].filter(([,expr])=>expr.startsWith('IFC'+name+'('));
    const guids=entries.flatMap(l=>l.match(/\('[0-3][0-9a-zA-Z_$]{21}',/g)??[]);
    assert.equal(guids.length,new Set(guids).size);
    assert.ok(guids.length>d.stats.count*4);
    for(const ref of src.match(/#\d+/g))assert.ok(ids.has(ref),ref);
    assert.equal(all('BUILDINGSTOREY').length,1);
    assert.equal(all('WALL').length,6);
    const windows=all('WINDOW'),openings=all('OPENINGELEMENT');
    assert.equal(windows.length,d.stats.count);
    assert.equal(openings.length,d.stats.count);
    const contained=all('RELCONTAINEDINSPATIALSTRUCTURE')[0][1].match(/#\d+/g);
    let area=0;
    for(const [index,[win,expr]] of windows.entries()){
      const opening=openings[index][0];
      assert.ok(contained.includes(win)&&!contained.includes(opening));
      assert.equal(all('RELFILLSELEMENT').filter(([,e])=>e.endsWith(','+opening+','+win+');')).length,1);
      const match=all('RELVOIDSELEMENT').find(([,e])=>e.endsWith(','+opening+');'));
      assert.ok(all('WALL').some(([ref])=>match[1].endsWith(','+ref+','+opening+');')));
      assert.ok(expr.includes("'W"+String(index+1).padStart(2,'0')+"'"));
      const [,h,w]=expr.match(/,([\d.]+),([\d.]+),\.WINDOW\.,/);
      area+=Number(h)*Number(w);
    }
    assert.ok(Math.abs(area-d.stats.area)<1e-6);
    assert.equal(all('EXTRUDEDAREASOLID').length,6+2*windows.length);
  }
});

test('IFC4 uses the edited sill and height, rejects stale dimensions and clashes',()=>{
  const [d]=fixtures('ribbon'),openings=d.model.floors.at(-1).openings;
  for(const o of openings)Object.assign(o.section,{sill:1.125,head:2.875});
  assert.throws(()=>exportEditIfc(d));
  d.stats.area=openings.reduce((a,o)=>a+1.75*Math.hypot(o.b[0]-o.a[0],o.b[1]-o.a[1]),0);
  const src=exportEditIfc(d);
  assert.match(src,/IFCWINDOW\(.+,1\.75,[\d.]+,\.WINDOW\.,/);
  assert.match(src,/'SillHeight',\$,IFCLENGTHMEASURE\(1\.125\)/);
  openings[0].section.depth=.249;
  assert.throws(()=>exportEditIfc(d));
  openings[0].section.depth=.11;
  openings[0].section.head=4.1;
  assert.throws(()=>exportEditIfc(d));
});
