import test from 'node:test';
import assert from 'node:assert/strict';
import {snapPhotoPoints} from '../lib/photo-snap.ts';

const w=960,h=1080;
function photo(color){
  const rgba=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=4*(y*w+x);
    rgba[i]=rgba[i+1]=rgba[i+2]=color(x+.5,y+.5);
    rgba[i+3]=255;
  }
  return rgba;
}
const jitter=pts=>pts.map(([x,y],i)=>{
  const [u,v]=[[4,-6],[-5,4],[2,5],[-3,-5],[6,-2],[3,-1]][i];
  return [x+u,y+v];
});
const front=[[200,190],[742,190],[200,870],[742,870]];
function check(data,target){
  const clicks=jitter(target),original=data.slice();
  const {adjusted,points}=snapPhotoPoints(data,w,h,clicks);
  assert.equal(adjusted,clicks.length);
  assert.deepEqual(clicks,jitter(target));
  assert.deepEqual(data,original);
  for(const [i,[x,y]] of points.entries()){
    assert.ok(Math.hypot(x-target[i][0],y-target[i][1])<1);
    assert.ok(Math.hypot(x-clicks[i][0],y-clicks[i][1])<=11);
  }
  assert.equal(snapPhotoPoints(data,w,h,target).adjusted,0);
}

test('four noisy anchors converge to a single façade without moving accurate corners',()=>{
  check(photo((x,y)=>x>=200&&x<742&&y>=190&&y<870?18:230),front);
});

test('six noisy anchors fit the intersections of sloping façades',()=>{
  const points=[[195,220],[475,105],[792,256],[111,895],[462,966],[868,892]];
  function inside(indices){
    const polygon=indices.map(i=>points[i]);
    const edges=polygon.map(([u,v],i)=>{
      const [a,b]=polygon[(i+1)%polygon.length];
      return (x,y)=>(x-u)*(b-v)<(y-v)*(a-u);
    });
    return (x,y)=>edges.every(f=>f(x,y));
  }
  const left=inside([0,1,4,3]),right=inside([1,2,5,4]);
  check(photo((x,y)=>left(x,y)?62:right(x,y)?145:220),points);
});

test('blank pixels, a single edge and ambiguous parallel lines give no corner',()=>{
  const input=jitter(front);
  for(const data of [
    photo(()=>110),
    photo((x,y)=>y<190?112:35),
    photo((x,y)=>x>=200&&x<742&&(Math.abs(y-190)<4||Math.abs(y-870)<4)?18:220),
    photo((x,y)=>x>=200&&x<742&&y>=190&&y<870?110:114)
  ]){
    assert.deepEqual(snapPhotoPoints(data,w,h,input),{points:input,adjusted:0});
  }
});

test('invalid image, unordered clicks and out-of-bounds anchors fail early',()=>{
  const data=photo(()=>90);
  assert.throws(()=>snapPhotoPoints(data,w,h+1,front));
  assert.throws(()=>snapPhotoPoints(data,w,h,front.slice(1)));
  assert.throws(()=>snapPhotoPoints(data,w,h,front.slice().reverse()));
  assert.throws(()=>snapPhotoPoints(data,w,h,[[-1,20],...front.slice(1)]));
});
