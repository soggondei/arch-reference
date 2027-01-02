import type {CadScan} from './cad-client';
export const categories=['층고','축선','기둥','보','창호'] as const;
export type Category=typeof categories[number];
export const views=['평면','단면','상세'] as const;
export type View=typeof views[number];
export const measures=['층고','레벨','X','Y','Z','폭','높이','간격','두께','길이'] as const;
export type Measure=typeof measures[number];
// 비교 키는 층 + 유형 + 부재 + 항목 + 기준. 모든 수치 mm. 기준은 축 원점/레벨/기준면 등.
export type OpeningAnchor={origin:number;baseline:number;ends:[number,number];jambs:string;reference:boolean};
export type Fact={file:string;sheet:string;view:View;floor:string;category:Category;member:string;metric:Measure;datum:string;mm:number;handle:string;note:string;hold?:string;opening?:OpeningAnchor};
export type Status='불일치'|'일치'|'보류';
export type Check=Pick<Fact,'floor'|'category'|'member'|'metric'|'datum'> & {status:Status;delta:number|null;facts:Fact[];reason:string};
export type Report={rows:Check[];facts:Fact[];warnings:string[];tolerance:number;files:string[]};
export type Source=CadScan;
