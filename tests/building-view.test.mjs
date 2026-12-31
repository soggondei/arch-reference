import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {renderView,viewFrame} from '../lib/building-view.ts';

const hook=registerHooks({
  resolve(name,ctx,next){return next(name==='./design-mass'?'./design-mass.ts':name,ctx);}
});
const {buildMesh}=await import('../lib/building-mesh.ts');
hook.deregister();

const base={floor:1,ring:[[0,0],[4,0],[4,4],[0,4]],openings:[{a:[1,0],b:[3,0],kind:'window',handle:'A'}],
  handles:[],basis:'test',bottom:0,top:3,role:'existing'};
const upper={...base,floor:2,ring:[[1,.6],[3,.6],[3,3],[1,3]],openings:[],bottom:3,top:6,role:'addition'};
const before=buildMesh([base],'white');
const after=buildMesh([base,upper],'white');
const other=buildMesh([base,{...upper,ring:[[0,.8],[4.5,.8],[4.5,3],[0,3]]}],'stone');
const meshes=[before,after,other];
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' differs from '+b);
const pixel=(frame,img,point)=>{
  const [x,y]=frame.project(...point).map(Math.round);
  assert.ok(x>=0&&x<frame.w&&y>=0&&y<frame.h,'point visible on sensor');
  const index=(x+y*frame.w)*4;
  return Array.from(img.slice(index,index+4));
};

test('one camera frames all alternatives, regardless of order, drawing origin, azimuth and pitch',()=>{
  const offset=meshes.map(m=>({...m,positions:m.positions.map((x,i)=>x+[600000,-320000,0][i%3])}));
  for(const angle of ['street','terrace','aerial'])for(const a of [-90,45,180,315]){
    const camera=arr=>viewFrame(arr,a,angle,320,240);
    const frame=camera(meshes),shift=camera(offset),reverse=camera([...meshes].reverse());
    for(const m of meshes){
      const p=m.positions;
      for(let i=0;i<p.length;i+=3){
        const [x,y,q]=frame.project(p[i],p[i+1],p[i+2]);
        assert.ok(x>0&&x<frame.w&&y>0&&y<frame.h&&q>0);
        const [u,v,d]=shift.project(p[i]+600000,p[i+1]-320000,p[i+2]);
        close(x,u);close(y,v);close(q,d);
        assert.deepEqual(reverse.project(p[i],p[i+1],p[i+2]),[x,y,q]);
        if(!p[i+2]){
          const ground=frame.ground(x,y);
          close(ground[0],p[i]);close(ground[1],p[i+1]);close(ground[2],1/q);
        }
      }
    }
    if(angle==='street')close(frame.project(0,1,0)[0],frame.project(0,1,6)[0]);
  }
});

test('street comparison preserves the existing façade, with day reflections and warm evening glass',()=>{
  const frame=viewFrame(meshes,-90,'street',144,192);
  const existing=renderView(before,frame,'day'),extended=renderView(after,frame,'day');
  const night=renderView(after,frame,'evening');
  assert.equal(existing.length,4*frame.w*frame.h);
  assert.ok(existing.every((v,i)=>i%4!==3||v===255));
  assert.deepEqual(extended,renderView(after,frame,'day'));
  const sample=(image,...p)=>pixel(frame,image,p);
  const window=[1.5,.11,1.8];
  const [r,,b]=sample(existing,...window),[red,,blue]=sample(night,...window);
  assert.ok(b>r&&red>blue);
  assert.deepEqual(sample(existing,...window),sample(extended,...window));
  assert.deepEqual(sample(existing,.5,0,1.5),sample(extended,.5,0,1.5));
  assert.notDeepEqual(sample(existing,2,.6,4.5),sample(extended,2,.6,4.5));
});

test('depth testing keeps the nearer surface visible in either draw order',()=>{
  const walls=order=>{
    const positions=[],colors=[],normals=[];
    for(const y of order){
      positions.push(0,y,0,4,y,0,4,y,3,0,y,0,4,y,3,0,y,3);
      for(let i=0;i<6;i++){
        normals.push(0,-1,0);
        colors.push(...(y?[.1,.85,.1]:[.8,.1,.1]));
      }
    }
    return {positions,normals,colors};
  };
  const frontFirst=walls([0,3]),backFirst=walls([3,0]);
  const frame=viewFrame([frontFirst],-90,'street',128,128);
  const first=renderView(frontFirst,frame,'day'),second=renderView(backFirst,frame,'day');
  assert.deepEqual(first,second);
  const [red,green]=pixel(frame,first,[2,0,1.65]);
  assert.ok(red>green);
  const [r,g]=pixel(frame,renderView(walls([3]),frame,'day'),[2,0,1.65]);
  assert.ok(g>r);
});

test('a visible ground sample in the projected sun shadow darkens, an outside sample does not',()=>{
  const frame=viewFrame([before],45,'aerial',240,240);
  const visible=renderView(before,frame,'day');
  const empty=renderView({positions:[],normals:[],colors:[]},frame,'day');
  const diff=pt=>pixel(frame,empty,pt)[0]-pixel(frame,visible,pt)[0];
  assert.ok(diff([4.45,2.25,0])>20);
  assert.equal(diff([4.45,.25,0]),0);
});

test('empty or non-finite views and unreasonable raster allocations are rejected',()=>{
  assert.throws(()=>viewFrame([],0,'street'));
  assert.throws(()=>viewFrame(meshes,Infinity,'street'));
  for(const [w,h] of [[31,120],[480,0],[192.5,128],[4096,4096]]){
    assert.throws(()=>viewFrame(meshes,0,'street',w,h));
  }
});
