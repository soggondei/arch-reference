import type { CadScan } from './cad-client';
import { unionArea } from './cad-union';

type Point=[number,number];
type Box=[number,number,number,number];
export type CadPath={handle:string;layer:string;points:Point[]};
export type CadPolygon={handle:string;layer:string;ring:Point[];area:number};
export type CadSite=CadPolygon&{
  outlines:CadPolygon[];supports:CadPolygon[];walls:CadPath[];warnings:string[];
};
export type OverlayCandidates={sites:CadSite[];warnings:string[];scale:number|null};

// Numeric model units to metres. INSUNITS is a suggestion, never a survey check.
const scales:Readonly<Record<number,number>>={1:.0254,2:.3048,4:.001,5:.01,6:1};
const normalized=(s:string)=>s.normalize('NFKC').toUpperCase().replace(/\s/g,'');
const excluded=/문자|치수|도면틀|기호선|인출|중심|축선|보조선|해치|가상|철거|한계선|지정선|도로경계|인접대지|건축선|후퇴|이격|(?:^|[-_.])(DIM|DEFPOINTS?|HAT(?:CH)?|CENTER|GRID|AXIS|FRAME|TEXT|NOTE|SETBACK|DEMO|LIMIT)(?:$|[-_.])/;
const siteLayer=/대지경계|대지외곽|부지경계|필지경계|지적경계|(?:^|[-_.])(SITE|PARCEL|LOT|대지|부지|지적|필지)(?:$|[-_.](?:BND|BOUNDARY|LINE|LOT|MAIN|경계|대지|외곽|\d+)(?:$|[-_.]))/;
const outerLayer=/건물외곽|건축물외곽|외벽외곽|건축면적|수평투영|벽체외곽|(?:^|[-_.])(FOOTPRINT|BCR|BLDG[-_.]?OUTLINE|BUILDING[-_.]?OUTLINE)(?:$|[-_.])/;
const supportLayer=/기둥|철골기호|구조기호|(?:^|[^A-Z])(COL(?:UMN)?|PILLAR|STL[-_.]GIR)(?:$|[^A-Z])/;
const wallLayer=/기존[-_.]?RC|RC[-_.]?벽|신설벽|외벽|벽체|외곽|외부부속|외장|마감|돌출부|(?:^|[^A-Z])(WALL?|EWALL|AWALL|EXWALL|WALLS|EXTWALL|FIN|CLAD(?:DING)?|FACADE|OUTLINE)(?:$|[^A-Z])/;
const same=(a:Point,b:Point)=>a[0]===b[0]&&a[1]===b[1];
function points(input:Point[],scale:number){
  if(input.length<2||input.length>2048)return;
  const out:Point[]=[];
  for(const a of input){
    const p:Point=[a[0]*scale,a[1]*scale];
    if(!p.every(n=>Number.isFinite(n)&&Math.abs(n)<1e9))return;
    if(!out.length||!same(out[out.length-1],p))out.push(p);
  }
  return out.length>1?out:undefined;
}
function bounds(pts:Point[]):Box{
  let x=Infinity,y=Infinity,u=-Infinity,v=-Infinity;
  for(const [a,b] of pts){
    x=Math.min(x,a);u=Math.max(u,a);y=Math.min(y,b);v=Math.max(v,b);
  }
  return [x,y,u,v];
}
// Allow overshoot. Clipping a wall to the selected lot would erase a violation.
function near([x,y,u,v]:Box,[a,b,c,d]:Box,pad=1){
  return x<=c+pad&&y<=d+pad&&u>=a-pad&&v>=b-pad;
}
function squareSymbol(p:CadPolygon){
  if(p.ring.length!==4)return false;
  const [x,y,u,v]=bounds(p.ring);
  return Math.min(u-x,v-y)>=.02&&Math.max(u-x,v-y)<=2.5&&
    Math.abs(p.area-(u-x)*(v-y))<1e-8;
}
function outerSymbols(items:CadPolygon[]){
  // Exclude only smaller, concentric rectangular outlines on the same layer.
  // Preserve offset, rotated or overlapping candidates as distinct evidence.
  const retained:CadPolygon[]=[];
  const rectangles=new Map<string,CadPolygon[]>();
  for(const item of [...items].sort((a,b)=>b.area-a.area)){
    if(squareSymbol(item)){
      const [x,y,u,v]=bounds(item.ring);
      const key=[item.layer,((x+u)/2).toFixed(7),((y+v)/2).toFixed(7)].join('|');
      const earlier=rectangles.get(key)??[];
      if(earlier.some(p=>{
        const [a,b,c,d]=bounds(p.ring);
        return x>=a&&y>=b&&u<=c&&v<=d;
      }))continue;
      earlier.push(item);
      rectangles.set(key,earlier);
    }
    retained.push(item);
  }
  return retained;
}

