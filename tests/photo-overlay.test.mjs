import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {photoOverlay} from '../lib/photo-overlay.ts';
import {fitPhotoCamera} from '../lib/photo-camera.ts';
import {viewFrame} from '../lib/building-view.ts';

const hook=registerHooks({resolve:(name,ctx,next)=>next(name==='./design-mass'?'./design-mass.ts':name,ctx)});
const {buildMesh}=await import('../lib/building-mesh.ts');
hook.deregister();

const width=128,height=128;
const photo=()=>Uint8ClampedArray.from({length:width*height*4},(_,i)=>i%4===3?255:i%241);
const plan=(setback=0)=>[[0,setback],[4,setback],[4,3],[0,3]];
const upper={role:'addition',floor:2,ring:plan(),bottom:3,top:5,basis:'test',handles:[],openings:[]};
const front={project:(x,y,z)=>[16+20*x,128-20*z,1/(10+y)]};
const setup=(opts={})=>({
  rgba:photo(),width,height,mesh:buildMesh([upper],'metal'),camera:front,finish:'metal',...opts
});
const at=(x,y)=>x+width*y;
const color=(rgba,x,y)=>rgba.slice(at(x,y)*4,at(x,y)*4+4);

test('only projected addition pixels change and all untouched source bytes are preserved',()=>{
  const input=setup(),original=input.rgba.slice();
  for(let i=3;i<original.length;i+=4)original[i]=input.rgba[i]=i%249;
  const {pixels,mask,count,clipped}=photoOverlay(input);
  assert.deepEqual(input.rgba,original);
  assert.notEqual(pixels,input.rgba);
  assert.equal(count,80*40);
  assert.equal(clipped,false);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const covered=x>=16&&x<96&&y>=28&&y<68;
    assert.equal(mask[at(x,y)],Number(covered));
    if(!covered)assert.deepEqual(color(pixels,x,y),color(original,x,y));
  }
  assert.notDeepEqual(color(pixels,20,33),color(original,20,33));
  assert.deepEqual(photoOverlay(input).pixels,pixels);
});

test('projected existing eaves occlude a setback extension without adding a soffit or replacing the photo',()=>{
  const camera={project:(x,y,z)=>[64+(x-2)*200/(10+y),128-z*200/(10+y),1/(10+y)]};
  const input=setup({camera,mesh:buildMesh([{...upper,ring:plan(1)}],'metal')});
  const roof=top=>buildMesh([{...upper,role:'existing',floor:1,bottom:0,top}],'metal');
  const without=photoOverlay(input);
  const withRoof=photoOverlay({...input,occluder:roof(3)});
  const withParapet=photoOverlay({...input,occluder:roof(3.2)});
  assert.equal(without.mask[at(64,70)],1);
  assert.equal(withRoof.mask[at(64,70)],0);
  assert.equal(withRoof.mask[at(64,65)],1);
  assert.equal(withParapet.mask[at(64,65)],0);
  assert.equal(withParapet.mask[at(64,60)],1);
  assert.deepEqual(color(withParapet.pixels,64,65),color(input.rgba,64,65));
  assert.ok(without.count>withRoof.count&&withRoof.count>withParapet.count);
  for(let y=68;y<height;y++)assert.equal(withRoof.mask[at(64,y)],0);
});

test('explicit protection keeps trees and wires, including antialiased façade edges',()=>{
  const protect=new Uint8Array(width*height);
  for(let i=0;i<width;i++)protect[at(i,50)]=1;
  const input=setup({protect});
  const first=photoOverlay(input);
  assert.equal(first.count,80*39);
  for(let x=0;x<width;x++)assert.deepEqual(color(first.pixels,x,50),color(input.rgba,x,50));
  protect.fill(255);
  const all=photoOverlay(input);
  assert.equal(all.count,0);
  assert.equal(all.clipped,false);
  assert.deepEqual(all.pixels,input.rgba);
});

test('partial pixels blend with the source, edge coverage remains fixed for material or light changes',()=>{
  const camera={project:(x,y,z)=>[16.5+20*x,128-20*z,1/(10+y)]};
  const input=setup({camera,rgba:new Uint8ClampedArray(width*height*4)});
  const first=photoOverlay(input);
  assert.equal(first.pixels[4*at(16,45)+3],128);
  assert.equal(first.pixels[4*at(17,45)+3],255);
  assert.equal(first.pixels[4*at(96,45)+3],128);
  assert.equal(first.pixels[4*at(97,45)+3],0);
  for(const finish of ['stone','white','brick']){
    const next=photoOverlay({...input,finish,mesh:buildMesh([upper],finish),light:'flat'});
    assert.deepEqual(next.mask,first.mask);
    assert.notDeepEqual(next.pixels,first.pixels);
  }
});

test('two façades share an outline when changing the direction of the sun',()=>{
  const camera={project:(x,y,z)=>[64+14*(x-y),120-20*z+3*(x+y),1/(10+y+x)]};
  const opts=setup({camera});
  const a=photoOverlay({...opts,light:'left'}),b=photoOverlay({...opts,light:'right'});
  assert.deepEqual(a.mask,b.mask);
  assert.ok(a.pixels[4*at(44,43)]>b.pixels[4*at(44,43)]);
  assert.ok(a.pixels[4*at(81,43)]<b.pixels[4*at(81,43)]);
});

test('clipping, projection failures, bad buffers and pre-existing floor input are detected',()=>{
  const shift=d=>({project:(x,y,z)=>[d+20*x,128-20*z,1/(10+y)]});
  const cut=photoOverlay(setup({camera:shift(-20)}));
  assert.equal(cut.clipped,true);
  assert.equal(cut.count,60*40);
  const outside=photoOverlay(setup({camera:shift(136)}));
  assert.equal(outside.clipped,true);
  assert.equal(outside.count,0);
  for(const q of [0,-1,NaN,Infinity])
    assert.throws(()=>photoOverlay(setup({camera:{project:()=>[1,2,q]}})),/투영/);
  for(const arg of [{width:3.5},{height:40},{protect:new Uint8Array(2)},{rgba:new Uint8ClampedArray(2)}])
    assert.throws(()=>photoOverlay(setup(arg)),/사진 크기/);
  const existing=buildMesh([{...upper,role:'existing'}],'white');
  assert.throws(()=>photoOverlay(setup({mesh:existing})),/증축층/);
  assert.throws(()=>photoOverlay(setup({occluder:setup().mesh})),/최상층/);
});

test('calibrated corner view and common roof preserve the same image while changing setback',()=>{
  const floor={...upper,role:'existing',floor:1,bottom:0,top:3};
  const occluder=buildMesh([floor],'white');
  const {project}=viewFrame([occluder,buildMesh([upper],'metal')],225,'street',width,height);
  const world=[3,0].flatMap(z=>[3,0,1].map(i=>[...floor.ring[i],z]));
  const clicks=world.map(p=>project(...p).slice(0,2));
  const camera=fitPhotoCamera(world,clicks,width,height);
  const source=photo();
  const option=offset=>photoOverlay(setup({
    camera,occluder,rgba:source,mesh:buildMesh([{...upper,ring:plan(offset)}],'metal')
  }));
  const a=option(1.4),b=option(.15);
  assert.ok(a.count>0&&a.count<b.count);
  assert.equal(a.clipped||b.clipped,false);
  for(let i=0;i<source.length;i++){
    if(!a.mask[i>>2])assert.equal(a.pixels[i],source[i]);
    if(!b.mask[i>>2])assert.equal(b.pixels[i],source[i]);
  }
});
