import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hook=registerHooks({resolve:(id,ctx,next)=>next(
  /^\.\/(building-mesh|design-mass|building-view|photo-camera|photo-overlay|photo-snap)$/.test(id)?id+'.ts':id,ctx)});
const {photoGuide,matchPhoto,protection}=await import('../lib/photo-study.ts');
hook.deregister();

const rect=(x,y,u,v)=>[[x,y],[u,y],[u,v],[x,v]];
const level=(floor,bottom,top,ring,role='existing')=>({floor,role,ring,bottom,top,openings:[],basis:'test',handles:[]});
function fictional(){
  const base=[level(1,0,3,rect(13,9,20,15)),level(2,3,6,rect(12,9,20,15)),
    level(3,6,9,rect(12,9,20,15))];
  const option=(id,extra,add)=>({
    id,label:id,gross:138+add,add,height:add?13:9,floors:[...base,extra]
  });
  return {count:3,material:'brick',notes:[],refs:[],models:[
    option('Before',level(4,9,11,rect(15,12,17,13),'stair'),0),
    option('A',level(4,9,13,rect(13,10,19,14),'addition'),24),
    option('B',level(4,9,13,rect(12.25,9.2,19.75,14.8),'addition'),42)
  ]};
}
function scene(front=false,corner=0,parapet=0){
  const study=fictional(),pose={lower:2,front,corner,parapet};
  const image=photoGuide(study,pose,224,280);
  const opt={pose,points:image.points,light:'left',finish:'metal',polygons:[]};
  return {study,image,opt};
}

test('steep street views hide a rear wall return behind the continuous existing façade',()=>{
  const study=fictional(),width=760,height=570;
  for(const m of study.models.slice(1)){
    const f=m.floors.at(-1);
    f.ring=[[12.2,9.45],[19.8,9.45],[19.8,14.5],[15,14.5],[15,14.95],[12.2,14.95]];
  }
  const angle=.68,c=Math.cos(angle),s=Math.sin(angle);
  const anchors=[9,3].flatMap(z=>[12,20].map(x=>{
    const d=5*c+(z-1.6)*s;
    return [width/2+360*(x-15.2)/d,height/2-360*((z-1.6)*c-5*s)/d];
  }));
  const image={width,height,rgba:new Uint8ClampedArray(width*height*4).fill(200)};
  const opt={pose:{lower:2,corner:0,parapet:0,front:true},points:anchors,finish:'metal',light:'flat',polygons:[]};
  const run=matchPhoto(study,image,opt);
  const {x,y,w,h}=run.crop;
  assert.ok(x>=0&&y>=0&&x+w<=width&&y+h<=height);
  for(const v of run.variants){
    assert.ok(v.count>300);
    assert.equal(v.mask.slice(Math.ceil(anchors[0][1]+2)*width).some(Boolean),false);
    assert.ok(v.mask.every((b,i)=>!b||(i%width>=x&&i%width<x+w&&Math.floor(i/width)>=y&&Math.floor(i/width)<y+h)));
  }
});

test('guide clicks register both alternatives together from all four sides and corners',()=>{
  for(const front of [true,false])for(let i=0;i<4;i++){
    const {study,image,opt}=scene(front,i,i===2?.35:0);
    const original=structuredClone({study,image,opt});
    assert.equal(image.points.length,front?4:6);
    assert.equal(image.rgba.length,224*280*4);
    const {variants,notes,error,different,clipped}=matchPhoto(study,image,opt);
    assert.deepEqual({study,image,opt},original);
    assert.ok(error<.05);
    assert.equal(clipped,false);
    assert.ok(notes.length>0);
    assert.deepEqual(variants.map(v=>[v.id,v.add,v.gross]),[['A',24,162],['B',42,180]]);
    const [a,b]=variants;
    assert.ok(a.count>0&&b.count>a.count);
    assert.ok(different>0);
    assert.equal(different,a.mask.reduce((n,k,j)=>n+(k^b.mask[j]),0));
    for(const v of variants){
      const unchanged=new Uint8ClampedArray(v.pixels);
      for(let j=0;j<v.mask.length;j++)if(v.mask[j])unchanged.set(image.rgba.subarray(4*j,4*j+4),4*j);
      assert.deepEqual(unchanged,image.rgba);
    }
  }
});

test('overlapping protected polygons form a union and preserve the original pixels in both outputs',()=>{
  const {study,image,opt}=scene();
  const {width,height,rgba}=image;
  assert.equal(protection([],width,height),undefined);
  const baseline=matchPhoto(study,image,opt);
  opt.polygons=[rect(100,0,117,120),rect(110,0,126,120)];
  const mask=protection(opt.polygons,width,height);
  assert.equal(mask.reduce((n,c)=>n+c,0),26*120);
  const {variants}=matchPhoto(study,image,opt);
  for(const [i,v] of variants.entries()){
    assert.ok(v.count>0&&v.count<baseline.variants[i].count);
    for(let j=0;j<mask.length;j++){
      if(!mask[j])continue;
      assert.equal(v.mask[j],0);
      assert.deepEqual(v.pixels.slice(j*4,j*4+4),rgba.slice(j*4,j*4+4));
    }
  }
  opt.polygons=[rect(0,0,width,height)];
  assert.throws(()=>matchPhoto(study,image,opt),/보이지/);
});

test('a clipped addition is flagged and changing the finish does not alter the coverage',()=>{
  const {study,image,opt}=scene(false,3);
  const plain=matchPhoto(study,image,opt);
  const alternate=matchPhoto(study,image,{...opt,finish:'white',light:'right'});
  for(let i=0;i<2;i++){
    assert.deepEqual(plain.variants[i].mask,alternate.variants[i].mask);
    assert.notDeepEqual(plain.variants[i].pixels,alternate.variants[i].pixels);
  }
  const crop=opt.points.map(([x,y])=>[x,y-40]);
  const result=matchPhoto(study,image,{...opt,points:crop});
  assert.equal(result.clipped,true);
});

test('stale guides, displaced roof levels, lost variants and invalid protection data fail closed',()=>{
  const {study,image,opt}=scene();
  function rejects(change){
    const copy=structuredClone({study,image,opt});
    change(copy);
    assert.throws(()=>matchPhoto(copy.study,copy.image,copy.opt));
  }
  rejects(({opt})=>opt.pose.front=true);
  rejects(({opt})=>opt.pose.lower=99);
  rejects(({opt})=>opt.pose.corner=4);
  rejects(({opt})=>opt.pose.parapet=-1);
  rejects(({opt})=>opt.points[4]=opt.points[2]);
  rejects(({image})=>image.height++);
  rejects(({study})=>study.models[0].floors[2].ring[1][0]-=.8);
  rejects(({study})=>study.models[1].floors.at(-1).bottom+=.15);
  rejects(({study})=>study.models[2].floors.at(-1).top=8);
  rejects(({study})=>study.models[1].id='B');
  rejects(({study})=>study.models.pop());
  rejects(({opt})=>opt.polygons=[[[0,0],[20,30]]]);
  rejects(({opt})=>opt.polygons=[rect(0,0,500,500)]);
  rejects(({opt})=>opt.polygons=Array(41).fill(rect(0,0,3,3)));
});
