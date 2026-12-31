import type {Facade,Storey} from './building-types';
import type {Raster} from './photo-study';
import {buildMesh} from './building-mesh';

type Vec=[number,number,number];
type Project=(x:number,y:number,z:number)=>Vec;
const frac=(x:number)=>x-Math.floor(x);
const clamp=(x:number)=>Math.max(0,Math.min(1,x));
function noise(x:number,y:number){
  let v=Math.imul(Math.floor(x),73856093)^Math.imul(Math.floor(y),19349663);
  v=Math.imul(v^(v>>>16),0x45d9f3b);
  return ((v^(v>>>13))&65535)/65535-.5;
}
function haze(x:number,y:number){
  const u=frac(x),v=frac(y),s=u*u*(3-2*u),t=v*v*(3-2*v);
  return ((1-s)*noise(x,y)+s*noise(x+1,y))*(1-t)+((1-s)*noise(x,y+1)+s*noise(x+1,y+1))*t;
}

// Inverse depth for the camera, positive height above datum for the sun.
function draw(p:number[],project:Project,w:number,h:number,
  shade?:(pixel:number,i:number,u:number,v:number,t:number)=>void){
  const depth=new Float32Array(w*h);
  let work=0;
  for(let i=0;i<p.length;i+=9){
    const [a,b,c]=project(p[i],p[i+1],p[i+2]);
    const [x,y,z]=project(p[i+3],p[i+4],p[i+5]);
    const [r,s,q]=project(p[i+6],p[i+7],p[i+8]);
    const det=(x-a)*(s-b)-(y-b)*(r-a);
    if(det>=-1e-9)continue;
    const left=Math.max(0,Math.ceil(Math.min(a,x,r))),right=Math.min(w-1,Math.floor(Math.max(a,x,r)));
    const top=Math.max(0,Math.ceil(Math.min(b,y,s))),bottom=Math.min(h-1,Math.floor(Math.max(b,y,s)));
    if(left>right||top>bottom)continue;
    work+=(right-left+1)*(bottom-top+1);
    if(work>64000000)throw new Error('외피가 너무 복잡합니다. 창호 수를 줄여 주세요.');
    for(let j=top;j<=bottom;j++)for(let k=left;k<=right;k++){
      const v=((k-a)*(s-b)-(j-b)*(r-a))/det,t=((j-b)*(x-a)-(k-a)*(y-b))/det,u=1-v-t;
      if(u< -1e-8||v< -1e-8||t< -1e-8)continue;
      const pixel=j*w+k,d=u*c+v*z+t*q;
      if(depth[pixel]>=d)continue;
      depth[pixel]=d;
      if(shade)shade(pixel,i,u*c/d,v*z/d,t*q/d);
    }
  }
  return depth;
}

/** Architectural shift lens, framed by the existing roof. This close-up is
 * a CAD reference for rendering, independent of the registered street photo. */
