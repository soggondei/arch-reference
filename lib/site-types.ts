import type { Lot } from './korea-lots';

export type SiteFloor = { label:string; use?:string; structure?:string; area?:number; excluded?:boolean };
export type SiteBuilding = {
  name?:string; road?:string; purpose?:string; structure?:string; roof?:string;
  lotArea?:number; footprint?:number; gross?:number; farArea?:number; coverage?:number; far?:number;
  above?:number; below?:number; height?:number; parking?:number; approved?:string;
  floors:SiteFloor[];
};
export type SiteLand = {
  category?:string; area?:number; zones?:string; restrictions?:string; other?:string;
  unitPrice?:number; priceDate?:string;
};
export type SiteData = { land?:SiteLand; buildings:SiteBuilding[]; notes:string[] };
export type SiteSource = '서울시 S-Map'|'건축HUB'|'토지이음';
export type SiteResult = SiteData & {lot:Lot; sources:SiteSource[]; checkedAt:string; ledgerAvailable:boolean};
export type SiteResponse = {candidates?:Lot[];result?:SiteResult;error?:string};
