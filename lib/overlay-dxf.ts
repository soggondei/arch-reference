import type { Evidence, OverlayResult } from './overlay-geometry';
import type { XY } from './overlay-provider';

const units = new Map([
  [.001, { code: 4, name: 'mm' }], [.01, { code: 5, name: 'cm' }], [1, { code: 6, name: 'm' }],
  [.0254, { code: 1, name: 'in' }], [.3048, { code: 2, name: 'ft' }],
]);
const colors = {
  '0': 7, 'LV-NOTE': 7, 'LV-MAP': 4, 'LV-CAD-SITE': 6, 'LV-LIMIT': 1,
  'LV-OLD-POST': 8, 'LV-OLD-FACE': 8, 'LV-OLD-RING': 8,
  'LV-NEW-COL': 2, 'LV-NEW-WALL': 3, 'LV-NEW-FOOTPRINT': 5,
  'LV-MEAS-OUTER': 30, 'LV-MEAS-FLOOR': 140,
};
type Layer = keyof typeof colors;
type Path = { layer: Layer; points: XY[]; closed: boolean };
/** Unprojected CAD metres, not Seoul map coordinates or raw drawing units. */
type Measurement = { outer: XY[]; floor?: XY[]; basis?: 'columns' | 'walls' };
type Proposal = { before: OverlayResult; after: OverlayResult; scale: number; label: string; measurement?: Measurement };
const invalid = () => new Error('도면의 원점, 단위 및 수정안 좌표를 다시 확인하세요.');

function areaM2(ring: XY[]) {
  if (ring.length<3 || !ring.every(p=>p.length===2 && p.every(Number.isFinite))) throw invalid();
  const [x0,y0] = ring[0];
  let twice = 0;
  for (const [i,[x,y]] of ring.entries()) {
    const [a,b] = ring[(i+1)%ring.length];
    if (a===x && b===y) throw invalid();
    twice += (x-x0)*(b-y0)-(a-x0)*(y-y0);
  }
  const value = Math.abs(twice)*.5;
  if (!Number.isFinite(value) || value<1e-6) throw invalid();
  return value;
}

/** Standalone model space in the original CAD units. No source file names,
 * handles, layer strings, fields, embedded documents or external references. */
