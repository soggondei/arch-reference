import type {CadScan} from './cad-client';
import type {PlanSource} from './cad-plan-types';
import type {Frame65} from './cad-volume';

// Match the B2 transfer detail to the pre-edit grid, never to a file name.
// Geometry is in drawing mm. Vertical levels labelled +nn.nnn are in metres.
export function readFrame(scan:CadScan,src:PlanSource):Frame65{
  const fail=():never=>{throw new Error('이설 전 기둥 8개, B2′ 이동 중심과 경사보·기존 RC 단면이 모두 일치하는 mm 단위 도면을 선택하세요.');};
  if(scan.units!==4||scan.scope!=='model'||scan.failed||scan.omitted||src.columns.length!==8)fail();
  const refs=new Set<string>();
  const close=(a:number,b:number)=>Math.abs(a-b)<.02;
  function text(rx:RegExp){
    const hits=scan.texts.map(t=>({t,m:rx.exec(t.text.replace(/,/g,''))})).filter(v=>v.m);
    if(hits.length!==1||!hits[0].m)return fail();
    refs.add(hits[0].t.handle);
    const v=hits[0].m.slice(1).map(Number);
    if(!v.every(Number.isFinite))fail();
    return v;
  }
  const [datum]=text(/^\s*\+(\d+(?:\.\d+)?)\s*기존\s*옥상\s*RC\s*상단\s*$/i);
  const [top]=text(/^\s*\+(\d+(?:\.\d+)?)\s*R1\s*고측\s*상단\s*$/i);
  const [under]=text(/^\s*\+(\d+(?:\.\d+)?)\s*R1\s*고측\s*하면\s*$/i);
  const [ox,oy]=text(/^\s*종전\s*중심\s*X\s*([\d.]+)\s*\/\s*Y\s*([\d.]+)\s*$/i);
  const [nx,ny]=text(/^\s*이동\s*중심\s*X\s*([\d.]+)\s*\/\s*Y\s*([\d.]+)\s*$/i);
  const [h,w]=text(/2축\s*R1\s*□\s*(\d+)\s*[×X]\s*(\d+)/i);
  const shapes=scan.shapes.flatMap(s=>{
    if(!s.bounds||s.type!=='polyline'||s.ring?.length!==4)return [];
    const [x,y,u,v]=s.bounds;
    return [{s,x,y,u,v,dx:u-x,dy:v-y}];
  });
  const one=(list:typeof shapes)=>{
    if(list.length!==1)fail();
    refs.add(list[0].s.handle);
    return list[0];
  };
  const [a,,a2,b2]=src.columns;
  const x0=(a.x0+a.x1)*500,y0=(a.y0+a.y1)*500;
  if(!close((b2.y0+b2.y1)*500-y0,oy)||!close((a2.x0+a2.x1)*500-x0,ox)||
    !close(nx,ox)||ny<=0||ny>=oy||!close((top-under)*1000,h)||top-datum<2.5||top-datum>7||
    w<80||w>600||h<100||h>800||oy<2000||oy>16000)fail();
  const posts=shapes.filter(b=>close(b.dx,150)&&close(b.dy,150)&&close(b.s.area,22500));
  for(const [i,p] of src.columns.entries())one(posts.filter(b=>b.s.layer===(i===3?'기존기둥안':'기타기둥')&&
    close(p.x0*1000,b.x)&&close(p.y0*1000,b.y)));
  const moved=one(posts.filter(b=>b.s.layer==='신설기둥'&&close((b.x+b.u)/2,nx+x0)&&close((b.v+b.y)/2,ny+y0)));
  const beam=one(shapes.filter(b=>b.s.layer==='신설경사보'&&close(b.dx,oy)&&close(b.s.area/oy,h)));
  const slope=(beam.dy-h)/oy;
  if(slope<0||slope>.25)fail();
  for(const [x,upper] of [[beam.x,beam.y+h],[beam.u,beam.v]]){
    const pts=beam.s.ring!.filter(p=>close(p[0],x));
    if(pts.length!==2||!close(Math.max(...pts.map(p=>p[1])),upper)||!close(Math.min(...pts.map(p=>p[1])),upper-h))fail();
  }
  // The RC datum is below the low steel seat, not an overlying roof plate.
  const slab=one(shapes.filter(b=>b.s.layer==='기존RC'&&b.x<=beam.x&&b.u>=beam.x+nx&&
    b.dy>=80&&b.dy<=500&&close(beam.y-b.v,(under-datum)*1000-slope*oy)&&close(b.s.area,b.dy*b.dx)));
  const fix=(n:number)=>Number((n/1000).toFixed(6));
  return {name:scan.name,post:{x0:fix(moved.x),x1:fix(moved.u),y0:fix(moved.y),y1:fix(moved.v)},
    datum,top:fix((top-datum)*1000),depth:h/1000,beamWidth:w/1000,span:oy/1000,slope,thickness:fix(slab.dy),refs:[...refs]};
}
