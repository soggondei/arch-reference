import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hook=registerHooks({resolve:(s,c,n)=>n(/^\.\/(facade-design|facade-series|building-mesh|design-mass)$/.test(s)?s+'.ts':s,c)});
const {measureLooks,takeoff,estimate,exampleRates,costCsv}=await import('../lib/facade-cost.ts');
const {facadePair}=await import('../lib/facade-series.ts');
const {buildMesh}=await import('../lib/building-mesh.ts');
hook.deregister();
const pose={front:true,corner:0};
function sample(){
  const floor=(y)=>({role:'addition',floor:3,bottom:6,top:9.5,openings:[],basis:'test',handles:[],
    ring:[[1,y],[10,y],[10,6],[4,6],[4,6.1],[1,6.1]]});
  return {count:2,models:[{id:'Before',floors:[]},{id:'A',add:34,floors:[floor(1)]},{id:'B',add:36,floors:[floor(.8)]}]};
}
test('every estimate retains full perimeter including small steps, deducts openings only once and matches mesh areas',()=>{
  const study=sample(),before=structuredClone(study),q=measureLooks(study,pose);
  assert.deepEqual(study,before);
  assert.equal(q.length,8);
  for(const item of q){
    assert.equal(item.perimeter,item.plan==='A'?28.2:28.6);
    assert.equal(item.gross,item.plan==='A'?98.7:100.1);
    assert.ok(Math.abs(item.net+item.windows-item.gross)<1e-6);
    assert.ok(Math.abs(item.clad-item.net-item.returns)<1e-6);
    assert.ok(item.glass<item.windows&&item.glass>0);
    const level=facadePair(study,pose,item).designs.find(d=>d.model.id===item.plan).model.floors[0];
    const {positions:p,groups}=buildMesh([level],item.finish);
    for(const surface of ['glass','wall']){
      const group=groups.find(g=>g.surface===surface);
      let area=0;
      for(let i=group.start*3;i<3*(group.start+group.count);i+=9){
        const [x,y,z,u,v,w,a,b,c]=p.slice(i,i+9);
        area+=Math.hypot((v-y)*(c-z)-(w-z)*(b-y),(w-z)*(a-x)-(u-x)*(c-z),(u-x)*(b-y)-(v-y)*(a-x))/2;
      }
      if(surface==='wall')area-=item.plan==='A'?45.3:47.1; // subtract soffit
      assert.ok(Math.abs(area-(surface==='glass'?item.glass:item.clad))<1e-5,surface+' '+item.key+' '+area);
    }
  }
  assert.equal(q[2].windows,q[6].windows);
  assert.equal(q[4].fins,30);
  assert.equal(q[4].finLength,81);
  assert.equal(q[0].fins,0);
  const two=measureLooks(study,{...pose,front:false});
  assert.ok(two.every((row,i)=>row.windows>q[i].windows&&row.gross===q[i].gross));
});
test('additional works, allowances, tax and window unit changes recalculate on their own bases',()=>{
  const q=measureLooks(sample(),pose);
  const rates={...exampleRates,common:90000,other:1400,overhead:8.5,waste:7.25,vat:10};
  for(const v of estimate(q,rates)){
    const wall=Math.round(v.clad*1.0725*rates[v.finish]);
    const window=Math.round(v.windows*rates.window),fins=Math.round(v.finLength*rates.fin);
    const direct=wall+window+fins+90000+1400*v.add;
    const supply=direct+Math.round(direct*.085);
    assert.equal(v.facadeCost,wall+window+fins);
    assert.equal(v.total,supply+Math.round(supply*.1));
    assert.equal(v.perArea,Math.round(v.total/v.add));
  }
  const untaxed=estimate(q,{...exampleRates,vat:0});
  assert.ok(untaxed.every(v=>v.facadeCost===v.total));
  const raised=estimate(q,{...exampleRates,white:500000,vat:0});
  assert.ok(raised[6].total>raised[2].total&&raised[6].total>untaxed[6].total);
  assert.deepEqual(raised.slice(0,6),untaxed.slice(0,6));
});
test('invalid plans, duplicated windows and incomplete price inputs never yield a low quote',()=>{
  const data=sample(),q=measureLooks(data,pose);
  for(const values of [{white:0},{metal:undefined},{brick:NaN},{stone:-1},{window:1.12},{fin:Infinity},{common:-1},{overhead:100.01},{vat:7.777}]){
    assert.throws(()=>estimate(q,{...exampleRates,...values}));
  }
  const d=facadePair(data,pose,{finish:'metal',pattern:'ribbon'}).designs[0];
  d.model.floors[0].openings.push(d.model.floors[0].openings[0]);
  assert.throws(()=>takeoff(d));
  data.models[1].add=0;
  assert.throws(()=>measureLooks(data,pose));
});
test('export contains all eight alternatives, the pose, rates and consistent unit costs',()=>{
  const rows=estimate(measureLooks(sample(),pose),exampleRates);
  const csv=costCsv(rows,exampleRates,pose);
  assert.equal(csv.charCodeAt(0),0xfeff);
  assert.match(csv,/창호 한 면 · 평면 아래/);
  assert.match(csv,/창호 세트/);
  const data=csv.split('\r\n').slice(5);
  assert.equal(data.length,8);
  for(const [i,r] of data.entries()){
    const fields=r.split(',');
    assert.equal(fields.length,26);
    assert.equal(+fields.at(-3),rows[i].total);
    assert.equal(+fields.at(-2),rows[i].perArea);
  }
});
