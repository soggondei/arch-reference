import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hook=registerHooks({resolve:(name,ctx,next)=>next(
  /^\.\/(facade-design|building-mesh|design-mass|building-view|photo-camera|photo-overlay)$/.test(name)?name+'.ts':name,ctx)});
const {facadePair,generateSeries,collection,patterns,finishes}=await import('../lib/facade-series.ts');
const {photoGuide,matchPhoto}=await import('../lib/photo-study.ts');
hook.deregister();

const ring=y=>[[0,y],[9,y],[9,5],[0,5]];
const floor={floor:1,role:'existing',bottom:0,top:4,handles:[],basis:'test',ring:ring(0),openings:[]};
const second={...floor,floor:2,bottom:4,top:8};
const study={count:2,material:'brick',notes:[],refs:[],models:[
  {id:'Before',floors:[floor,second],add:0,gross:90},
  ...['A','B'].map((id,i)=>({id,floors:[floor,second,
    {...floor,floor:3,role:'addition',bottom:8,top:12,ring:ring(i?.1:.6)}],add:39+i,gross:129+i}))
]};
const pose={front:true,corner:0,lower:1,parapet:0};
const jobs=()=>collection.flatMap(l=>facadePair(study,pose,l).designs);
test('all looks retain the registered CAD edge, existing storeys, protection and reference areas',()=>{
  const original=structuredClone(study);
  const image=photoGuide(study,pose,300,350);
  const opt={pose,points:image.points,light:'flat',finish:'metal',polygons:[[[145,0],[155,0],[155,350],[145,350]]]};
  const reference=matchPhoto(study,image,opt);
  const ids=new Set();
  for(const finish of Object.keys(finishes))for(const pattern of Object.keys(patterns)){
    const pair=facadePair(study,pose,{finish,pattern});
    const run=matchPhoto(pair.study,image,{...opt,finish});
    for(const [i,v] of run.variants.entries()){
      const d=pair.designs[i],initial=reference.variants[i];
      ids.add(d.id);
      assert.equal(v.id,d.model.id);
      assert.deepEqual(v.mask,initial.mask);
      assert.deepEqual(run.crop,reference.crop);
      assert.equal(v.gross,initial.gross);
      assert.deepEqual(d.model.floors.slice(0,-1),study.models[i+1].floors.slice(0,-1));
      assert.deepEqual(d.model.floors.at(-1).ring,study.models[i+1].floors.at(-1).ring);
      assert.notDeepEqual(v.pixels,initial.pixels);
      for(let j=0;j<initial.mask.length;j++){
        if(initial.mask[j])continue;
        const k=j*4;
        if(v.pixels[k]!==image.rgba[k]||v.pixels[k+1]!==image.rgba[k+1]||
          v.pixels[k+2]!==image.rgba[k+2]||v.pixels[k+3]!==image.rgba[k+3])assert.fail('photo outside mask');
      }
    }
  }
  assert.equal(ids.size,24);
  assert.deepEqual(study,original);
  assert.throws(()=>facadePair({...study,models:study.models.slice(0,2)},pose,collection[0]));
  assert.throws(()=>facadePair(study,pose,{...collection[1],finish:'constructor'}));
  assert.notEqual(jobs()[0].id,facadePair(study,{...pose,front:false},collection[0]).designs[0].id);
});

test('cancel discards a late render, resume skips finished previews and duplicate jobs',async()=>{
  const all=jobs(),results={},active=new AbortController();
  const add=(job,png)=>{results[job.id]=png;};
  await assert.rejects(generateSeries(all,results,active.signal,async(job,i,n)=>{
    assert.equal(n,6);
    if(i===2)active.abort();
    return 'preview-'+job.id;
  },add),{name:'AbortError'});
  assert.deepEqual(Object.keys(results),[all[0].id]);
  const signal=new AbortController().signal;
  await assert.rejects(generateSeries(all,results,signal,async(job,i)=>{
    if(i===2)throw Error('busy');return job.id;
  },add),/busy/);
  assert.equal(Object.keys(results).length,2);
  const log=[];
  await generateSeries([...all,...all],results,signal,async(job,i,n)=>{
    assert.equal(n,4);log.push(job.id);return job.id;
  },add);
  assert.deepEqual(log,all.slice(2).map(j=>j.id));
  assert.equal(Object.keys(results).length,6);
});
