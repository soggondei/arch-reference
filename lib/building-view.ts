import type {Mesh} from './building-types';

type V=[number,number,number];
export type Angle='street'|'terrace'|'aerial';
type Projection=(x:number,y:number,z:number)=>V;
type Frame={project:Projection;ground:(u:number,v:number)=>V|undefined;w:number;h:number;span:number;cx:number;cy:number};
const clamp=(a:number)=>Math.max(0,Math.min(1,a));
function limits(meshes:Mesh[],project:Projection){
  let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity,high=-Infinity,low=Infinity;
  for(const {positions:p} of meshes){
    for(let i=0;i<p.length;i+=3){
      const [x,y,z]=project(p[i],p[i+1],p[i+2]);
      left=Math.min(left,x);right=Math.max(right,x);bottom=Math.min(bottom,y);top=Math.max(top,y);
      high=Math.max(high,z);low=Math.min(low,z);
    }
  }
  if(![left,right,bottom,top,high,low].every(Number.isFinite)||right<=left||top<=bottom)throw new Error('투시도를 만들 수 있는 닫힌 외피가 없습니다.');
  return {left,right,bottom,top,low,high};
}

// One lens and sensor shift for the entire set. Vertical lines remain
// parallel in street views, as with an architectural shift lens.
export function viewFrame(meshes:Mesh[],azimuth:number,angle:Angle,w=840,h=1050):Frame{
  if(![w,h].every(n=>Number.isInteger(n)&&n>=32&&n<=4096)||w*h>8000000||!Number.isFinite(azimuth))throw new Error('카메라 설정을 확인하세요.');
  const {left,right,bottom,top,high,low}=limits(meshes,(x,y,z)=>[x,y,z]);
  const cx=(left+right)/2,cy=(bottom+top)/2;
  const span=Math.max(high-low,Math.hypot(right-left,top-bottom));
  const a=azimuth*Math.PI/180,dx=Math.cos(a),dy=Math.sin(a);
  const pitch=angle==='aerial'?.68:angle==='terrace'?.18:0;
  const c=Math.cos(pitch),s=Math.sin(pitch),dist=span*1.65;
  const ez=angle==='street'?1.65:high*.8+dist*s;
  const lens:Projection=(x,y,z)=>{
    const u=x-cx,v=y-cy,front=dist*c-u*dx-v*dy;
    const inv=1/(front*c-(z-ez)*s);
    return [(-dy*u+dx*v)*inv,(front*s+(z-ez)*c)*inv,inv];
  };
  const range=limits(meshes,lens);
  const scale=Math.min(w*.835/(range.right-range.left),h*.835/(range.top-range.bottom));
  const ox=w/2-scale*(range.left+range.right)/2,oy=h*.495+scale*(range.bottom+range.top)/2;
  const project:Projection=(x,y,z)=>{
    const [u,v,q]=lens(x,y,z);
    return [ox+scale*u,oy-scale*v,q];
  };
  function ground(u:number,v:number):V|undefined{
    const across=(u-ox)/scale,up=(oy-v)/scale;
    if(up*c>=s)return;
    const d=ez/(s-up*c),forward=dist*c-d*(c+up*s);
    return [cx+dx*forward-dy*across*d,cy+dy*forward+dx*across*d,d];
  }
  return {project,ground,w,h,span,cx,cy};
}

// Perspective-correct interpolation and depth testing. No WebGL context
// or online viewer is required. The sun uses the same triangular surfaces.
function raster(mesh:Mesh,project:Projection,w:number,h:number,depth:Float32Array,
  fill?:(pixel:number,i:number,u:number,v:number,t:number)=>void){
  const p=mesh.positions;
  for(let i=0;i<p.length;i+=9){
    const [ax,ay,az]=project(p[i],p[i+1],p[i+2]);
    const [bx,by,bz]=project(p[i+3],p[i+4],p[i+5]);
    const [cx,cy,cz]=project(p[i+6],p[i+7],p[i+8]);
    const det=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
    if(Math.abs(det)<1e-8)continue;
    const x0=Math.max(0,Math.ceil(Math.min(ax,bx,cx))),x1=Math.min(w-1,Math.floor(Math.max(ax,bx,cx)));
    const y0=Math.max(0,Math.ceil(Math.min(ay,by,cy))),y1=Math.min(h-1,Math.floor(Math.max(ay,by,cy)));
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
      const v=((x-ax)*(cy-ay)-(y-ay)*(cx-ax))/det;
      const t=((y-ay)*(bx-ax)-(x-ax)*(by-ay))/det;
      const u=1-v-t;
      if(Math.min(u,v,t)<-1e-7)continue;
      const k=y*w+x,d=fill?az*u+bz*v+cz*t:1+az*u+bz*v+cz*t;
      if(d<=depth[k])continue;
      depth[k]=d;
      if(fill)fill(k,i,u*az/d,v*bz/d,t*cz/d);
    }
  }
}

