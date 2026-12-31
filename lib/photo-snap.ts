import type {Point} from './photo-camera';

type Constraint={x:number;y:number;offset:number};
type Hit={a:number;b:number;score:number};

// Read a sparse strip around the clicked segment, not the whole image.
// Coordinates refer to the edges of pixels, so sample centres are at n+.5.
function color(data:Uint8ClampedArray,w:number,h:number,x:number,y:number,k:number){
  x-=.5;y-=.5;
  const i=Math.floor(x),j=Math.floor(y);
  if(i<0||j<0||i>=w-1||j>=h-1)return NaN;
  const a=4*(j*w+i),b=a+4*w,u=x-i,v=y-j;
  if(Math.min(data[a+3],data[b+3],data[a+7],data[b+7])<230)return NaN;
  return (data[a+k]*(1-u)+data[a+k+4]*u)*(1-v)+(data[b+k]*(1-u)+data[b+k+4]*u)*v;
}

function edge(data:Uint8ClampedArray,w:number,h:number,a:Point,b:Point,r:number){
  const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
  if(length<Math.max(28,4*r))return;
  const x=-dy/length,y=dx/length;
  const count=Math.min(96,Math.ceil(length/2)),stride=2*r+3;
  const strip=new Float32Array(count*stride*4);
  // Sample signed colour differences normal to the tentative edge. Clip
  // strong gradients so a short bright rail cannot beat a full wall line.
  for(let i=0;i<count;i++){
    const t=.06+.88*(i+.5)/count;
    for(let j=0;j<stride;j++){
      const d=j-r-1,u=a[0]+t*dx+d*x,v=a[1]+t*dy+d*y;
      const pos=4*(i*stride+j);
      for(let k=0;k<3;k++){
        strip[pos+k]=color(data,w,h,u+.9*x,v+.9*y,k)-color(data,w,h,u-.9*x,v-.9*y,k);
      }
      const mag=Math.hypot(strip[pos],strip[pos+1],strip[pos+2]);
      const scale=mag>12?90/(90+mag):0;
      for(let k=0;k<3;k++)strip[pos+k]=scale?strip[pos+k]*scale:0;
      strip[pos+3]=scale?mag*scale:0;
    }
  }
  // Search independent end offsets. Accumulating signed gradients rewards
  // consistent contrast and rejects alternating brick courses or window rows.
  function score(a:number,b:number){
    let red=0,green=0,blue=0,total=0,first=0,last=0;
    for(let i=0;i<count;i++){
      const d=r+1+a+(b-a)*(.06+.88*(i+.5)/count),j=Math.floor(d);
      const f=d-j,p=4*(i*stride+j);
      const mag=strip[p+3]*(1-f)+strip[p+7]*f;
      if(mag<14)continue;
      if(i<count/2)first++;else last++;
      total+=mag;
      red+=strip[p]*(1-f)+strip[p+4]*f;
      green+=strip[p+1]*(1-f)+strip[p+5]*f;
      blue+=strip[p+2]*(1-f)+strip[p+6]*f;
    }
    if(Math.min(first,last)<count*.23||first+last<count*.63)return 0;
    const coherent=Math.sqrt(red*red+green*green+blue*blue);
    if(coherent<total*.72)return 0;
    return coherent/count*(1-.025*(a*a+b*b)/(r*r));
  }
  let best:Hit={a:0,b:0,score:0};
  const candidates:Hit[]=[];
  const consider=(a:number,b:number)=>{
    if(Math.max(Math.abs(a),Math.abs(b))>r)return;
    const value=score(a,b);
    if(value<14)return;
    const hit={a,b,score:value};
    candidates.push(hit);
    if(value>best.score)best=hit;
  };
  for(let i=-r;i<=r;i++)for(let j=-r;j<=r;j++)consider(i,j);
  if(!best.score)return;
  for(const step of [.5,.25]){
    const {a,b}=best;
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)consider(a+i*step,b+j*step);
  }
  if(candidates.some(c=>c.score>=best.score*.9&&Math.hypot(c.a-best.a,c.b-best.b)>4))return;
  // Correct the normal for the small change in slope. Both ends of the
  // fitted line satisfy this exact linear displacement constraint.
  const tilt=(best.b-best.a)/(length*length);
  return [best.a,best.b].map(offset=>({x:x-dx*tilt,y:y-dy*tilt,offset}));
}

function intersection(point:Point,lines:Constraint[],r:number,w:number,h:number):Point{
  let xx=0,xy=0,yy=0,u=0,v=0;
  for(const {x,y,offset} of lines){
    xx+=x*x;xy+=x*y;yy+=y*y;
    u+=x*offset;v+=y*offset;
  }
  const det=xx*yy-xy*xy;
  if(det<.15)return point;
  const dx=(u*yy-v*xy)/det,dy=(v*xx-u*xy)/det;
  const distance=Math.hypot(dx,dy);
  if(distance<.55||distance>r||lines.some(l=>Math.abs(dx*l.x+dy*l.y-l.offset)>Math.max(1.2,r*.2)))return point;
  const x=point[0]+dx,y=point[1]+dy;
  return x>=0&&x<=w&&y>=0&&y<=h?[x,y]:point;
}

/** Optional on-device refinement of the 4 or 6 anchors used by fitPhotoCamera. */
export function snapPhotoPoints(rgba:Uint8ClampedArray,w:number,h:number,points:Point[]){
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<32||h<32||rgba.length!==4*w*h||
    ![4,6].includes(points.length)||points.some(([x,y])=>!Number.isFinite(x+y)||x<0||y<0||x>w||y>h))
    throw new Error('원본 사진과 위아래 기준점 4개 또는 6개를 확인하세요.');
  const cols=points.length/2;
  const ordered=(ps:Point[])=>ps.every(([x,y],i)=>
    (i%cols===0||x>ps[i-1][0])&&(i<cols||y>ps[i-cols][1]));
  if(!ordered(points))throw new Error('각 줄의 기준점을 왼쪽부터 같은 순서로 지정하세요.');
  const r=Math.min(16,Math.max(4,Math.round(Math.max(w,h)*.01)));
  const lines:Constraint[][]=points.map(()=>[]);
  function add(i:number,j:number){
    const fit=edge(rgba,w,h,points[i],points[j],r);
    if(fit){lines[i].push(fit[0]);lines[j].push(fit[1]);}
  }
  for(let i=0;i<points.length;i++){
    if(i<cols)add(i,i+cols);
    if(i%cols)add(i-1,i);
  }
  const result=points.map((p,i)=>intersection(p,lines[i],r,w,h));
  if(!ordered(result))return {points:points.slice(),adjusted:0};
  return {points:result,adjusted:result.filter((p,i)=>p!==points[i]).length};
}
