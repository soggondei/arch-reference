import type {Mesh,Facade} from './building-types';
import type {Camera} from './photo-camera';

export type PhotoOverlayInput={
  rgba:Uint8ClampedArray;width:number;height:number;mesh:Mesh;camera:Camera;finish:Facade;
  /** Continuous existing façade below the roof, without openings or stair. */
  occluder?:Mesh;
  /** Any nonzero pixel protects a foreground object, including its original alpha. */
  protect?:Uint8Array;light?:'left'|'right'|'flat';
};
type Triangle={i:number;left:number;right:number;top:number;bottom:number;area:number;surface:string};
const clamp=(n:number)=>Math.max(0,Math.min(1,n));
const bad=():never=>{throw new Error('증축층의 투영 범위가 올바르지 않습니다. 사진과 기준점의 순서를 확인하세요.');};
const fract=(x:number)=>x-Math.floor(x);
// Repeatable grain keeps the lighting fixed when the user compares two options.
function grain(x:number,y:number){
  let n=Math.imul(x,73856093)^Math.imul(y,19349663);
  n=Math.imul(n^(n>>>16),0x45d9f3b);
  return ((n^(n>>>13))&65535)/65535-.5;
}

function illumination(rgba:Uint8ClampedArray,w:number,h:number){
  // Estimate the highlight level once from the same photograph for both options.
  const samples=[];
  for(let y=0;y<h;y+=Math.max(1,h>>5))for(let x=0;x<w;x+=Math.max(1,w>>5)){
    const k=(y*w+x)*4;
    if(rgba[k+3]>200)samples.push(.21*rgba[k]+.72*rgba[k+1]+.07*rgba[k+2]);
  }
  if(!samples.length)return 1;
  samples.sort((a,b)=>a-b);
  return .70+.36*clamp(samples[Math.floor(samples.length*.8)]/226);
}

function projectSurface({camera,width,height}:PhotoOverlayInput,mesh:Mesh,existing:boolean){
  const {positions:p,normals:n,colors}=mesh;
  const groups=(mesh as Mesh&{groups?:{role:string;start:number;count:number;surface:string}[]}).groups;
  if(!p.length||p.length%9||p.length>1800000||n.length!==p.length||colors.length!==p.length||
      !p.every(Number.isFinite)||!n.every(Number.isFinite)||!colors.every(c=>c>=0&&c<=1)||
      groups?.some(g=>g.role!==(existing?'existing':'addition')))
    throw new Error(existing?'가림 영역에는 기존 건물의 최상층만 사용하세요.':'증축층 외피만 선택해 주세요.');
  const screen=new Float64Array(p.length),triangles:Triangle[]=[];
  let x0=Infinity,y0=Infinity,base=Infinity,x1=-Infinity,y1=-Infinity,high=-Infinity;
  let clipped=false,work=0;
  for(let i=0;i<p.length;i+=3){
    const x=p[i],y=p[i+1],z=p[i+2];
    x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
    base=Math.min(base,z);high=Math.max(high,z);
    const [u,v,q]=camera.project(x,y,z);
    if(!Number.isFinite(u+v+q)||q<=0||Math.abs(u)>width*100||Math.abs(v)>height*100)bad();
    if(u<0||v<0||u>width||v>height)clipped=true;
    screen[i]=u;screen[i+1]=v;screen[i+2]=q;
  }
  if(high<=base)bad();
  let group=0;
  for(let i=0;i<p.length;i+=9){
    // The bottom cap belongs inside the existing building. Drawing it would
    // erase the top of the photographed façade when looking up from the street.
    // Window heads also face down. Keep them to close the reveal above the glass.
    if(n[i+2]<-.99&&p[i+2]<=base+1e-7)continue;
    while(groups?.[group]&&i>=3*(groups[group].start+groups[group].count))group++;
    const a=screen[i],b=screen[i+1],c=screen[i+3],d=screen[i+4],e=screen[i+6],f=screen[i+7];
    const area=(c-a)*(f-b)-(d-b)*(e-a);
    if(area>=-1e-10)continue; // outward CCW in CAD, y points down in the image
    const left=Math.max(0,Math.floor(Math.min(a,c,e))),right=Math.min(width,Math.ceil(Math.max(a,c,e)));
    const top=Math.max(0,Math.floor(Math.min(b,d,f))),bottom=Math.min(height,Math.ceil(Math.max(b,d,f)));
    if(left>=right||top>=bottom)continue;
    work+=(right-left)*(bottom-top);
    if(work>90000000)throw new Error('투영 범위가 너무 큽니다. 사진 해상도를 줄이고 기준점을 확인하세요.');
    triangles.push({i,area,left,right,top,bottom,surface:groups?.[group]?.surface??'wall'});
  }
  // The horizontal gradient of the camera around the model centre gives
  // the same image-space sun direction on all the facets of a façade.
  const cx=(x0+x1)/2,cy=(y0+y1)/2,cz=(base+high)/2;
  const center=camera.project(cx,cy,cz)[0];
  const dx=camera.project(cx+.01,cy,cz)[0]-center,dy=camera.project(cx,cy+.01,cz)[0]-center;
  const len=Math.hypot(dx,dy);
  if(!Number.isFinite(len)||len<=0)bad();
  return {screen,triangles,base,high,clipped,rx:dx/len,ry:dy/len};
}