export function revisionDxf({ before, after, scale, label, measurement }: Proposal): string {
  const unit = units.get(scale);
  if (!unit || !before.mapped.length || before.mapped.length !== after.mapped.length ||
      before.base.length !== after.base.length || before.base.length < 3 ||
      before.base.some(([x,y],i) => Math.hypot(x-after.base[i][0],y-after.base[i][1]) > 1e-6)) {
    throw invalid();
  }
  const fit = before.fit, anchor = fit.from[0].a;
  // Invert the actual rigid fit. Its projected corner generally differs from
  // the corresponding cadastral vertex by a nonzero registration residual.
  const origin = fit.project(anchor), angle = fit.angle * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  function drawing([x,y]: XY): XY {
    const a = x/scale, b = y/scale;
    if (!(Math.abs(a)<1e13 && Math.abs(b)<1e13)) throw invalid();
    left = Math.min(left,a); right = Math.max(right,a);
    bottom = Math.min(bottom,b); top = Math.max(top,b);
    return [a,b];
  }
  function local([x,y]: XY): XY {
    const u = x-origin[0], v = y-origin[1];
    return drawing([anchor[0]+u*cos+v*sin,anchor[1]-u*sin+v*cos]);
  }
  const paths: Path[] = [];
  const measured: [Layer,string][] = [];
  // Native CAD readers can verify the first one or two areas directly.
  // The DXF closed flag provides the last edge without a repeated vertex.
  if (measurement) {
    const {outer,floor,basis} = measurement;
    const surface = areaM2(outer);
    paths.push({layer:'LV-MEAS-OUTER',points:outer.map(drawing),closed:true});
    measured.push(['LV-MEAS-OUTER','OUTER FACE  /  '+surface.toFixed(4)+' m2']);
    if (floor) {
      const value = areaM2(floor);
      if (value>surface+1e-7) throw invalid();
      const source = basis==='columns'?'COL AXES':basis==='walls'?'WALL AXES':'CHECK BASIS';
      paths.push({layer:'LV-MEAS-FLOOR',points:floor.map(drawing),closed:true});
      measured.push(['LV-MEAS-FLOOR','FLOOR EST.  /  '+source+'  /  '+value.toFixed(4)+' m2']);
    }
  }
  function add(layer: Layer, src: XY[], ring = false) {
    const first = src[0], last = src[src.length-1];
    const joined = src.length > 2 && first[0] === last[0] && first[1] === last[1];
    const points = (joined ? src.slice(0,-1) : src).map(local);
    const closed = ring || joined;
    if (points.length < (closed ? 3 : 2)) throw invalid();
    paths.push({layer,points,closed});
  }
  // Only the proposed layers match the CAD reader's building selectors.
  function building(v: Evidence, old: boolean) {
    if (v.kind === '기둥') add(old ? 'LV-OLD-POST' : 'LV-NEW-COL',v.points,true);
    else if (v.kind === '외곽') {
      // Preserve the original once. An explicitly supplied measured outline
      // replaces the proposed footprint rather than adding a duplicate ring.
      if (old || !measurement) add(old ? 'LV-OLD-RING' : 'LV-NEW-FOOTPRINT',v.points,true);
    }
    else add(old ? 'LV-OLD-FACE' : 'LV-NEW-WALL',v.points);
  }
  add('LV-MAP',before.rows.flatMap(r => r.side.edge.map(([p]) => p)),true);
  add('LV-CAD-SITE',before.base,true);
  for (const r of before.rows) if (r.limit) add('LV-LIMIT',[r.limit.start,r.limit.end]);
  for (const v of before.mapped) building(v,true);
  for (const v of after.mapped) building(v,false);

  const active = new Set(paths.map(p => p.layer));
  const textHeight = Math.max(right-left,top-bottom)/65;
  if (!(textHeight>0)) throw invalid();
  const option = /^[A-Za-z0-9 ._()-]{1,24}$/.test(label) ? label.trim() : '';
  const notes: [Layer,string][] = [
    ['LV-NOTE','LV LAB  /  STUDY' + (option ? '  '+option : '')],
    ['LV-NOTE','CONCEPT ONLY - NOT FOR CONSTRUCTION'],
    ['LV-NOTE','VERIFY SURVEY AND STRUCTURE'],
    ['LV-NOTE','MODEL UNITS  /  '+unit.name],
    ...measured,
    ['LV-MAP','MAP PARCEL'], ['LV-CAD-SITE','CAD SITE'], ['LV-LIMIT','BUILDING LIMIT'],
    ['LV-OLD-FACE','EXISTING LINEWORK'], ['LV-OLD-POST','EXISTING POSTS'], ['LV-OLD-RING','EXISTING OUTLINE'],
    ['LV-NEW-WALL','PROPOSED LINEWORK'], ['LV-NEW-COL','PROPOSED POSTS'], ['LV-NEW-FOOTPRINT','PROPOSED OUTLINE'],
  ];
  const legend = notes.filter(([layer]) => layer==='LV-NOTE' || active.has(layer));
  const noteX = right + 4*textHeight, noteY = top - textHeight;
  right = noteX + Math.max(...legend.map(([,s]) => s.length))*textHeight;
  bottom = Math.min(bottom, noteY - 2*legend.length*textHeight);
  const view = 1.22*Math.max(top-bottom,right-left);

  // AC1015 with explicit table owners, model space and an active top view.
  // CRLF and ASCII permit both Korean and English CAD installations.
  const records: string[] = [];
  function put(...values: (string|number)[]) {
    for (const val of values) {
      if (typeof val==='string') records.push(val);
      else if (!Number.isFinite(val)) throw invalid();
      else records.push(Number.isInteger(val) ? String(val) : val.toFixed(9));
    }
  }
  let next = 16;
  const id = () => (next++).toString(16).toUpperCase();
  const section = (name: string) => put(0,'SECTION',2,name);
  const end = () => put(0,'ENDSEC');
  const model = id(), paper = id();
  section('HEADER');
  put(9,'$ACADVER',1,'AC1015',9,'$HANDSEED',5,'100000',9,'$TILEMODE',70,1,
      9,'$INSUNITS',70,unit.code,9,'$MEASUREMENT',70,unit.code<=2 ? 0 : 1,
      9,'$INSBASE',10,0,20,0,30,0,9,'$EXTMIN',10,left,20,bottom,30,0,
      9,'$EXTMAX',10,right,20,top,30,0,9,'$LIMMIN',10,left,20,bottom,9,'$LIMMAX',10,right,20,top);
  end();
  section('TABLES');
  function table(name: string, count: number, populate: (owner: string)=>void) {
    const owner = id();
    put(0,'TABLE',2,name,5,owner,330,0,100,'AcDbSymbolTable',70,count);
    populate(owner);
    put(0,'ENDTAB');
  }
  function symbol(type: string, owner: string, cls: string, name: string, handle=id()) {
    put(0,type,5,handle,330,owner,100,'AcDbSymbolTableRecord',100,cls,2,name,70,0);
  }
  table('VPORT',1,owner => {
    symbol('VPORT',owner,'AcDbViewportTableRecord','*ACTIVE');
    put(10,0,20,0,11,1,21,1,12,(left+right)/2,22,(bottom+top)/2,13,0,23,0,14,1,24,1,
        15,1,25,1,16,0,26,0,36,1,17,0,27,0,37,0,40,view,41,1.5,42,50,43,0,44,0,
        50,0,51,0,71,0,72,1000,73,1,74,3,75,0,76,0,77,0,78,0);
  });
  table('LTYPE',4,owner => {
    for (const name of ['BYBLOCK','BYLAYER','CONTINUOUS']) {
      symbol('LTYPE',owner,'AcDbLinetypeTableRecord',name);
      put(3,'',72,65,73,0,40,0);
    }
    symbol('LTYPE',owner,'AcDbLinetypeTableRecord','LV-PRIOR');
    put(3,'Prior scheme',72,65,73,2,40,2*textHeight,49,1.25*textHeight,74,0,49,-.75*textHeight,74,0);
  });
  const layers = (Object.keys(colors) as Layer[]).filter(name=>!name.startsWith('LV-MEAS-')||active.has(name));
  table('LAYER',layers.length,owner => {
    for (const name of layers) {
      symbol('LAYER',owner,'AcDbLayerTableRecord',name);
      put(62,colors[name],6,name.startsWith('LV-OLD-') ? 'LV-PRIOR' : 'CONTINUOUS');
    }
  });
  table('STYLE',1,owner => {
    symbol('STYLE',owner,'AcDbTextStyleTableRecord','STANDARD');
    put(40,0,41,1,50,0,71,0,42,textHeight,3,'txt',4,'');
  });
  table('APPID',1,owner => symbol('APPID',owner,'AcDbRegAppTableRecord','ACAD'));
  const spaces = [[model,'*Model_Space'],[paper,'*Paper_Space']];
  table('BLOCK_RECORD',spaces.length,owner => {
    for (const [h,name] of spaces) put(0,'BLOCK_RECORD',5,h,330,owner,100,'AcDbSymbolTableRecord',100,'AcDbBlockTableRecord',2,name);
  });
  end();
  section('BLOCKS');
  for (const [h,name] of spaces) {
    put(0,'BLOCK',5,id(),330,h,100,'AcDbEntity',67,Number(h===paper),8,'0',
        100,'AcDbBlockBegin',2,name,70,0,10,0,20,0,30,0,3,name,1,'',
        0,'ENDBLK',5,id(),330,h,100,'AcDbEntity',67,Number(h===paper),8,'0',100,'AcDbBlockEnd');
  }
  end();
  section('ENTITIES');
  for (const {layer,points,closed} of paths) {
    put(0,'LWPOLYLINE',5,id(),330,model,100,'AcDbEntity',8,layer);
    if (layer.startsWith('LV-MEAS-')) put(370,50);
    put(100,'AcDbPolyline',90,points.length,70,Number(closed));
    for (const [x,y] of points) put(10,x,20,y);
  }
  legend.forEach(([layer,s],i) => {
    put(0,'TEXT',5,id(),330,model,100,'AcDbEntity',8,'LV-NOTE',62,colors[layer],100,'AcDbText',
        10,noteX,20,noteY-2*i*textHeight,30,0,40,textHeight,1,s,7,'STANDARD',100,'AcDbText',73,0);
  });
  end();
  put(0,'EOF');
  return records.join('\r\n')+'\r\n';
}
