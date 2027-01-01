import type {Design} from './facade-series';
import type {Point3Plan} from './building-types';
import {additionWalls,wallRing} from './building-mesh';
import {massRing} from './design-mass';

const finishes={metal:'Zinc',brick:'Brick',white:'White render',stone:'Stone'};
const patterns={ribbon:'Ribbon',vertical:'Vertical',screen:'Screen'};
const wallDepth=.2,windowDepth=.02;
const fail=():never=>{throw new Error('IFC 검토용 벽 두께 200mm와 창호 위치, 외곽선, 층 높이를 확인하세요.');};
const real=(v:number)=>{
  if(!Number.isFinite(v)||Math.abs(v)>1e9)fail();
  return v.toFixed(9).replace(/0+$/,'');
};

// IFC compressed GlobalId uses its own 64-symbol alphabet and 4 leading zero bits.
function guid(){
  const alphabet='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64;
  bytes[8]=(bytes[8]&63)|128;
  let out='',acc=0,bits=4;
  for(const b of bytes){
    acc=(acc<<8)|b;
    bits+=8;
    while(bits>=6){
      bits-=6;
      out+=alphabet[(acc>>>bits)&63];
    }
  }
  return "'"+out+"'";
}

/** Self-contained IFC4 concept envelope, one addition storey only.
 * Keep the source outer faces and levels in CAD metres. A synthetic wall
 * thickness and window envelopes facilitate coordination, not takeoff. */
