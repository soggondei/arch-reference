// Server only. The Seoul Urban Planning Portal publishes these layer names in
// /content/map/mapLayers.js and its fixed same-origin map URL in mapInit_.js.
// Never accept a host, layer name, query expression or map extent from a client.
export type XY=[number,number];
export type CadastralMap={
  pnu:string;
  ring:XY[];
  near:{pnu:string;label:string;ring:XY[]}[];
  limits:{id:string;points:XY[]}[];
  warnings:string[];
  checkedAt:string;
};

const portal='https://urban.seoul.go.kr';
const service=portal+'/proxy/proxy.jsp?http://98.33.2.225:6080/arcgis/rest/services/UPIS/20200526_WFS/MapServer';
const output='&returnGeometry=true&outSR=5186&f=json';
const polygon='esriGeometryPolygon',line='esriGeometryPolyline';
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const parcel=(v:unknown):v is string=>typeof v==='string'&&/^11\d{8}[12](?!0000)\d{8}$/.test(v);
const same=(a:XY,b:XY)=>a[0]===b[0]&&a[1]===b[1];
const point=(p:unknown):p is XY=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&
  p[0]>160000&&p[0]<240000&&p[1]>510000&&p[1]<590000;
function invalid():never{throw new Error('서울시 지도 응답의 필지·좌표·범위를 확인하지 못했습니다.');}

async function request(path:string,signal:AbortSignal,maxBytes:number){
  signal.throwIfAborted();
  const response=await fetch(service+path,{
    method:'POST',redirect:'error',cache:'no-store',credentials:'omit',signal,
    headers:{Referer:portal+'/view/m/map/main.html'},
  });
  if(!response.ok||!response.body||Number(response.headers.get('content-length'))>maxBytes){
    await response.body?.cancel().catch(()=>{});
    invalid();
  }
  const reader=response.body.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,text='';
  try{
    while(true){
      const chunk=await reader.read();
      if(chunk.done)break;
      size+=chunk.value.byteLength;
      if(size>maxBytes)invalid();
      text+=decoder.decode(chunk.value,{stream:true});
    }
    signal.throwIfAborted();
    const data:unknown=JSON.parse(text+decoder.decode());
    if(!object(data)||data.error||data.exceededTransferLimit)invalid();
    return data;
  }finally{await reader.cancel().catch(()=>{});}
}

// Layer IDs may change when Seoul republishes a map. Resolve exact names and
// types instead of reusing an old numeric ID for a different regulation.
function layer(layers:unknown,name:string,type:string) {
  if(!Array.isArray(layers)||layers.length>1000)invalid();
  const matches=layers.filter(l=>object(l)&&l.name===name);
  const row:unknown=matches[0];
  if(matches.length!==1||!object(row)||row.type!=='Feature Layer'||row.geometryType!==type||
     typeof row.id!=='number'||!Number.isSafeInteger(row.id)||row.id<0||row.id>9999)invalid();
  return '/'+row.id+'/query?';
}
function features(data:Record<string,unknown>,type:string):unknown[]{
  const crs=data.spatialReference;
  if(data.geometryType!==type||!object(crs)||
    !(crs.wkid===5186||crs.wkid===102082&&crs.latestWkid===5186)||
    (crs.latestWkid!==undefined&&crs.latestWkid!==5186)||
    !Array.isArray(data.features)||data.features.length>160)invalid();
  return data.features;
}
function vertices(value:unknown,closed:boolean,max=4096){
  if(!Array.isArray(value)||value.length<(closed?4:2)||value.length>max||!value.every(point))invalid();
  if(closed&&!same(value[0],value[value.length-1]))invalid();
  const pts:XY[]=closed?value.slice(0,-1):value;
  if(pts.some((p,i)=>i>0&&same(p,pts[i-1])))invalid();
  return pts;
}
function cross(a:XY,b:XY,p:XY){
  return (b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
}
function extent(ring:XY[]){
  const x=ring.map(p=>p[0]),y=ring.map(p=>p[1]);
  return [Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)];
}
function target(data:Record<string,unknown>,pnu:string){
  const rows=features(data,polygon),f=rows[0];
  if(rows.length!==1||!object(f)||!object(f.attributes)||f.attributes.PNU!==pnu||
     !object(f.geometry)||!Array.isArray(f.geometry.rings)||f.geometry.rings.length!==1)invalid();
  const ring=vertices(f.geometry.rings[0],true,257);
  const [x,y,u,v]=extent(ring);
  if(u-x>240||v-y>240||new Set(ring.map(p=>p.join(','))).size!==ring.length)invalid();
  // Reject a self-crossing subject or a degenerate ring. Work near the first
  // vertex to avoid subtracting large, nearly equal projected products.
  const next=(i:number)=>ring[(i+1)%ring.length];
  let twice=0;
  for(let i=0;i<ring.length;i++){
    const a=ring[i],b=next(i);
    twice+=cross(ring[0],a,b);
    for(let j=i+2;j<ring.length;j++){
      if(!i&&j===ring.length-1)continue;
      const c=ring[j],d=next(j);
      if([0,1].some(k=>Math.max(a[k],b[k])<Math.min(c[k],d[k])||Math.max(c[k],d[k])<Math.min(a[k],b[k])))continue;
      if(cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0)invalid();
    }
  }
  if(Math.abs(twice)<.02)invalid();
  return {ring,box:[Math.floor(x)-3,Math.floor(y)-3,Math.ceil(u)+3,Math.ceil(v)+3]};
}

