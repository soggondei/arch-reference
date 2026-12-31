import type {BuildingStudy} from './building-study';
import type {Facade} from './building-types';
import {buildMesh} from './building-mesh';
import {viewFrame,renderView} from './building-view';
import {fitPhotoCamera,type Point,type Vec} from './photo-camera';
import {photoOverlay} from './photo-overlay';

export type PhotoPose={corner:number;front:boolean;lower:number;parapet:number};
export type Raster={width:number;height:number;rgba:Uint8ClampedArray};
export type PhotoOptions={points:Point[];pose:PhotoPose;finish:Facade;light:'left'|'right'|'flat';polygons:Point[][]};

function datum(study:BuildingStudy,pose:PhotoPose){
  const levels=study.models[0].floors.filter(f=>f.role==='existing');
  const roof=levels.at(-1),lower=levels.find(f=>f.floor===pose.lower);
  if(!roof||!lower||roof.ring.length!==4||!Number.isInteger(pose.corner)||pose.corner<0||pose.corner>3||
    !Number.isFinite(pose.parapet)||pose.parapet<0||pose.parapet>2.5)throw new Error('기존 최상층의 외벽과 기준 층, 난간 높이를 확인하세요.');
  const xs=roof.ring.map(p=>p[0]),ys=roof.ring.map(p=>p[1]);
  const x=Math.min(...xs),y=Math.min(...ys),w=Math.max(...xs),h=Math.max(...ys);
  const ring:Point[]=[[x,y],[w,y],[w,h],[x,h]];
  if(ring.some(([u,v])=>!roof.ring.some(([a,b])=>Math.hypot(a-u,b-v)<.002)))
    throw new Error('현재 사진 정합은 도면 축에 평행한 직사각형 최상층을 지원합니다.');
  const coords=(pose.front?[0,1]:[3,0,1]).map(i=>ring[(i+pose.corner)%4]);
  const world:Vec[]=[roof.top+pose.parapet,lower.bottom].flatMap(z=>coords.map(([x,y]):Vec=>[x,y,z]));
  return {world,roof,azimuth:((pose.front?270:225)+90*pose.corner)%360};
}

export function photoGuide(study:BuildingStudy,pose:PhotoPose,width=352,height=440){
  const {world,azimuth}=datum(study,pose);
  const meshes=study.models.map((m,i)=>buildMesh(m.floors.flatMap(f=>f.role==='stair'&&pose.parapet>0?[]:
    [!i&&f.role==='existing'&&f.floor===study.count?{...f,top:f.top+pose.parapet}:f]),'metal',study.material));
  const frame=viewFrame(meshes,azimuth,'street',width,height);
  const points=world.map((p):Point=>{const [x,y]=frame.project(...p);return [x,y];});
  return {width,height,rgba:renderView(meshes[0],frame,'day'),points};
}

// Protect objects in front of the building. Multiple regions are a union,
// so overlapping outlines cannot expose a previously protected cable.
export function protection(polygons:Point[][],width:number,height:number){
  if(!polygons.length)return;
  if(![width,height].every(n=>Number.isInteger(n)&&n>0&&n<=8192)||width*height>8000000||
      polygons.length>40||polygons.some(r=>r.length<3||r.length>160||
      r.some(([x,y])=>!Number.isFinite(x+y)||x<0||y<0||x>width||y>height)))
    throw new Error('보호 영역 꼭짓점을 사진 안에 3~160개 지정하세요. 최대 40곳까지 지원합니다.');
  const mask=new Uint8Array(width*height);
  for(const ring of polygons){
    const ys=ring.map(p=>p[1]);
    for(let y=Math.floor(Math.min(...ys));y<Math.max(...ys);y++){
      const cuts:number[]=[],v=y+.5;
      ring.forEach(([x0,y0],i)=>{
        const [x1,y1]=ring[(i+1)%ring.length];
        if((y0>v)!==(y1>v))cuts.push(x0+(v-y0)*(x1-x0)/(y1-y0));
      });
      cuts.sort((a,b)=>a-b);
      for(let k=0;k+1<cuts.length;k+=2){
        const begin=Math.max(0,Math.ceil(cuts[k]-.5)),end=Math.min(width,Math.ceil(cuts[k+1]-.5));
        mask.fill(1,y*width+begin,y*width+end);
      }
    }
  }
  return mask;
}

export function matchPhoto(study:BuildingStudy,image:Raster,opt:PhotoOptions){
  const {width,height}=image,{finish,pose,light,points}=opt;
  const {roof,world}=datum(study,pose);
  const camera=fitPhotoCamera(world,points,width,height);
  const protect=protection(opt.polygons,width,height);
  // In steep street views, a step on the far façade can project well below
  // the upper storey. Extend the depth mask down the continuous façade,
  // stopping before a setback or the lowest registered level.
  let bottomZ=roof.bottom;
  for(const f of study.models[0].floors.slice().reverse()){
    if(f.role!=='existing'||f.floor>=roof.floor)continue;
    if(f.floor<pose.lower||Math.abs(f.top-bottomZ)>.002||f.ring.length!==roof.ring.length||
      !f.ring.every(([x,y])=>roof.ring.some(([u,v])=>Math.hypot(x-u,y-v)<.002)))break;
    bottomZ=f.bottom;
  }
  const occluder=buildMesh([{...roof,bottom:bottomZ,openings:[],top:roof.top+pose.parapet}],finish);
  const variants=study.models.slice(1).map((m,i)=>{
    const addition=m.floors.at(-1);
    if(m.id!==(i?'B':'A')||addition?.role!=='addition'||Math.abs(addition.bottom-roof.top)>.002||
      addition.top<=roof.top+pose.parapet)throw new Error('증축층의 하단과 상단이 기존 지붕 높이에 맞지 않습니다.');
    const mesh=buildMesh([addition],finish);
    const layer=photoOverlay({...image,mesh,finish,light,camera,protect,occluder});
    if(!layer.count)throw new Error(m.id+'안 증축부가 보이지 않습니다. 기준점과 가림 영역을 확인하세요.');
    return {...layer,id:m.id,add:m.add,gross:m.gross};
  });
  if(variants.length!==2)throw new Error('A안과 B안의 외곽선을 함께 불러오세요.');
  let different=0,left=width,right=-1,top=height,bottom=-1;
  const [a,b]=variants;
  for(let i=0;i<a.mask.length;i++){
    if(!a.mask[i]&&!b.mask[i])continue;
    different+=a.mask[i]^b.mask[i];
    const x=i%width,y=Math.floor(i/width);
    left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  // The union of A and B fixes one common crop including the original roof.
  const w=Math.min(width,Math.ceil(Math.max(100,(right-left+1)*1.42,(bottom-top+1)*1.75)));
  const h=Math.min(height,Math.ceil(Math.max(w*.55,(bottom-top+1)*1.42)));
  const crop={x:Math.max(0,Math.min(width-w,Math.round((left+right-w)/2))),
    y:Math.max(0,Math.min(height-h,Math.round(top-(h-bottom+top)*.35))),w,h};
  return {variants,error:camera.error,notes:camera.notes,different,clipped:a.clipped||b.clipped,crop};
}
