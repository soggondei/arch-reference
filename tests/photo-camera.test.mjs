import assert from 'node:assert/strict';
import test from 'node:test';
import {fitPhotoCamera} from '../lib/photo-camera.ts';
import {viewFrame} from '../lib/building-view.ts';

const ring=[[0,0],[9,0],[9,5],[0,5]];
const stack=(corners,levels)=>levels.flatMap(z=>corners.map(([x,y])=>[x,y,z]));
const corners=[ring[3],ring[0],ring[1]];
const world=stack(corners,[16,3]);
const W=1080,H=1440;
const dim=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1]);
const fit=(points,pixels)=>fitPhotoCamera(points,pixels,W,H);

test('six clicks reproduce shifted architectural views and an unseen roof at large CAD offsets',()=>{
  const footprint=stack(ring,[0,21]);
  const shift=([x,y,z])=>[420000-y,316000+x,z];
  for(const angle of ['street','terrace','aerial']){
    const {project}=viewFrame([{positions:footprint.flat()}],222,angle,W,H);
    const clicks=world.map(p=>project(...p).slice(0,2));
    const camera=fit(world.map(shift),clicks);
    assert.ok(camera.error<.02);
    for(const p of [...footprint,[2,.8,20],[7,.5,18]]){
      const actual=camera.project(...shift(p));
      assert.ok(dim(actual,project(...p))<.1);
      assert.ok(actual[2]>0);
    }
    const q=camera.project(...shift([0,0,16]))[2];
    assert.ok(q>camera.project(...shift([0,5,16]))[2]);
    assert.ok(q>camera.project(...shift([9,0,16]))[2]);
  }
});

// Independent pinhole camera looking upward with small roll.
function pinhole([x,y,z]){
  const dx=x*.8-y*.6,dy=x*.6+y*.8;
  const r=.5*dy-Math.sqrt(.75)*(z-9);
  const s=1250/(17+Math.sqrt(.75)*dy+.5*(z-9));
  return [465+s*(dx*Math.cos(.04)-r*Math.sin(.04)),708+s*(r*Math.cos(.04)+dx*Math.sin(.04))];
}

test('noisy clicks maintain the 4m vertical extension and report source pixel RMS',()=>{
  const clicks=world.map((p,i)=>pinhole(p).map((v,j)=>Math.round(v)+(i+j)%3-1));
  const camera=fit(world,clicks);
  const residuals=world.map((p,i)=>dim(clicks[i],camera.project(...p)));
  const rms=Math.hypot(...residuals)/6**.5;
  assert.ok(camera.error>0&&Math.abs(camera.error-rms)<1e-6);
  for(const p of stack(ring,[20]))assert.ok(dim(camera.project(...p),pinhole(p))<6);
  const scaled=fitPhotoCamera(world,clicks.map(p=>p.map(q=>q/2)),W/2,H/2);
  assert.ok(Math.abs(scaled.error*2-camera.error)<1e-5);
});

test('one façade fits the visible plane and reports hidden-depth ambiguity',()=>{
  const facade=stack(ring.slice(0,2),[16,3]);
  const parallel=([x,,z])=>[300+50*x,1120-50*z];
  const camera=fit(facade,facade.map(parallel));
  assert.ok(camera.notes.some(n=>n.includes('깊이')));
  for(const p of stack(ring.slice(0,2),[20])){
    assert.ok(dim(camera.project(...p),parallel(p))<.01);
    assert.ok(camera.project(...p)[2]>camera.project(p[0],4,p[2])[2]);
  }
});

test('incomplete, off-canvas, reversed and degenerate inputs are rejected',()=>{
  const clicks=world.map(pinhole);
  const invalid=(fn)=>{
    const points=structuredClone(world),pixels=structuredClone(clicks);
    fn(points,pixels);
    assert.throws(()=>fit(points,pixels));
  };
  invalid(p=>p.pop());
  invalid((p,c)=>c[0][1]=NaN);
  invalid((p,c)=>c[0][0]=W+1);
  invalid((p,c)=>c.reverse());
  invalid((p,c)=>c[2]=c[1]);
  invalid(p=>p[5][1]++);
  invalid(p=>p[3][2]++);
  invalid(p=>p[0][0]++);
  invalid((p,c)=>c[4][0]+=200);
  invalid((p,c)=>c[0][1]+=160);
  assert.throws(()=>fitPhotoCamera(world,clicks,Infinity,H));
  assert.throws(()=>fit(world,clicks).project(Infinity,0,0));
});
