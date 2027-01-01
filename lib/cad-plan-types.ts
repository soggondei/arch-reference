import type {Point3Plan} from './building-types';

export type Box={x0:number;y0:number;x1:number;y1:number};
export type Gap={x:number;width:number};
export type PlanSource={room:Box;t:number;shell:number;door:Gap;stair:Box;entry:Gap;handles:string[];columns:Box[]};
export type PlanOp={kind:'wall'|'door';axis:'x'|'y';delta:number}|{kind:'size';width?:number;depth?:number};
export type PlanCommand={plan:'A'|'B'|'both';ops:PlanOp[]};
export type InteriorPlan={
  plan:'A'|'B';floor:number;bottom:number;height:number;wallHeight:number;doorHeight:number;
  outer:Point3Plan[];inner:Point3Plan[];usable:Point3Plan[];
  room:Box;t:number;shell:number;door:Gap;stair:Box;entry:Gap;
  walls:Box[];roomArea:number;storageArea:number;wallArea:number;thresholdArea:number;usableArea:number;
  add:number;notes:string[];
};
