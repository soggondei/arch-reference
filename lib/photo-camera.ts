export type Point=[number,number];
export type Vec=[number,number,number];
export type Camera={
  /** Pixel x, pixel y (down), reciprocal camera depth. */
  project:(x:number,y:number,z:number)=>Vec;
  /** Root mean squared reprojection distance, in source image pixels. */
  error:number;
  notes:string[];
};

const norm=(x:number,y:number)=>Math.hypot(x,y);
const clamp=(x:number,a:number,b:number)=>Math.max(a,Math.min(b,x));
const fail=(message:string):never=>{throw new Error(message);};
const invalid='사진과 CAD 기준점을 확인하세요. 위쪽 모서리를 왼쪽부터 짚고 같은 순서로 아래쪽 모서리를 짚으세요.';
const mismatch='사진과 도면이 맞지 않습니다. 보이는 면과 층 높이, 모서리 위치를 다시 확인하세요.';

// Damped least squares, at most nine parameters. Values are dimensionless
// so an offset CAD origin or resampled photo doesn't change the conditioning.
function minimize(start:number[],residual:(p:number[])=>number[]){
  let p=start,r=residual(p),lambda=.001;
  const cost=(v:number[])=>v.reduce((s,x)=>s+x*x,0);
  const dot=(u:number[],v:number[])=>u.reduce((s,x,i)=>s+x*v[i],0);
  for(let step=0;step<60;step++){
    const columns=p.map((x,i)=>{
      const b=p.slice(),h=1e-6*(1+Math.abs(x));
      b[i]+=h;
      return residual(b).map((v,j)=>(v-r[j])/h);
    });
    const a=columns.map((c,i)=>[...columns.map((v,j)=>dot(c,v)+(i===j?lambda:0)),-dot(c,r)]);
    // J'J + lambda I is positive definite.
    for(let i=0;i<a.length;i++){
      for(let j=i+1;j<a.length;j++){
        const f=a[j][i]/a[i][i];
        for(let k=i;k<=a.length;k++)a[j][k]-=f*a[i][k];
      }
    }
    const next=p.slice();
    for(let i=a.length-1;i>=0;i--){
      let d=a[i][a.length];
      for(let j=i+1;j<a.length;j++)d-=a[i][j]*(next[j]-p[j]);
      next[i]+=d/a[i][i];
    }
    next[2]=clamp(next[2],.001,10);
    next[3]=clamp(next[3],-1.55,1.55);
    next[4]=clamp(next[4],-1.45,1.45);
    next[5]=clamp(next[5],-1.1,1.1);
    next[6]=clamp(next[6],.0001,Math.min(10,next[2]*8));
    for(let j=7;j<next.length;j++)next[j]=clamp(next[j],-.8,.8);
    const trial=residual(next),improvement=cost(r)-cost(trial);
    if(improvement>0){
      p=next;r=trial;lambda=Math.max(1e-10,lambda/3);
      if(improvement<1e-16)break;
    }else if((lambda*=8)>1e7)break;
  }
  return {p,cost:cost(r)};
}

// World points are expressed in a local right-handed frame, Z up.
// Apply yaw, pitch and roll, then perspective. With two façades we
// can also estimate a shifted principal point (cropped / corrected photo).
function lens([u,v,scale,yaw,pitch,roll,k,ox=0,oy=0]:number[]){
  const a=Math.sin(yaw),b=Math.cos(yaw),s=Math.sin(pitch),c=Math.cos(pitch);
  const m=Math.cos(roll),n=Math.sin(roll);
  return ([x,y,z]:Vec):Vec=>{
    const h=b*x-a*y,d=a*x+b*y,t=s*d-c*z;
    const depth=1+k*(c*d+s*z);
    const q=1/Math.max(depth,.01);
    return [ox+(u-ox+scale*(m*h-n*t))*q,oy+(v-oy+scale*(n*h+m*t))*q,depth];
  };
}

/**
 * Six points: upper left, nearest corner, upper right (CCW in CAD),
 * then the same XYs at a lower elevation. Use two corners per row
 * for a single visible façade. CAD lengths in metres, clicks in pixels.
 */