type Scan=CadScan&{openPaths?:CadPath[]};
/** Return complete model-space XY candidates in metres and square metres.
 * Do not infer a perimeter from dimensions, bounds, labels or column centres.
 * Several drawings may share the model. Ranking is not floor identification.
 */
export function overlayCandidates(scan:Scan,areaM2?:number,scaleM?:number,reference?:CadSite):OverlayCandidates{
  const scale=scaleM??(scan.units==null?undefined:scales[scan.units]);
  if(!scale||!Number.isFinite(scale)||scale<=0)
    return {sites:[],warnings:['CAD 길이 단위를 확인하고 1단위당 미터 환산값을 지정하세요.'],scale:null};
  const warnings:string[]=[];
  if(scan.failed)warnings.push('읽기 실패 '+scan.failed+'건이 있어 도면의 누락 여부를 확인하세요.');
  if(scan.omitted)warnings.push('빈 문자 또는 한도 등으로 제외된 객체 '+scan.omitted+'개가 있습니다.');
  if(scan.openPathSkipped)warnings.push('곡선·높이·처리 한도 등으로 선분 '+scan.openPathSkipped+'개를 확인하지 못했습니다. 벽과 돌출부 누락에 주의하세요.');
  if(!scan.openPaths)warnings.push('열린 선분 정보가 없습니다. 도면의 외벽과 돌출부를 별도로 대조하세요.');
  const parcels:CadPolygon[]=[],outlines:CadPolygon[]=[],supports:CadPolygon[]=[],walls:CadPath[]=[];
  let missing=0;
  for(const s of scan.shapes){
    const k=normalized(s.layer);
    if(excluded.test(k))continue;
    const site=siteLayer.test(k),outline=outerLayer.test(k),support=supportLayer.test(k),wall=wallLayer.test(k);
    if(!site&&!outline&&!support&&!wall)continue;
    if(s.type!=='polyline'||!s.ring){if(site||outline)missing++;continue;}
    const ring=points(s.ring,scale);
    if(!ring){missing++;continue;}
    if(same(ring[0],ring[ring.length-1]))ring.pop();
    const area=ring.length<=48?unionArea([ring]):undefined;
    if(!area||!Number.isFinite(s.area)||Math.abs(area-s.area*scale*scale)>Math.max(1e-8,area*1e-6)){
      missing++;continue;
    }
    const polygon={handle:s.handle,layer:s.layer,ring,area};
    if(site&&!outline&&!wall&&!support)parcels.push(polygon);
    else if(!site&&outline&&!support)outlines.push(polygon);
    else if(!site&&support&&!outline)supports.push(polygon);
    else if(!site&&wall)walls.push({handle:s.handle,layer:s.layer,points:[...ring,ring[0]]});
  }
  for(const path of scan.openPaths??[]){
    const k=normalized(path.layer);
    if(excluded.test(k)||siteLayer.test(k)||(!wallLayer.test(k)&&!outerLayer.test(k)&&!supportLayer.test(k)))continue;
    const line=points(path.points,scale);
    if(!line){missing++;continue;}
    walls.push({handle:path.handle,layer:path.layer,points:line});
  }
  if(missing)warnings.push('경계 관련 객체 '+missing+'개는 직선 꼭짓점이나 면적이 불확실해 제외했습니다.');
  if(reference){
    parcels.splice(0,parcels.length,{handle:reference.handle,layer:reference.layer,area:reference.area,ring:reference.ring});
  }
  if(!parcels.length)warnings.push('대지경계 레이어의 닫힌 직선 폴리선을 찾지 못했습니다.');
  if(parcels.length>64||walls.length+supports.length+outlines.length>20000){
    warnings.push('후보가 너무 많습니다. 한 배치도의 대지경계와 외벽만 선택해 다시 읽으세요.');
    return {sites:[],warnings,scale};
  }
  const tagged=<T extends CadPath|CadPolygon>(list:T[])=>list.map(p=>({p,box:bounds('ring' in p?p.ring:p.points)}));
  const os=tagged(outlines),ss=tagged(outerSymbols(supports)),ws=tagged(walls);
  const known=areaM2!==undefined&&Number.isFinite(areaM2)&&areaM2>0;
  const distance=(p:CadPolygon)=>known?Math.abs(p.area-areaM2)/areaM2:0;
  const sites=parcels.map((p):CadSite=>{
    const box=bounds(p.ring);
    const around=<T,>(list:{p:T;box:Box}[])=>list.filter(item=>near(box,item.box)).map(x=>x.p);
    const site={...p,outlines:around(os),supports:around(ss),walls:around(ws),warnings:[] as string[]};
    if(known&&Math.abs(p.area-areaM2)>.005)
      site.warnings.push('CAD 대지 '+p.area.toFixed(3)+'㎡와 조회 면적 '+areaM2.toFixed(2)+'㎡의 차이를 확인하세요. 면적 비율로 확대·축소하지 않았습니다.');
    if(!site.outlines.length)site.warnings.push('닫힌 건물 외곽 후보가 없습니다. 기둥·벽 선분만으로 건물 전체를 판정할 수 없습니다.');
    if(site.supports.length)site.warnings.push('구조 기호는 기둥의 위치를 검토하는 참고 자료입니다. 실제 외벽·마감과 돌출부는 별도로 확인하세요.');
    return site;
  });
  // The lot area only sorts candidates. It must never set the CAD scale.
  sites.sort((a,b)=>{
    const da=distance(a),db=distance(b);
    if(Math.abs(da-db)>1e-8)return da-db;
    return Number(!!b.outlines.length)-Number(!!a.outlines.length)||
      Number(!!b.supports.length)-Number(!!a.supports.length)||b.walls.length-a.walls.length;
  });
  if(sites.length>1)warnings.push('대지경계 후보가 여러 개입니다. 해당 층과 변경 전후 도면을 확인한 후 선택하세요.');
  if(reference){
    // A detail view may share grid coordinates but omit the site ring. Never
    // translate it to a guessed location. Require non-collinear common posts.
    const centers=(s:CadSite)=>s.supports.filter(squareSymbol).map(p=>{
      const [x,y,u,v]=bounds(p.ring);
      return [(x+u)/2,(y+v)/2] as Point;
    });
    const c=centers(sites[0]);
    const common=centers(reference).filter(p=>c.some(q=>Math.hypot(p[0]-q[0],p[1]-q[1])<.002));
    const origin=common[0];
    const second=common.find(q=>Math.hypot(q[0]-origin[0],q[1]-origin[1])>1);
    if(!second||!common.some(q=>Math.abs((second[0]-origin[0])*(q[1]-origin[1])-(second[1]-origin[1])*(q[0]-origin[0]))>1))
      return {sites:[],warnings:[...warnings,'두 도면의 기둥 중심이 동일 좌표에서 3점 이상 일치하지 않아 대조를 중지했습니다.'],scale};
    warnings.push('주 도면과 같은 좌표에서 기둥 중심 '+common.length+'개 일치 · 위치와 단위 확인용입니다. 변경 시점과 층은 원본에서 확인하세요.');
  }
  return {sites,warnings,scale};
}