// Rotated-grid multisampling. Rasterize horizontal strips to keep memory
// bounded even for large photos. All triangles share the same depth buffer.
const sampleX=[.375,.875,.125,.625],sampleY=[.125,.375,.625,.875];
export function photoOverlay(input:PhotoOverlayInput){
  const {rgba,width:w,height:h,mesh,finish,protect,light='left'}=input;
  if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>16384||h>16384||
     w*h>24000000||rgba.length!==w*h*4||(protect&&protect.length!==w*h))
    throw new Error('사진 크기와 보호 영역을 확인하세요. 최대 2,400만 화소까지 지원합니다.');
  const {screen,triangles,clipped,base,high,rx,ry}=projectSurface(input,mesh,false);
  const pixels=new Uint8ClampedArray(rgba),mask=new Uint8Array(w*h);
  let count=0;
  if(!triangles.length)return {pixels,mask,count,clipped:true};
  const {positions:p,normals:n,colors:c}=mesh;
  const exposure=illumination(rgba,w,h),lightSide=light==='left'?-1:light==='right'?1:0;
  const first=triangles.reduce((a,b)=>Math.min(a,b.top),h);
  const last=triangles.reduce((a,b)=>Math.max(a,b.bottom),0);
  const front=input.occluder?projectSurface(input,input.occluder,true):undefined;
  const passes=front?[...front.triangles.filter(t=>t.bottom>first&&t.top<last),...triangles]:triangles;
  const nHidden=passes.length-triangles.length;
  const rows=Math.min(last-first,Math.max(1,Math.floor(65536/w)));
  const depths=new Float64Array(4*w*rows),rgb=new Uint8ClampedArray(depths.length*3);
  for(let y0=first;y0<last;y0+=rows){
    const end=Math.min(y0+rows,last);
    depths.fill(0);
    for(let index=0;index<passes.length;index++){
      const t=passes[index];
      if(t.bottom<=y0||t.top>=end)continue;
      const hide=index<nHidden,s=hide?front!.screen:screen;
      const {i,area}=t;
      const a=s[i],b=s[i+1],dx=s[i+3]-a,dy=s[i+4]-b,ex=s[i+6]-a,ey=s[i+7]-b;
      const qa=s[i+2],qb=s[i+5],qc=s[i+8];
      const nx=hide?0:n[i],ny=hide?0:n[i+1],nz=hide?1:n[i+2];
      const horizontal=nx*rx+ny*ry;
      const sun=lightSide?clamp(.28+lightSide*horizontal*.91+nz*.59):.38;
      const gain=exposure*(.79+sun*.42);
      const face=t.surface==='wall'&&Math.abs(nz)<.01;
      const zinc=face&&finish==='metal';
      // Horizontal distance along this wall, in real metres. The supplied
      // mesh already has seams, reveals and coping, so keep their positions.
      const along=(j:number)=>hide?0:-ny*p[j]+nx*p[j+1];
      const ua=along(i),ub=along(i+3),uc=along(i+6);
      const lo=Math.min(ua,ub,uc),span=Math.max(ua,ub,uc)-lo;
      const panel=zinc&&span>.05&&span<.65;
      const seed=grain(Math.round(lo*1000),Math.round(horizontal*1000));
      const glint=panel?.25+seed*.30:0;
      for(let y=Math.max(y0,t.top);y<Math.min(t.bottom,end);y++)for(let x=t.left;x<t.right;x++){
        if(protect?.[y*w+x])continue;
        const grainPx=grain(x,y)*4;
        for(let j=0;j<4;j++){
          const px=x+sampleX[j]-a,py=y+sampleY[j]-b;
          const v=(px*ey-py*ex)/area,f=(py*dx-px*dy)/area,u=1-v-f;
          if(u< -1e-8||v< -1e-8||f< -1e-8)continue;
          const k=((y-y0)*w+x)*4+j;
          const depth=u*qa+v*qb+f*qc;
          // A negative entry means the original photo is in front at this
          // subpixel. Its RGB must never be replaced with rendered pixels.
          if(depth<=Math.abs(depths[k]))continue;
          if(hide){depths[k]=-depth;continue;}
          depths[k]=depth;
          // Correct both distance and elevation for perspective.
          const l=u*qa/depth,m=v*qb/depth,r=f*qc/depth;
          const z=l*p[i+2]+m*p[i+5]+r*p[i+8]-base;
          const height=clamp(z/(high-base));
          const distance=l*ua+m*ub+r*uc;
          let scale=1,highlight=0;
          if(t.surface==='glass'){
            // Keep the rhythm of the recessed glazing readable at street scale.
            scale=.65+.6*height;
            highlight=height*20+Math.sin(distance*2+z)*4;
          }else if(zinc){
            // Soft, directional sky reflection over cool satin metal.
            scale=.93+.18*height;
            highlight=5+height*11;
            if(panel){
              const pos=clamp((distance-lo)/span);
              const offset=(pos-glint)*4;
              highlight+=(6+sun*8)/(1+offset*offset)+seed*8+grain(Math.floor(distance*240),7)*3;
              if(pos<.022)highlight+=13;
              if(pos>.955)scale*=.92;
            }
          }else if(face&&finish==='brick'){
            const course=Math.floor(z/.08);
            const joint=distance/.21+.5*(course%2);
            if(fract(joint)<.05)highlight+=34;
            else scale+=grain(Math.floor(joint),course)*.09;
          }else if(face&&finish==='stone'){
            if(fract(z/.6)<.012)scale=.72;
            else scale+=.035*grain(Math.floor(distance*21),Math.floor(z*19));
          }
          // A small contact shadow stays on the addition, not the source.
          const shadow=face?1-.24/(1+z*z*260):1;
          const lit=gain*scale*shadow*255;
          const shine=highlight*exposure*shadow+grainPx;
          const q=k*3;
          rgb[q]=lit*c[i]+shine+sun*8;
          rgb[q+1]=lit*c[i+1]+shine+2;
          rgb[q+2]=lit*c[i+2]+shine+(1-sun)*(zinc?9:5);
        }
      }
    }
    for(let idx=0;idx<w*(end-y0);idx++){
      let hits=0,red=0,green=0,blue=0;
      for(let j=idx*4;j<idx*4+4;j++){
        if(depths[j]<=0)continue;
        hits++;red+=rgb[3*j];green+=rgb[3*j+1];blue+=rgb[3*j+2];
      }
      if(!hits)continue;
      const pixel=y0*w+idx,i=4*pixel;
      const behind=(4-hits)*rgba[i+3]/255,alpha=hits+behind;
      pixels[i]=(red+behind*rgba[i])/alpha;
      pixels[i+1]=(green+behind*rgba[i+1])/alpha;
      pixels[i+2]=(blue+behind*rgba[i+2])/alpha;
      pixels[i+3]=alpha*255/4;
      mask[pixel]=1;count++;
    }
  }
  return {pixels,mask,count,clipped};
}
