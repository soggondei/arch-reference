import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
const hook=registerHooks({resolve:(s,c,n)=>n(s==='./cad-union'?s+'.ts':s,c)});
const {revisionRooms}=await import('../lib/cad-revision-rooms.ts');
hook.deregister();

function drawing(){
  const scan={texts:[],shapes:[],openPaths:[]};
  let id=0;
  function text(text,x,y,layer='SYM'){
    const handle=(++id).toString(16);
    scan.texts.push({text,layer,handle,position:[x,y]});return handle;
  }
  function shape(x,y,layer='A-ROOM',area=12e6){
    const handle=(++id).toString(16);
    scan.shapes.push({type:'polyline',area,layer,handle,ring:[[x,y],[x+4000,y],[x+4000,y+3000],[x,y+3000]]});
    return handle;
  }
  function wall(x,y,u,v){scan.openPaths.push({points:[[x,y],[u,v]],layer:'A-WALL',handle:(++id).toString(16)});}
  function read(){return revisionRooms(scan,[-1000,-1000,14000,9000]);}
  return {scan,text,shape,wall,read};
}
test('closed room polygons return boundary handles and keep repeated names at distinct locations',()=>{
  const f=drawing();
  f.text('사무실',1500,1400);f.text('사무실',8500,1400);f.text('거실',-2000,1500);
  const left=f.shape(0,0),right=f.shape(8000,0,'실경계');
  const {rooms}=f.read();
  assert.deepEqual(rooms.map(r=>[r.name,r.handle,r.area]),[['사무실',left,12],['사무실',right,12]]);
});
test('multiple room labels within one boundary are held, supporting labels and generated tables excluded',()=>{
  const f=drawing();
  f.text('301호',1300,1400);f.text('공동취사장',2900,700);f.text('다중주택',1300,2100);
  f.text('휴게실',8500,1500,'LV611-TABLE');f.text('UP',1300,600);
  f.shape(0,0);
  assert.deepEqual(f.read().rooms.map(r=>[r.name,r.area,r.ring]),[['301호',null,[]],['공동취사장',null,[]]]);
});
test('a site polygon, invalid area, conflicting rings, and an annotation on the edge do not prove room size',()=>{
  for(const mode of ['site','area','duplicate','edge']){
    const f=drawing();
    const tag=f.text('창고',mode==='edge'?0:2000,1500);
    f.shape(0,0,mode==='site'?'A-SITE-AREA':'ROOM',mode==='area'?11e6:12e6);
    if(mode==='duplicate')f.shape(-100,0);
    const [room]=f.read().rooms;
    assert.deepEqual([room.handle,room.area],[tag,null]);
  }
});
test('opening bridged between wall returns is a proxy; wall shift updates estimate with label handle',()=>{
  const f=drawing();
  const label=f.text('사무소',1800,1300);
  f.wall(0,0,300,0);f.wall(3700,0,4000,0);f.wall(0,0,0,3000);f.wall(4000,0,4000,3000);
  f.wall(0,3000,4000,3000);
  assert.equal(f.read().rooms[0].area,null);
  f.wall(300,0,300,-150);f.wall(3700,0,3700,-150);
  const [v]=f.read().rooms;
  assert.deepEqual([v.area,v.handle],[12,label]);assert.match(v.method,/추정/);
  for(const p of f.scan.openPaths[4].points)p[1]-=100;
  assert.equal(f.read().rooms[0].area,11.6);
});
test('missing wall and intervening labels prevent extrapolation',()=>{
  const f=drawing();
  f.text('소매점',2100,1300);
  f.wall(0,0,4000,0);f.wall(0,3000,4000,3000);f.wall(0,0,0,3000);
  assert.equal(f.read().rooms[0].area,null);
  f.wall(4000,0,4000,3000);f.text('관리실',3200,1200);
  assert.deepEqual(f.read().rooms.map(r=>r.area),[null,null]);
});
test('a frame can fill a wall gap only when attached on both ends and interior partitions stop inference',()=>{
  const f=drawing();
  f.text('관리실',1400,1400);
  f.wall(0,0,100,0);f.wall(3900,0,4000,0);f.wall(0,0,0,3000);f.wall(4000,0,4000,3000);
  f.wall(0,3000,4000,3000);
  f.scan.openPaths.push({layer:'WID',points:[[100,0],[3800,0]],handle:'AB'});
  assert.equal(f.read().rooms[0].area,null);
  f.scan.openPaths.at(-1).points[1][0]=3900;
  assert.equal(f.read().rooms[0].area,12);
  f.wall(2600,1700,4000,1700);
  assert.equal(f.read().rooms[0].area,null);
});
