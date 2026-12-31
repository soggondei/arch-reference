export type Point3Plan=[number,number];
export type Opening={a:Point3Plan;b:Point3Plan;kind:'door'|'window';handle:string;
  /** Proposed section in metres from the addition floor and outside face. */
  section?:{sill:number;head:number;depth:number;fins:boolean}};
export type FloorPlan={floor:number;ring:Point3Plan[];openings:Opening[];handles:string[];basis:string};
export type PlanSet={plans:FloorPlan[];notes:string[]};
export type LevelSet={z:number[];handles:string[];notes:string[];stair?:{ring:Point3Plan[];height:number;handles:string[];basis:string}};
export type Storey=FloorPlan&{bottom:number;top:number;role:'existing'|'stair'|'addition'};
export type Mesh={positions:number[];normals:number[];colors:number[]};
export type Facade='stone'|'white'|'metal'|'brick';