export function facadeView(floors:Storey[],finish:Facade,existing:'brick'|'white'|'unknown',corner:number,front:boolean):Raster{
  const upper=floors.at(-1),lower=floors.at(-2);
  if(upper?.role!=='addition'||lower?.role!=='existing'||Math.abs(upper.bottom-lower.top)>.002||
    !Number.isInteger(corner)||corner<0||corner>3)throw new Error('기존 최상층과 증축층, 입면 방향을 확인하세요.');
  const {positions:p,normals:n,colors:m,groups}=buildMesh([lower,upper],finish,existing==='brick'?'brick':'unknown');
  const width=1440,height=900,rgba=new Uint8ClampedArray(width*height*4);
  const xs=lower.ring.map(p=>p[0]),ys=lower.ring.map(p=>p[1]);
  const cx=(Math.min(...xs)+Math.max(...xs))/2,cy=(Math.min(...ys)+Math.max(...ys))/2;
  const span=Math.hypot(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys));
  const theta=(corner*90+(front?-65:-135))*Math.PI/180;
  const dx=Math.cos(theta),dy=Math.sin(theta),ez=lower.top-.18*span;
  const lens:Project=(x,y,z)=>{
    const a=x-cx,b=y-cy,d=2*span-dx*a-dy*b;
    if(d<.2*span)throw new Error('증축층과 기존층의 외곽선 위치를 확인하세요.');
    return [(dx*b-dy*a)/d,(z-ez)/d,1/d];
  };
  const bounds=(f:Storey)=>{
    const pts=f.ring.map(([x,y])=>lens(x,y,upper.top));
    return {left:Math.min(...pts.map(a=>a[0])),right:Math.max(...pts.map(a=>a[0])),
      top:Math.max(...pts.map(a=>a[1])),bottom:Math.min(...f.ring.map(([x,y])=>lens(x,y,upper.bottom)[1]))};
  };
  const frame=bounds(lower),box=bounds(upper);
  const mid=(frame.left+frame.right)/2;
  const scale=Math.min(width*.82/(frame.right-frame.left),height*.59/(frame.top-frame.bottom),
    width*.46/Math.max(mid-box.left,box.right-mid),height*.69/(box.top-box.bottom));
  const oy=height*.112+scale*Math.max(frame.top,box.top-.035*height/scale);
  const project:Project=(x,y,z)=>{
    const [a,b,d]=lens(x,y,z);
    return [width/2+(a-mid)*scale,oy-b*scale,d];
  };
  // Hard sunlight with a filtered shadow map for recessed frames and fins.
  const size=1536,k=size/(span*1.17+upper.top-lower.bottom);
  const angle=theta+(front?-1:.97),sx=.85*Math.cos(angle),sy=.85*Math.sin(angle);
  const centre=(upper.top+lower.bottom)/2;
  const sun:Project=(x,y,z)=>[(x-cx-sx*(z-centre))*k+size/2,(cy-y+sy*(z-centre))*k+size/2,z-lower.bottom+1];
  const shadow=draw(p,sun,size,size);
  const sunlight=(x:number,y:number,z:number)=>{
    const u=Math.round((x-cx-sx*(z-centre))*k+size/2),v=Math.round((cy-y+sy*(z-centre))*k+size/2);
    if(u<1||v<1||u>=size-1||v>=size-1)return 1;
    const i=v*size+u,h=z-lower.bottom+1+2.7/k;
    return 1-((shadow[i]>h?2:0)+(shadow[i-1]>h?1:0)+(shadow[i+1]>h?1:0)+
      (shadow[i-size]>h?1:0)+(shadow[i+size]>h?1:0))/6;
  };
  let g=0;
  draw(p,project,width,height,(pixel,i,u,v,t)=>{
    while(i>=3*(groups[g].start+groups[g].count))g++;
    const {role,surface}=groups[g],fresh=role==='addition';
    const x=p[i]*u+p[i+3]*v+p[i+6]*t,y=p[i+1]*u+p[i+4]*v+p[i+7]*t,z=p[i+2]*u+p[i+5]*v+p[i+8]*t;
    const a=n[i],b=n[i+1],c=n[i+2],pos=b*(cx-x)+a*(y-cy),h=z-(fresh?upper:lower).bottom;
    const lit=clamp((a*sx+b*sy+c)*1.16)*sunlight(x,y,z);
    const gain=.65+.48*lit+.095*c;
    const material=fresh?finish:existing;
    const row=pixel/width|0,col=pixel%width;
    let r=m[i],green=m[i+1],blue=m[i+2],grain=noise(col,row)*3;
    if(surface==='glass'){
      // Sky, horizon and reflected distant masses in the glazing.
      const q=pos+.015*haze(pos*5,h),bay=Math.floor(q*.68);
      const edge=.95+noise(bay,3)*1.35-.12*q;
      const sky=clamp((h-edge)*85),cloud=haze(q*.62,h*3)+.3*haze(q*3,h*7);
      const ref=sky*(.43+cloud*.32+h*.095)+(1-sky)*(.20+noise(bay,2)*.12+(frac(q*5)<.09 ? .11 : 0));
      const f=(.66+.34*lit)*clamp(ref)*r*(fresh?5.5:3);
      r=.08+.34*f;green=.11+.48*f;blue=.12+.58*f;
    }else{
      let tone=gain;
      if(surface==='wall'&&Math.abs(c)<.1){
        if(material==='brick'){
          const course=Math.floor(h/.08),unit=pos/.214+.5*(course%2);
          if(frac(unit)<.047||frac(h/.08)<.10){r=.67;green=.55;blue=.46;}
          else {r*=.87;blue*=1.22;tone+=noise(unit,course)*.27+noise(course,1)*.055;}
          grain*=4;
        }else if(material==='metal'){
          const band=frac(pos/.57);
          tone+=.09*h-.21+.14*noise(pos/.57,2)+.09/(1+((band-.3)*5)**2);
          grain+=noise(pos*120,2)*4;
        }else if(material==='stone'){
          tone+=.10*noise(pos/1.2,h/.6)+.045*haze(pos*12,h*28);
          if(frac(h/.6)<.018)tone*=.63;
          grain*=3;
        }
        if(fresh)tone*=1-.29/(1+h*h*47);
      }
      r*=tone;green*=tone;blue*=tone;
    }
    const j=pixel*4;
    rgba[j]=255*r+grain+lit*8;rgba[j+1]=255*green+grain+4;
    rgba[j+2]=255*blue+grain+14-13*lit;rgba[j+3]=255;
  });
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=(y*width+x)*4;
    if(rgba[i+3])continue;
    const t=clamp((y+.12*x)/height+.08);
    const f=haze(x/410,y/113)+.45*haze(x/118,y/50)+.19*haze(x/47,y/25);
    const mist=clamp(f*1.7-.05)*.49;
    const light=t+(1-t)*mist,d=noise(x,y)*2;
    rgba[i]=142+103*light+d;rgba[i+1]=182+65*light+d;rgba[i+2]=210+39*light+d;rgba[i+3]=255;
  }
  return {width,height,rgba};
}
