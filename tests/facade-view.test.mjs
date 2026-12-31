import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hook=registerHooks({resolve:(s,c,n)=>n(s.startsWith('./')&&!s.endsWith('.ts')?s+'.ts':s,c)});
const {facadeView}=await import('../lib/facade-view.ts');
hook.deregister();

const lower={role:'existing',ring:[[0,0],[9,0],[9,6],[0,6]],handles:[],basis:'',floor:1,bottom:0,top:4,openings:[]};
const upper={...lower,role:'addition',floor:2,bottom:4,top:8,openings:[{kind:'window',a:[1,0],b:[8,0],handle:'w'}]};
const guide=(level,finish='stone',corner=0,front=true)=>facadeView([lower,level],finish,'brick',corner,front);

test('the projected elevation distinguishes glazing and materials without changing the existing façade',()=>{
  const saved=structuredClone(upper);
  const {rgba,width,height}=guide(upper);
  assert.equal(width,1440);
  assert.equal(height,900);
  assert.equal(rgba.length,width*height*4);
  const zinc=guide(upper,'metal').rgba,blank=guide({...upper,openings:[]}).rgba;
  let windows=0,material=0;
  for(let i=0;i<rgba.length;i+=4){
    if(rgba[i+3]!==255)assert.fail('expected opaque sky and walls');
    if(Math.abs(blank[i]-rgba[i])>25)windows++;
    if(Math.abs(zinc[i]-rgba[i])>25)material++;
  }
  assert.ok(windows>30000);
  assert.ok(material>90000);
  const at=width*4*780;
  assert.ok(rgba.slice(at).every((v,i)=>zinc[at+i]===v&&blank[at+i]===v));
  assert.deepEqual(upper,saved);
});

test('the selected view controls which wall is visible',()=>{
  const rear=guide(upper,'brick',2,false).rgba;
  const withoutOpening=guide({...upper,openings:[]},'brick',2,false).rgba;
  assert.ok(rear.every((v,i)=>v===withoutOpening[i]));
});

test('guides require contiguous existing and addition floors and a valid side',()=>{
  for(const corner of [-1,4,1.5,NaN])assert.throws(()=>guide(upper,'white',corner));
  assert.throws(()=>guide({...upper,bottom:4.3}));
  assert.throws(()=>guide({...upper,role:'stair'}));
  assert.throws(()=>facadeView([upper],'white','brick',1,true));
});