export function fitPhotoCamera(world:Vec[],pixels:Point[],width:number,height:number):Camera{
  const ok=(v:number[],length:number)=>Array.isArray(v)&&v.length===length&&Array.from(v).every(Number.isFinite);
  if(![width,height].every(n=>Number.isInteger(n)&&n>=32&&n<=50000)||
    !Array.isArray(world)||!Array.isArray(pixels)||![4,6].includes(world.length)||world.length!==pixels.length||
    !Array.from(world).every(v=>ok(v,3))||
    !Array.from(pixels).every(v=>ok(v,2)&&v[0]>=0&&v[0]<=width&&v[1]>=0&&v[1]<=height))fail(invalid);
  const cols=world.length/2,corner=cols===3,dim=Math.max(width,height);
  const rise=world[0][2]-world[cols][2];
  const [x0,y0]=world[cols-2],dx=world[cols-1][0]-x0,dy=world[cols-1][1]-y0;
  const right=norm(dx,dy),left=norm(world[0][0]-x0,world[0][1]-y0);
  const span=Math.max(rise,right,left);
  if(!Number.isFinite(span)||span>10000||right<.1||rise<.25||corner&&left<.1)fail(invalid);
  const ex=dx/right,ey=dy/right,z0=world[0][2]-rise/2;
  const local=(x:number,y:number,z:number):Vec=>[
    ((x-x0)*ex+(y-y0)*ey)/span,((y-y0)*ex-(x-x0)*ey)/span,(z-z0)/span
  ];
  const points=world.map(p=>local(...p));
  if(corner&&(points[0][1]<=0||Math.abs(points[0][0])*span>left*.005))
    fail('CAD 외벽의 직각 모서리를 반시계 방향으로 선택하세요.');
  let colWidth=Infinity,colHeight=Infinity,drift=0,drop=0;
  for(let i=0;i<cols;i++){
    const a=world[i],b=world[i+cols];
    if(Math.abs(a[2]-world[0][2])>.001||Math.abs(b[2]-world[cols][2])>.001||
      norm(a[0]-b[0],a[1]-b[1])>.001)fail('위아래 기준점의 평면 좌표가 일치하고 각 줄의 높이가 같아야 합니다.');
    const [u,v]=pixels[i],[w,h]=pixels[i+cols];
    if(h-v<Math.max(10,dim*.015)||Math.abs(w-u)>(h-v)*1.6)fail(invalid);
    drift+=w-u;drop+=h-v;
    colHeight=Math.min(colHeight,h-v);
    if(i===cols-1)continue;
    const [j,k]=pixels[i+1],[r,t]=pixels[i+cols+1];
    colWidth=Math.min(colWidth,j-u,r-w);
    if(colWidth<Math.max(4,dim*.004)||
      (j-u)*(h-v)<=(k-v)*(w-u)||(j-u)*(t-k)<=(k-v)*(r-j)||
      (r-w)*(h-v)<=(t-h)*(w-u)||(r-w)*(t-k)<=(t-h)*(r-j))fail(invalid);
  }
  const obs=pixels.map(([u,v])=>[(u-width/2)/dim,(v-height/2)/dim]);
  const heading=corner?Math.atan2((pixels[1][0]-pixels[0][0])*right,(pixels[2][0]-pixels[1][0])*left):0;
  const center=cols-2;
  const u=(obs[center][0]+obs[center+cols][0])/2,v=(obs[center][1]+obs[center+cols][1])/2;
  const scale=norm(drift,drop)/cols/dim*span/rise,roll=Math.atan2(-drift,drop);
  function residual(p:number[]){
    const project=lens(p);
    const values=points.flatMap((pt,i)=>{
      const [u,v,d]=project(pt);
      return [u-obs[i][0],v-obs[i][1],Math.min(0,d-.08)];
    });
    // The face-only pose has a depth ambiguity. Prefer the front-facing
    // solution on nearly parallel edges. Keep lens shift close to centre.
    return corner?[...values,p[7]*.001,p[8]*.001]:[...values,p[3]*.001,p[4]*.001];
  }
  const fits=[0,.65,-.25].map(tilt=>minimize(
    [u,v,scale,heading,tilt,roll,Math.min(.7,scale),...(corner?[0,0]:[])],residual));
  const {p}=fits.sort((a,b)=>a.cost-b.cost)[0],f=lens(p);
  const project=(x:number,y:number,z:number):Vec=>{
    const [u,v,depth]=f(local(x,y,z));
    if(![u,v,depth].every(Number.isFinite)||depth<.04)fail(mismatch);
    return [width/2+u*dim,height/2+v*dim,p[6]/(span*depth)];
  };
  const errors=world.map(([x,y,z],i)=>{
    const [u,v]=project(x,y,z);
    if(i<cols)project(x,y,z+4);
    return norm(u-pixels[i][0],v-pixels[i][1]);
  });
  const error=Math.sqrt(errors.reduce((s,d)=>s+d*d,0)/errors.length);
  const tolerance=Math.max(3,Math.min(dim*.01,colWidth*.12,colHeight*.09));
  if(error>tolerance||Math.max(...errors)>2*tolerance)fail(mismatch);
  const notes=[corner?'두 외벽의 위아래 모서리 6점으로 촬영 방향과 원근을 추정했습니다.':
    '한 면의 4점만 사용했습니다. 사진에서 보이지 않는 깊이와 측면의 원근은 추정이므로 두 면이 보이는 사진으로 다시 확인하세요.'];
  if(error>tolerance*.45||colWidth<dim*.04||colHeight<dim*.1)
    notes.push('기준점 오차가 크거나 간격이 좁습니다. 사진에서 서로 먼 층의 모서리를 다시 지정하면 정확도가 높아집니다.');
  notes.push('표시 오차는 지정한 기준점의 사진상 평균제곱근 오차입니다. 증축부 치수나 시공 오차를 나타내지 않습니다.');
  return {project,error,notes};
}
