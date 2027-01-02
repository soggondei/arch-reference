type Box=[number,number,number,number];
type Layout={floor:string;bounds:Box;context:number[][]};
type Mark={id:number;floor:string;kind:string;action:string;before:number[];after:number[]};
const palette={
  '0':7,'LV616-BASE':8,'LV616-OLD':30,'LV616-NEW':3,
  'LV616-PIN':1,'LV616-ID':-4,'LV616-TEXT':7,
};
type Layer=keyof typeof palette;
const names=new Map([['벽체','WALL'],['실','ROOM'],['창','WINDOW'],['문','DOOR'],['창호','OPENING'],['도형','OBJECT']]);
const actions=new Map([['추가','ADD'],['삭제','DELETE'],['이동','MOVE'],['변경','CHANGE'],['증가','INCREASE'],['감소','DECREASE']]);
const invalid=():never=>{throw new Error('개정 비교 도면의 층, 위치와 변경 번호를 확인하세요.');};
const valid=(v:number)=>Number.isFinite(v)&&Math.abs(v)<=1e9;
const fmt=(v:number)=>Number.isInteger(v)?String(v):v.toFixed(6);

// A clean AC1009 model-space overlay. The revised drawing supplies the common
// WCS. Only explicit geometry and controlled ASCII labels cross into this DXF.
export function revisionDxfGeometry(layouts:Layout[],marks:Mark[]):string{
  if(!layouts.length)invalid();
  const ext:Box=[Infinity,Infinity,-Infinity,-Infinity],entities:string[]=[];
  function include(x:number,y:number){
    if(!valid(x)||!valid(y))invalid();
    ext[0]=Math.min(ext[0],x);ext[1]=Math.min(ext[1],y);
    ext[2]=Math.max(ext[2],x);ext[3]=Math.max(ext[3],y);
  }
  function emit(...values:(number|string)[]){
    for(const v of values){
      if(typeof v==='number'){if(!valid(v))invalid();entities.push(fmt(v));}
      else{if(/[^\x20-\x7e]/.test(v))invalid();entities.push(v);}
    }
  }
  function line(layer:Layer,x:number,y:number,u:number,v:number){
    include(x,y);include(u,v);
    if(fmt(x)===fmt(u)&&fmt(y)===fmt(v))return;
    emit(0,'LINE',8,layer,10,x,20,y,30,0,11,u,21,v,31,0);
  }
  function circle(layer:Layer,x:number,y:number,r:number){
    include(x-r,y-r);include(x+r,y+r);
    emit(0,'CIRCLE',8,layer,10,x,20,y,30,0,40,r);
  }
  function label(layer:Layer,x:number,y:number,h:number,value:string){
    include(x,y-h*.25);include(x+h*value.length*1.15,y+h*1.25);
    emit(0,'TEXT',8,layer,10,x,20,y,30,0,40,h,1,value,7,'STANDARD');
  }
  function path(layer:Layer,p:number[],unit:number){
    if(p.length%2||!p.every(valid))invalid();
    if(p.length===2)circle(layer,p[0],p[1],unit*(layer==='LV616-OLD'?.56:.38));
    for(let i=2;i<p.length;i+=2)line(layer,p[i-2],p[i-1],p[i],p[i+1]);
  }

  const floors=new Map<string,{unit:number;bounds:Box;count:number}>();
  for(const {floor,bounds,context} of layouts){
    const [x,y,a,b]=bounds;
    if(floors.has(floor)||floor.length>64||!/^(?:(?:B|PH)?[1-9][0-9]{0,2}F|RF)(?:\+(?:(?:B|PH)?[1-9][0-9]{0,2}F|RF))*$/.test(floor)||
      bounds.length!==4||!bounds.every(valid)||x>a||y>b)invalid();
    const unit=Math.max(25,Math.min(250,Math.max(a-x,b-y)*.008));
    floors.set(floor,{unit,bounds,count:0});
    include(x,y);include(a,b);
    for(const p of context)path('LV616-BASE',p,unit);
  }
  const ids=new Set<number>();
  for(const mark of marks){
    const f=floors.get(mark.floor)??invalid();
    if(!Number.isSafeInteger(mark.id)||mark.id<=0||mark.id>99999||ids.has(mark.id))invalid();
    ids.add(mark.id);f.count++;
    const {unit:h}=f,p=mark.after.length?mark.after:mark.before;
    if(!p.length)invalid();
    path('LV616-OLD',mark.before,h);path('LV616-NEW',mark.after,h);
    // Point at a real vertex even when the change is a removed concave shape.
    const [x,y]=p;
    circle('LV616-PIN',x,y,h*.84);
    line('LV616-ID',x+h*.6,y+h*.6,x+2*h,y+2*h);
    const code='D'+String(mark.id).padStart(2,'0');
    const desc=(names.get(mark.kind)??'ITEM')+' '+(actions.get(mark.action)??'CHANGE');
    label('LV616-ID',x+2.2*h,y+1.8*h,h,code+' '+desc);
  }
  const captions:Box[]=layouts.map(l=>l.bounds);
  for(const [floor,{unit,bounds:[x,,a,b],count}] of floors){
    const s='FLOOR '+floor+'  /  '+count+' CHANGES';
    const h=Math.min(unit*1.65,Math.max(15,(a-x)/s.length*.82));
    let base=b+h*.95;
    // Avoid intruding into another storey's drawing or its heading.
    const right=x+h*s.length*1.15;
    for(const box of [...captions].sort((p,q)=>p[1]-q[1])){
      if(x<box[2]&&right>box[0]&&base+1.35*h>box[1]&&base-.35*h<box[3])base=box[3]+h;
    }
    captions.push([x,base-.35*h,right,base+1.35*h]);
    label('LV616-TEXT',x,base,h,s);
  }
  const [left,bottom,right,top]=ext;
  const h=Math.max(28,Math.max(right-left,top-bottom)/118);
  label('LV616-TEXT',left,bottom-3.5*h,h*1.4,'LV LAB   /   06-16   MULTI-FLOOR REVISION   /   WCS mm');
  const legend=[['LV616-BASE','BASE'],['LV616-OLD','BEFORE'],['LV616-NEW','AFTER'],['LV616-PIN','CHANGE']] as const;
  legend.forEach(([layer,title],i)=>{
    const x=left+i*16*h,y=bottom-6*h;
    line(layer,x,y,x+3*h,y);
    label('LV616-TEXT',x+4*h,y-.5*h,h,title);
  });
  label('LV616-TEXT',left,bottom-9*h,h,'TURN ON LV616-ID FOR CHANGE LABELS    /    REVIEW ONLY');
  const geometry=entities.join('\r\n');
  entities.length=0;
  const [xmin,ymin,xmax,ymax]=ext;
  const height=Math.max(ymax-ymin,(xmax-xmin)/1.4)*1.2;
  emit(0,'SECTION',2,'HEADER',9,'$ACADVER',1,'AC1009',9,'$TILEMODE',70,1,9,'$LUNITS',70,2,
    9,'$INSBASE',10,0,20,0,30,0,9,'$EXTMIN',10,xmin,20,ymin,30,0,9,'$EXTMAX',10,xmax,20,ymax,30,0,
    9,'$LIMMIN',10,xmin,20,ymin,9,'$LIMMAX',10,xmax,20,ymax,0,'ENDSEC');
  emit(0,'SECTION',2,'TABLES',0,'TABLE',2,'VPORT',70,1,0,'VPORT',2,'*ACTIVE',70,0,
    10,0,20,0,11,1,21,1,12,(xmin+xmax)/2,22,(ymin+ymax)/2,13,0,23,0,14,10,24,10,15,10,25,10,
    16,0,26,0,36,1,17,0,27,0,37,0,40,height,41,1.4,42,50,43,0,44,0,50,0,51,0,
    71,0,72,100,73,1,74,3,75,0,76,0,77,0,78,0,0,'ENDTAB');
  emit(0,'TABLE',2,'LTYPE',70,1,0,'LTYPE',2,'CONTINUOUS',70,0,3,'Solid line',72,65,73,0,40,0,0,'ENDTAB');
  emit(0,'TABLE',2,'LAYER',70,Object.keys(palette).length);
  for(const [layer,color] of Object.entries(palette))emit(0,'LAYER',2,layer,70,0,62,color,6,'CONTINUOUS');
  emit(0,'ENDTAB',0,'TABLE',2,'STYLE',70,1,0,'STYLE',2,'STANDARD',70,0,40,0,41,1,50,0,71,0,42,2.5,
    3,'txt.shx',4,'',0,'ENDTAB',0,'ENDSEC',0,'SECTION',2,'BLOCKS',0,'ENDSEC',0,'SECTION',2,'ENTITIES');
  return entities.join('\r\n')+'\r\n'+geometry+'\r\n0\r\nENDSEC\r\n0\r\nEOF\r\n';
}
