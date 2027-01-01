import {additionWalls,wallRing} from './building-mesh';
import type {Point3Plan as Point} from './building-types';
import type {Design} from './facade-series';

const colors={
  '0':7,'LV-REFERENCE':8,
  'LV-OLD-PLAN':30,'LV-OLD-ELEV':30,'LV-OLD-FINS':32,'LV-OLD-NOTE':7,
  'LV-NEW-PLAN':4,'LV-NEW-ELEV':4,'LV-NEW-FINS':142,'LV-NEW-NOTE':7
};
const finishes={metal:'ZINC',brick:'BRICK',stone:'STONE',white:'WHITE RENDER'};
const patterns={ribbon:'RIBBON',vertical:'VERTICAL',screen:'LOUVER SCREEN'};
const mm=(m:number)=>Number((m*1000).toFixed(3));
const invalid=()=>new Error('수정 전후 증축층의 안 번호와 외곽선, 창호 치수를 확인하세요.');

// Standalone AC1015 model space. Only generated coordinates, fixed layer
// names and labels are serialized. No user input or source CAD text.
export function dxfDrawing<Layer extends string>(left:number,bottom:number,right:number,top:number,palette:Record<Layer,number>){
  const out:string[]=[];
  let serial=16;
  const id=()=>(serial++).toString(16).toUpperCase();
  function put(...values:(number|string)[]){
    for(const n of values){
      if(typeof n==='number'){
        if(!Number.isFinite(n))throw invalid();
        out.push(Number.isInteger(n)?String(n):n.toFixed(6));
      }else{
        if(/[^\x20-\x7e]/.test(n))throw invalid();
        out.push(n);
      }
    }
  }
  const model=id(),paper=id(),spaces=[[model,'*Model_Space'],[paper,'*Paper_Space']];
  const section=(name:string)=>put(0,'SECTION',2,name);
  const end=()=>put(0,'ENDSEC');
  const view=1.12*Math.max(top-bottom,(right-left)/1.5);
  section('HEADER');
  put(9,'$ACADVER',1,'AC1015',9,'$HANDSEED',5,'100000',9,'$TILEMODE',70,1,
    9,'$INSUNITS',70,4,9,'$MEASUREMENT',70,1,9,'$INSBASE',10,0,20,0,30,0,
    9,'$EXTMIN',10,left,20,bottom,30,0,9,'$EXTMAX',10,right,20,top,30,0);
  end();
  section('TABLES');
  function table(type:string,count:number,rows:(symbol:(name:string,cls:string,handle?:string)=>void)=>void){
    const owner=id();
    put(0,'TABLE',2,type,5,owner,330,0,100,'AcDbSymbolTable',70,count);
    rows((name,cls,h=id())=>put(0,type,5,h,330,owner,100,'AcDbSymbolTableRecord',100,cls,2,name,70,0));
    put(0,'ENDTAB');
  }
  table('VPORT',1,row=>{
    row('*ACTIVE','AcDbViewportTableRecord');
    put(10,0,20,0,11,1,21,1,12,(left+right)/2,22,(bottom+top)/2,13,0,23,0,14,1,24,1,
      15,1,25,1,16,0,26,0,36,1,17,0,27,0,37,0,40,view,41,1.5,42,50,43,0,44,0,
      50,0,51,0,71,0,72,1000,73,1,74,3,75,0,76,0,77,0,78,0);
  });
  table('LTYPE',3,row=>{
    for(const name of ['BYBLOCK','BYLAYER','CONTINUOUS']){
      row(name,'AcDbLinetypeTableRecord');
      put(3,'',72,65,73,0,40,0);
    }
  });
  table('LAYER',Object.keys(palette).length,row=>{
    for(const name of Object.keys(palette) as Layer[]){
      row(name,'AcDbLayerTableRecord');
      put(62,palette[name],6,'CONTINUOUS');
    }
  });
  table('STYLE',1,row=>{
    row('STANDARD','AcDbTextStyleTableRecord');
    put(40,0,41,1,50,0,71,0,42,120,3,'txt',4,'');
  });
  table('APPID',1,row=>row('ACAD','AcDbRegAppTableRecord'));
  table('BLOCK_RECORD',2,row=>{
    for(const [h,name] of spaces)row(name,'AcDbBlockTableRecord',h);
  });
  end();
  section('BLOCKS');
  for(const [h,name] of spaces){
    put(0,'BLOCK',5,id(),330,h,100,'AcDbEntity',67,Number(h===paper),8,'0',
      100,'AcDbBlockBegin',2,name,70,0,10,0,20,0,30,0,3,name,1,'',
      0,'ENDBLK',5,id(),330,h,100,'AcDbEntity',67,Number(h===paper),8,'0',100,'AcDbBlockEnd');
  }
  end();
  section('ENTITIES');
  function path(layer:Layer,points:Point[]){
    put(0,'LWPOLYLINE',5,id(),330,model,100,'AcDbEntity',8,layer,100,'AcDbPolyline',90,points.length,70,Number(points.length>2));
    for(const [x,y] of points)put(10,x,20,y);
  }
  function text(layer:Layer,x:number,y:number,value:string,size=120){
    put(0,'TEXT',5,id(),330,model,100,'AcDbEntity',8,layer,100,'AcDbText',
      10,x,20,y,30,0,40,size,1,value,7,'STANDARD',100,'AcDbText',73,0);
  }
  function arc(layer:Layer,x:number,y:number,r:number,start:number,end:number){
    put(0,'ARC',5,id(),330,model,100,'AcDbEntity',8,layer,100,'AcDbCircle',
      10,x,20,y,30,0,40,r,100,'AcDbArc',50,start,51,end);
  }
  return {path,text,arc,finish:()=>{end();put(0,'EOF');return out.join('\r\n')+'\r\n';}};
}