function nearby(data:Record<string,unknown>,type:string,box:number[],pnu:string,result:CadastralMap){
  const isLot=type===polygon;
  const title=isLot?'주변 필지':'건축한계선';
  let partial=false,total=0;
  for(const row of features(data,type)){
    if(!object(row)||!object(row.geometry)||!object(row.attributes)){partial=true;continue;}
    const a=row.attributes;
    const parts=isLot?row.geometry.rings:row.geometry.paths;
    if(!Array.isArray(parts)||!parts.length||parts.length>64){partial=true;continue;}
    if(isLot&&a.PNU===pnu)continue;
    // Road parcels may consist of several rings. Never join their endpoints
    // or treat a bounding rectangle as a cadastral boundary.
    for(const part of parts){
      try{
        const pts=vertices(part,isLot);
        const [x,y,u,v]=extent(pts);
        if(u<box[0]||v<box[1]||x>box[2]||y>box[3])continue;
        total+=pts.length;
        if(total>12000)invalid();
        if(isLot){
          if(!parcel(a.PNU)||typeof a.JIBUN!=='string'||!/^(?:산\s*)?\d{1,4}(?:-\d{1,4})?\s*[가-힣]?$/.test(a.JIBUN.trim()))invalid();
          result.near.push({pnu:a.PNU,label:a.JIBUN.trim(),ring:pts});
        }else{
          if(typeof a.OBJECTID!=='number'||!Number.isSafeInteger(a.OBJECTID)||a.OBJECTID<=0)invalid();
          result.limits.push({id:String(a.OBJECTID),points:pts});
        }
      }catch{partial=true;}
    }
  }
  if(partial)result.warnings.push(title+' 자료 중 일부 형식 또는 범위가 맞지 않아 제외했습니다. 원문과 대조하세요.');
  if(!(isLot?result.near:result.limits).length)
    result.warnings.push(title+' 조회 결과가 비었습니다. 해당 자료가 없다고 단정할 수 없습니다.');
}

export async function readCadastralMap(pnu:string,signal:AbortSignal):Promise<CadastralMap>{
  if(!parcel(pnu))throw new Error('서울시 필지 고유번호를 확인하세요.');
  try{
    const {layers}=await request('?f=json',signal,512*1024);
    const parcels=layer(layers,'LP_PA_CBND',polygon);
    const query=parcels+'where=PNU%3D%27'+pnu+'%27&outFields=PNU'+output;
    const {ring,box}=target(await request(query,signal,128*1024),pnu);
    const result:CadastralMap={pnu,ring,near:[],limits:[],warnings:[],checkedAt:new Date().toISOString()};
    const spatial='&geometry='+box.join(',')+'&geometryType=esriGeometryEnvelope&inSR=5186&spatialRel=esriSpatialRelIntersects'+output;
    const collect=async(isLot:boolean)=>{
      try{
        const path=isLot?parcels+'outFields=PNU,JIBUN':layer(layers,'UPIS_C_UQ163_LM',line)+'outFields=OBJECTID';
        const child=AbortSignal.any([signal,AbortSignal.timeout(10000)]);
        const part=await request(path+spatial,child,2*1024*1024);
        nearby(part,isLot?polygon:line,box,pnu,result);
      }catch{
        signal.throwIfAborted();
        result.warnings.push((isLot?'주변 필지':'건축한계선')+' 자료를 확인하지 못했습니다. 원문을 확인하세요.');
      }
    };
    await Promise.all([collect(true),collect(false)]);
    signal.throwIfAborted();
    return result;
  }catch{
    signal.throwIfAborted();
    invalid();
  }
}
