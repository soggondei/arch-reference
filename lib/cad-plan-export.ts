import type {Mesh,Point3Plan as Point} from './building-types';
import type {Box,InteriorPlan} from './cad-plan-types';
import {dxfDrawing} from './cad-edit-dxf';
import {massRing} from './design-mass';

type V=[number,number,number];
const invalid=()=>new Error('증축 외곽선과 내부 벽체·문 치수를 확인하세요.');
const mm=(n:number)=>Number((1000*n).toFixed(3));
const rectangle=({x0,y0,x1,y1}:Box):Point[]=>[[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
const inBox=(b:Box,x:number,y:number)=>x>b.x0&&x<b.x1&&y>b.y0&&y<b.y1;
function inside(ring:Point[],x:number,y:number){
  let yes=false;
  for(const [i,[u,v]] of ring.entries()){
    const [a,b]=ring[(i+1)%ring.length];
    if((v>y)!==(b>y)&&x<u+(y-v)*(a-u)/(b-v))yes=!yes;
  }
  return yes;
}

function layout(p:InteriorPlan){
  const {room:r,stair:s,entry:e,door:d}=p;
  if(!['A','B'].includes(p.plan)||!Number.isSafeInteger(p.floor)||p.floor<1||
    p.walls.length!==3||![p.bottom,p.height,p.doorHeight,p.wallHeight,p.t,p.shell,d.width,d.x,e.width,e.x,
      p.roomArea,p.storageArea,p.wallArea,p.usableArea,p.thresholdArea,p.add].every(Number.isFinite)||
    !(p.t>0&&p.doorHeight>.325&&p.wallHeight>p.doorHeight&&p.wallHeight<=p.height+1e-7)||
    !(d.width>0&&d.x>=r.x0&&d.x+d.width<=r.x1&&e.width>0&&e.x>=s.x0&&e.x+e.width<=s.x1))throw invalid();
  for(const ring of [massRing(p.outer),massRing(p.inner)]){
    if(ring.length>32||ring.some(([x,y],i)=>{
      const [u,v]=ring[(i+1)%ring.length];
      return Math.min(Math.abs(x-u),Math.abs(y-v))>1e-6;
    }))throw invalid();
  }
  for(const b of [s,r,...p.walls]){
    if(!(b.x0<b.x1&&b.y0<b.y1&&Number.isFinite(b.x0+b.x1+b.y0+b.y1)))throw invalid();
  }
  // Existing RC outline is fixed. Keep the assumed lining inside it.
  const t=Math.min(.2,(s.y1-s.y0)/3,e.x-s.x0,s.x1-e.x-e.width);
  if(t<.01)throw invalid();
  const core:Box[]=[
    {...s,x1:s.x0+t},{...s,x0:s.x1-t},
    {...s,x0:s.x0+t,x1:s.x1-t,y0:s.y1-t},
    {...s,x0:s.x0+t,x1:e.x,y1:s.y0+t},
    {...s,x0:e.x+e.width,x1:s.x1-t,y1:s.y0+t}
  ].filter(b=>b.x1-b.x0>1e-7);
  const openings=[
    {x0:d.x,x1:d.x+d.width,y0:r.y1,y1:r.y1+p.t},
    {x0:e.x,x1:e.x+e.width,y0:s.y0,y1:s.y0+t}
  ];
  return {core,openings};
}

// Low curb at the perimeter, full-height partition and an actual void under
// each lintel. The slab and door leaves are display geometry, not takeoff.
export function planMesh(p:InteriorPlan):Mesh{
  const {core,openings}=layout(p);
  const colors:Record<string,V>={
    store:[.83,.80,.71],bath:[.49,.74,.66],stair:[.60,.66,.71],threshold:[.85,.68,.42],
    core:[.54,.63,.69],wall:[.90,.85,.74],curb:[.36,.44,.49],leaf:[.92,.58,.25],
    edge:[.11,.34,.31],slab:[.43,.49,.51]
  };
  const leaves=openings.map(({x0,x1,y0,y1},i)=>{
    const end=i?Math.min(y1+x1-x0,p.stair.y1-(y1-y0)):Math.max(y0-x1+x0,p.room.y0);
    return {x0,x1:x0+.04,y0:i?y1:end,y1:i?end:y0};
  });
  const points=[...p.outer,...p.inner,...[...core,...openings,...p.walls,...leaves,p.room,p.stair].flatMap(rectangle)];
  const cuts=(i:number)=>points.map(point=>point[i]).sort((a,b)=>a-b).filter((v,k,vs)=>!k||v-vs[k-1]>1e-7);
  const xs=cuts(0),ys=cuts(1),zs=[-.1,0,.30,p.doorHeight-.025,p.doorHeight,p.wallHeight];
  const mesh={positions:[] as number[],normals:[] as number[],colors:[] as number[],
    groups:[{floor:p.floor,role:'addition',surface:'wall',start:0,count:0}]};
  const {positions,normals}=mesh;
  // Orthogonal cuts coincide with the actual outline steps and both door
  // jambs. Emit only exposed faces, including returns and the lintel soffit.
  const grid=xs.slice(1).map((u,i)=>ys.slice(1).map((v,j)=>{
    const x=(xs[i]+u)/2,y=(ys[j]+v)/2;
    if(!inside(p.outer,x,y))return [];
    const hit=(b:Box)=>inBox(b,x,y);
    const stair=hit(p.stair),gap=openings.findIndex(hit),leaf=leaves.some(hit);
    const floor=gap>=0?'threshold':stair?'stair':hit(p.room)?'bath':'store';
    const wall=core.some(hit)?'core':p.walls.some(hit)?'wall':'';
    const curb=stair||inside(p.inner,x,y)?'':'curb';
    const upper=gap<0?wall:gap?'core':'wall';
    return [floor,wall||curb||(leaf?'leaf':''),wall||(leaf?'leaf':''),wall,upper];
  }));
  for(const [i,col] of grid.entries())for(const [j,cell] of col.entries()){
    for(const [k,material] of cell.entries()){
      if(!material)continue;
      const a:V=[xs[i],ys[j],p.bottom+zs[k]],b:V=[xs[i+1],ys[j+1],p.bottom+zs[k+1]];
      for(let axis=0;axis<3;axis++)for(const sign of [-1,1]){
        const n:V=[0,0,0];n[axis]=sign;
        if(grid[i+n[0]]?.[j+n[1]]?.[k+n[2]])continue;
        const side:V=[...a];if(sign>0)side[axis]=b[axis];
        const l=(axis+(sign>0?1:2))%3,r=3-axis-l;
        const q:V=[...side],t:V=[...side],w:V=[...side];
        q[l]=t[l]=b[l];w[r]=t[r]=b[r];
        const paint=k===0&&n[2]!==1?'slab':material==='wall'&&n[2]===1?'edge':material;
        for(const vertex of [side,q,t,side,t,w]){
          positions.push(...vertex);normals.push(...n);mesh.colors.push(...colors[paint]);
        }
      }
    }
  }
  mesh.groups[0].count=positions.length/3;
  return mesh;
}

const layers={
  '0':7,'LV-OLD-OUTER':8,'LV-NEW-OUTER':7,'LV-OLD-STAIR':8,'LV-NEW-STAIR':8,
  'LV-OLD-WALL':30,'LV-NEW-WALL':4,'LV-OLD-DOOR':30,'LV-NEW-DOOR':3,
  'LV-OLD-NOTE':7,'LV-NEW-NOTE':7,'LV-OLD-DIM':8,'LV-NEW-DIM':2
};

export function planDxf(before:InteriorPlan,after:InteriorPlan):string{
  if(before.plan!==after.plan||before.floor!==after.floor||before.bottom!==after.bottom||
    before.outer.length!==after.outer.length||before.outer.some(([x,y],i)=>
      Math.hypot(x-after.outer[i][0],y-after.outer[i][1])>1e-6))throw invalid();
  const schemes=[layout(before),layout(after)];
  const x=after.outer.map(v=>mm(v[0])),y=after.outer.map(v=>mm(v[1]));
  const minX=Math.min(...x),maxX=Math.max(...x),minY=Math.min(...y),maxY=Math.max(...y);
  const shift=Math.max(13200,maxX-minX+3400);
  const file=dxfDrawing(minX-shift-500,minY-2860,minX+shift-500,maxY+1500,layers);
  [before,after].forEach((p,i)=>{
    const dx=i?0:-shift,X=(x:number)=>mm(x)+dx;
    const base=minX+dx,{room:r,door:d,entry:e,stair:s}=p;
    const note=i?'LV-NEW-NOTE':'LV-OLD-NOTE',dim=i?'LV-NEW-DIM':'LV-OLD-DIM';
    const draw=(layer:keyof typeof layers,path:Point[])=>file.path(layer,path.map(([x,y])=>[X(x),mm(y)]));
    for(const ring of [p.outer,p.inner])draw(i?'LV-NEW-OUTER':'LV-OLD-OUTER',ring);
    for(const wall of p.walls)draw(i?'LV-NEW-WALL':'LV-OLD-WALL',rectangle(wall));
    for(const wall of schemes[i].core)draw(i?'LV-NEW-STAIR':'LV-OLD-STAIR',rectangle(wall));
    const swing=(u:number,v:number,w:number,sign:number)=>{
      const layer=i?'LV-NEW-DOOR':'LV-OLD-DOOR';
      draw(layer,[[u,v],[u,v+sign*w]]);
      file.arc(layer,X(u),mm(v),mm(w),sign>0?0:270,sign>0?90:360);
    };
    swing(d.x,r.y1,d.width,-1);
    swing(e.x,schemes[i].openings[1].y1,e.width,1);
    const line=(x:number,y:number,u:number,v:number)=>file.path(dim,[[x,y],[u,v]]);
    const w=mm(r.x1-r.x0),h=mm(r.y1-r.y0),l=X(r.x0),b=mm(r.y0),v=minY-510,u=maxX+dx+450;
    line(l,v,l+w,v);line(u,b,u,b+h);
    for(const x of [l,l+w])line(x,v-75,x,minY-100);
    for(const y of [b,b+h])line(maxX+dx+100,y,u+75,y);
    file.text(dim,l+w/2-180,v+80,String(w));
    file.text(dim,u+160,b+h/2,String(h));
    file.text(note,base,maxY+925,'LV LAB  /  '+p.plan+'  /  '+p.floor+'F  /  '+(i?'AFTER   ORIGINAL XY':'BEFORE   COPY X -'+shift),185);
    file.text(note,base,maxY+485,'PLAN (mm)     WALL H '+mm(p.wallHeight)+'     DOOR H '+mm(p.doorHeight)+'     FLOOR Z '+mm(p.bottom));
    file.text(note,X(s.x0)+300,mm((s.y0+s.y1)/2),'STAIR',110);
    file.text(note,l+w/2-100,b+130,'WC',95);
    file.text(note,base+500,(mm(s.y0)+minY)/2,'STORAGE');
    file.text(note,base,minY-1120,'WC CLEAR '+w+' x '+h+'     PARTITION T '+mm(p.t)+'     DOOR W '+mm(d.width)+'     LEFT JAMB OFFSET '+mm(d.x-r.x0));
    file.text(note,base,minY-1520,'AREA (m2)     WC '+p.roomArea.toFixed(3)+'     STORAGE '+p.storageArea.toFixed(3)+'     PARTITION '+p.wallArea.toFixed(3));
    file.text(note,base,minY-1920,'THRESHOLD '+p.thresholdArea.toFixed(3)+'     INSIDE '+p.usableArea.toFixed(3)+'     ADDITION '+p.add.toFixed(3));
    file.text(note,base,minY-2380,'CONCEPT ONLY   /   CONFIRM PARTITIONS, STRUCTURE AND SWINGS ON SITE',100);
  });
  return file.finish();
}