function scheme(d:Design){
  const level=d.model.floors.at(-1);
  if(!level||level.role!=='addition'||!['A','B'].includes(d.model.id)||
    !Object.hasOwn(finishes,d.finish)||!Object.hasOwn(patterns,d.pattern)||
    !Number.isSafeInteger(level.floor)||level.floor<=0||!level.openings.length||level.openings.length>192)throw invalid();
  const ring=wallRing(level.ring);
  const walls=additionWalls(level);
  let sequence=0;
  const windows=walls.map(w=>w.openings.map(o=>({...o,id:'W'+String(++sequence).padStart(2,'0')})));
  return {level,ring,walls,windows,legend:finishes[d.finish]+' / '+patterns[d.pattern]};
}

/** The right-hand plan is in the original CAD XY frame (converted to mm).
 * Only the left comparison copy and elevations have a display translation.
 * Window numbering follows the CCW wall traversal used in the IFC file. */
export function exportEditDxf(before:Design,after:Design):string{
  const prior=scheme(before),next=scheme(after);
  const {level,ring,walls}=next;
  const h=mm(level.top-level.bottom);
  if(before.model.id!==after.model.id||prior.level.floor!==level.floor||
    prior.level.top!==level.top||prior.level.bottom!==level.bottom||!(h>0&&h<=12000)||
    prior.ring.length!==ring.length||ring.some(([x,y],i)=>
      Math.hypot(x-prior.ring[i][0],y-prior.ring[i][1])>1e-7))throw invalid();
  const x=ring.map(p=>mm(p[0])),y=ring.map(p=>mm(p[1]));
  const minX=Math.min(...x),maxY=Math.max(...y),minY=Math.min(...y);
  const faces=walls.map((_,i)=>i).filter(i=>prior.windows[i].length||next.windows[i].length);
  const width=Math.max(12000,Math.max(...x)-minX,...faces.map(i=>mm(walls[i].width)));
  const shift=width+2200;
  const tableY=minY-1050-faces.length*(h+1450);
  const endY=tableY-Math.max(prior.level.openings.length,level.openings.length)*275-1200;
  const file=dxfDrawing(minX-shift-600,endY-400,minX+width+600,maxY+1800,colors);
  const ref='LV-REFERENCE';
  for(const design of [prior,next]){
    const old=design===prior,move=old?-shift:0,base=minX+move;
    const note=old?'LV-OLD-NOTE':'LV-NEW-NOTE';
    const plan=old?'LV-OLD-PLAN':'LV-NEW-PLAN';
    const elev=old?'LV-OLD-ELEV':'LV-NEW-ELEV';
    const fins=old?'LV-OLD-FINS':'LV-NEW-FINS';
    const name=old?'BEFORE':'AFTER';
    file.text(note,base,maxY+1250,'LV LAB  /  '+after.model.id+'  /  '+level.floor+'F  /  '+name+'  /  '+design.legend,175);
    file.text(note,base,maxY+820,'PLAN   '+(old?'COPY X -'+shift+' mm':'ORIGINAL XY (mm)')+'   /   FLOOR Z '+mm(level.bottom)+'   /   HEIGHT '+h);
    file.path(ref,design.level.ring.map(([u,v])=>[mm(u)+move,mm(v)]));
    const columns=[0,1050,2070,3760,5460,7150,8750,10450];
    const row=(y:number,values:(string|number)[])=>values.forEach((v,i)=>file.text(note,base+columns[i],y,String(v)));
    row(tableY,['ID','FACE','OFFSET','WIDTH','HEIGHT','SILL','HEAD','FINS']);
    let index=0;
    faces.forEach((i,k)=>{
      const [u,v]=ring[i],[a,b]=ring[(i+1)%ring.length],w=walls[i].width;
      const dx=(a-u)/w,dy=(b-v)/w;
      const point=(s:number,d:number):Point=>[mm(u+dx*s-dy*d)+move,mm(v+dy*s+dx*d)];
      const z=minY-1600-h-k*(h+1450);
      file.text(note,base,z+h+310,'ELEVATION  F'+(i+1)+'  /  LENGTH '+mm(w)+'  /  '+name);
      file.path(ref,[[base,z],[base+mm(w),z],[base+mm(w),z+h],[base,z+h]]);
      for(const o of design.windows[i]){
        const {from,depth,span,rise,sill,id}=o;
        const l=base+mm(from),r=base+mm(from+span),lo=z+mm(sill),hi=z+mm(sill+rise);
        file.path(plan,depth>0?[point(from,0),point(from+span,0),point(from+span,depth),point(from,depth)]:
          [point(from,0),point(from+span,0)]);
        file.path(elev,[[l,lo],[r,lo],[r,hi],[l,hi]]);
        for(let n=0;n<o.fins;n++){
          const center=(l+(n+.5)*(r-l)/o.fins);
          file.path(fins,[[center,lo],[center,hi]]);
        }
        const [px,py]=point(from+span/2,-.28);
        const size=Math.min(120,mm(span)/(id.length+2));
        file.text(note,px-size*id.length/2,py-size/2,id,size);
        file.text(note,(l+r-size*id.length)/2,z-290,id,size);
        row(tableY-275*(++index),[id,'F'+(i+1),mm(from),mm(span),mm(rise),mm(sill),mm(sill+rise),o.fins]);
      }
    });
    file.text(note,base,endY+420,'mm  /  OFFSET FROM FACE START (CCW)  /  SILL AND HEAD FROM FLOOR');
    file.text(note,base,endY+140,'CONCEPT ONLY  /  CHECK SITE DIMENSIONS AND STRUCTURAL CLEARANCES');
  }
  return file.finish();
}