export function exportEditIfc(design:Design):string{
  const {finish,pattern,model,stats}=design;
  const level=model.floors.at(-1);
  if(!level||level.role!=='addition'||!Number.isSafeInteger(level.floor)||level.floor<1||
    (model.id!=='A'&&model.id!=='B')||!Object.hasOwn(finishes,finish)||!Object.hasOwn(patterns,pattern)||
    !level.openings.length||level.openings.length>256||level.openings.length!==stats.count)return fail();
  const ring=wallRing(level.ring),height=level.top-level.bottom;
  const walls=additionWalls(level),n=walls.length;
  const openingArea=walls.reduce((s,w)=>s+w.openings.reduce((t,o)=>t+o.span*o.rise,0),0);
  if(!Number.isFinite(stats.area)||Math.abs(openingArea-stats.area)>1e-5)fail();
  const axes=ring.map(([x,y],i)=>{
    const [u,v]=ring[(i+1)%n];
    return {x:(u-x)/walls[i].width,y:(v-y)/walls[i].width};
  });
  // Mitre at each shared wall end. Reject a collapsed offset or an opening
  // that would slice through a corner rather than silently trimming it.
  const mitres=axes.map((t,i)=>{
    const p=axes[(i+n-1)%n];
    return wallDepth*(p.x*t.y-p.y*t.x)/(1+p.x*t.x+p.y*t.y);
  });
  const inner=ring.map(([x,y],i):Point3Plan=>[
    x+axes[i].x*mitres[i]-axes[i].y*wallDepth,y+axes[i].y*mitres[i]+axes[i].x*wallDepth
  ]);
  massRing(inner);

  const data:string[]=[];
  function emit(expr:string){
    const ref='#'+(data.length+1);
    data.push(ref+'='+expr+';');
    return ref;
  }
  const vertical=emit('IFCDIRECTION((0.,0.,1.))');
  const along=emit('IFCDIRECTION((1.,0.,0.))');
  const outward=emit('IFCDIRECTION((0.,-1.,0.))');
  function axis(x:number,y:number,z:number,normal=vertical,ref=along){
    const origin=emit('IFCCARTESIANPOINT(('+[x,y,z].map(real).join(',')+'))');
    return emit('IFCAXIS2PLACEMENT3D('+[origin,normal,ref].join(',')+')');
  }
  const zero=axis(0,0,0);
  const placement=(parent:string,position=zero)=>emit('IFCLOCALPLACEMENT('+parent+','+position+')');
  const context=emit("IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,0.000001,"+zero+",$)");
  const units=['.LENGTHUNIT.,$,.METRE.','.AREAUNIT.,$,.SQUARE_METRE.','.VOLUMEUNIT.,$,.CUBIC_METRE.',
    '.PLANEANGLEUNIT.,$,.RADIAN.'].map(u=>emit('IFCSIUNIT(*,'+u+')'));
  const unitSet=emit('IFCUNITASSIGNMENT(('+units.join(',')+'))');
  const project=emit("IFCPROJECT("+guid()+",$,'LV LAB - "+model.id+"','Addition envelope concept only',$,$,$,("+context+"),"+unitSet+")");
  const sitePos=placement('$'),buildingPos=placement(sitePos),storeyPos=placement(buildingPos,axis(0,0,level.bottom));
  const site=emit("IFCSITE("+guid()+",$,'CAD coordinates',$,$,"+sitePos+",$,$,.ELEMENT.,$,$,$,$,$)");
  const building=emit("IFCBUILDING("+guid()+",$,'Option "+model.id+"',$,$,"+buildingPos+",$,$,.ELEMENT.,$,$,$)");
  const storey=emit("IFCBUILDINGSTOREY("+guid()+",$,'L"+level.floor+" addition',$,$,"+storeyPos+",$,$,.ELEMENT.,"+real(level.bottom)+")");
  const aggregate=(a:string,b:string)=>emit('IFCRELAGGREGATES('+guid()+',$,$,$,'+a+',('+b+'))');
  aggregate(project,site);aggregate(site,building);aggregate(building,storey);

  function shape(points:Point3Plan[],position:string,distance:number){
    const pts=points.map(p=>emit('IFCCARTESIANPOINT(('+p.map(real).join(',')+'))'));
    const curve=emit('IFCPOLYLINE(('+[...pts,pts[0]].join(',')+'))');
    const profile=emit('IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,'+curve+')');
    const solid=emit('IFCEXTRUDEDAREASOLID('+[profile,position,vertical,real(distance)].join(',')+')');
    const body=emit("IFCSHAPEREPRESENTATION("+context+",'Body','SweptSolid',("+solid+"))");
    return emit('IFCPRODUCTDEFINITIONSHAPE($,$,('+body+'))');
  }
  function properties(id:string,values:Record<string,string>){
    const attrs=Object.entries(values).map(([key,value])=>emit("IFCPROPERTYSINGLEVALUE('"+key+"',$,"+value+",$)"));
    const set=emit("IFCPROPERTYSET("+guid()+",$,'LVLAB_Concept',$,("+attrs.join(',')+"))");
    emit('IFCRELDEFINESBYPROPERTIES('+guid()+',$,$,$,('+id+'),'+set+')');
  }
  properties(storey,{
    Option:"IFCLABEL('"+model.id+"')",Finish:"IFCLABEL('"+finishes[finish]+"')",
    WindowPattern:"IFCLABEL('"+patterns[pattern]+"')",GrossOpeningArea:'IFCAREAMEASURE('+real(openingArea)+')',
    AssumedWallThickness:'IFCLENGTHMEASURE('+real(wallDepth)+')',AssumedWindowDepth:'IFCLENGTHMEASURE('+real(windowDepth)+')',
    Scope:"IFCTEXT('Proposed envelope only. Window boxes include frames. Fins are attributes only. Thicknesses are illustrative.')"
  });
  const wallIds:string[]=[],windows:string[]=[];
  walls.forEach(({width,openings},i)=>{
    const l=mitres[i],r=width-mitres[(i+1)%n];
    if(r-l<=1e-5)fail();
    const dx=emit('IFCDIRECTION(('+real(axes[i].x)+','+real(axes[i].y)+',0.))');
    const pos=placement(storeyPos,axis(...ring[i],0,vertical,dx));
    const solid=shape([[0,0],[width,0],[r,wallDepth],[l,wallDepth]],zero,height);
    const tag='Wall-'+(i+1);
    const wall=emit("IFCWALL("+guid()+",$,'"+tag+"','Concept thickness only',$,"+pos+","+solid+",'"+tag+"',.NOTDEFINED.)");
    wallIds.push(wall);
    for(const {from,sill,depth,span,rise,fins} of openings){
      if(from<=Math.max(l,0)||from+span>=Math.min(r,width)||depth+windowDepth>wallDepth+1e-8)fail();
      const key='W'+String(windows.length+1).padStart(2,'0');
      const cutPos=placement(pos,axis(from,0,sill));
      const rect:Point3Plan[]=[[0,0],[span,0],[span,rise],[0,rise]];
      // Local XZ rectangle extruded in -Y, with 10 mm extra each side of wall.
      const cutBody=shape(rect,axis(0,wallDepth+.01,0,outward),wallDepth+.02);
      const opening=emit("IFCOPENINGELEMENT("+guid()+",$,'Opening "+key+"',$,$,"+cutPos+","+cutBody+",$,.OPENING.)");
      emit("IFCRELVOIDSELEMENT("+guid()+",$,$,$,"+wall+","+opening+")");
      const windowPos=placement(cutPos,axis(0,depth,0));
      const box=shape(rect,axis(0,windowDepth,0,outward),windowDepth);
      const win=emit("IFCWINDOW("+guid()+",$,'"+key+"','Opening envelope including frame',$,"+windowPos+","+box+",'"+key+"',"+
        real(rise)+","+real(span)+",.WINDOW.,.NOTDEFINED.,$)");
      emit("IFCRELFILLSELEMENT("+guid()+",$,$,$,"+opening+","+win+")");
      properties(win,{SillHeight:'IFCLENGTHMEASURE('+real(sill)+')',Inset:'IFCLENGTHMEASURE('+real(depth)+')',
        FinCount:'IFCINTEGER('+fins+')'});
      windows.push(win);
    }
  });
  const finishId=emit("IFCMATERIAL('"+finishes[finish]+"','Proposed exterior finish only','Finish')");
  emit('IFCRELASSOCIATESMATERIAL('+guid()+',$,$,$,('+wallIds.join(',')+'),'+finishId+')');
  emit('IFCRELCONTAINEDINSPATIALSTRUCTURE('+guid()+',$,$,$,('+[...wallIds,...windows].join(',')+'),'+storey+')');
  return ['ISO-10303-21;','HEADER;', "FILE_DESCRIPTION(('LV LAB concept envelope'),'2;1');",
    "FILE_NAME('LV-LAB-"+model.id+".ifc','"+new Date().toISOString().slice(0,19)+"',('LV LAB'),('LV LAB'),'LV LAB','LV LAB','');",
    "FILE_SCHEMA(('IFC4'));",'ENDSEC;','DATA;',...data,'ENDSEC;','END-ISO-10303-21;',''].join('\r\n');
}