export function renderView(mesh:Mesh,frame:Frame,light:'day'|'evening'){
  const {w,h,project,ground,cx,cy,span}=frame;
  const night=light==='evening',rgba=new Uint8ClampedArray(4*w*h);
  const size=1024,k=size/(span*3.4),sx=-.56,sy=-.79;
  const shadow=new Float32Array(size*size);
  const sun:Projection=(x,y,z)=>[(x-cx-sx*z)*k+size/2,(y-cy-sy*z)*k+size/2,z];
  raster(mesh,sun,size,size,shadow);
  function shade(x:number,y:number,z:number){
    const u=Math.round((x-cx-sx*z)*k+size/2),v=Math.round((y-cy-sy*z)*k+size/2);
    if(u<1||v<1||u>=size-1||v>=size-1)return 0;
    const at=u+v*size,d=z+1+.115/k*15;
    return ((shadow[at]>d?2:0)+(shadow[at-1]>d?1:0)+(shadow[at+1]>d?1:0)+
      (shadow[at-size]>d?1:0)+(shadow[at+size]>d?1:0))/6;
  }
  for(let y=0;y<h;y++){
    const f=y/h,t=1-(1-f)**2;
    const r=night?32+t*208:153+t*100,g=night?56+t*116:193+t*54,b=night?93+t*48:217+t*22;
    for(let x=0;x<w;x++){
      const i=4*(x+y*w);
      const pt=ground(x,y);
      if(pt){
        const [u,v,d]=pt,dist2=((u-cx)**2+(v-cy)**2)/(span*span);
        const seam=d<span*3&&(Math.abs(u-Math.round(u))<.012||Math.abs(v-Math.round(v))<.012);
        const tone=1-.18*Math.exp(-dist2*9)-.19*shade(u,v,0)-(seam?.04:0);
        const fog=clamp((d/span-2.3)*.17);
        rgba[i]=(night?115:221)*tone*(1-fog)+r*fog;
        rgba[i+1]=(night?114:218)*tone*(1-fog)+g*fog;
        rgba[i+2]=(night?119:209)*tone*(1-fog)+b*fog;
      }else{rgba[i]=r;rgba[i+1]=g;rgba[i+2]=b;}
      rgba[i+3]=255;
    }
  }
  const {positions:p,normals:n,colors:m}=mesh;
  raster(mesh,project,w,h,new Float32Array(w*h),(pixel,i,u,v,t)=>{
    const x=u*p[i]+v*p[i+3]+t*p[i+6],y=u*p[i+1]+v*p[i+4]+t*p[i+7],z=u*p[i+2]+v*p[i+5]+t*p[i+8];
    const direct=clamp((sx*n[i]+sy*n[i+1]+n[i+2])*.72)*(1-shade(x,y,z));
    const gain=(night?.52:.77)+direct*(night?.34:.6)+.07*n[i+2]-.14*Math.exp(-z*1.1);
    let r=m[i],g=m[i+1],b=m[i+2];
    if(r>g*1.65&&Math.abs(n[i+2])<.1){
      const row=Math.floor(z/.08),s=(Math.abs(n[i])>.6?y:x)/.21+(row%2)*.5;
      const mortar=z/.08-row<.12||s-Math.floor(s)<.07;
      const noise=.96+.045*Math.cos(137*row+Math.floor(s)*31);
      r=r*noise+(mortar?.03:0);g=g*noise+(mortar?.105:0);b=b*noise+(mortar?.12:0);
    }
    const j=pixel*4;
    if(b>r*1.4&&g>.35){
      const refl=clamp(z/span+.085*Math.sin(2*x+3*y));
      rgba[j]=night?239:55+88*refl;rgba[j+1]=night?181:83+89*refl;rgba[j+2]=night?117:95+91*refl;
    }else{
      rgba[j]=255*r*gain+direct*8;
      rgba[j+1]=255*g*gain+(1-direct)*4;
      rgba[j+2]=255*b*gain+(1-direct)*(night?21:13);
    }
  });
  return rgba;
}
