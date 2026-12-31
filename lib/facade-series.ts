import type {BuildingStudy} from './building-study';
import type {Facade} from './building-types';
import type {PhotoPose} from './photo-study';
import {designStorey,type Pattern} from './facade-design';

export type Look={finish:Facade;pattern:Pattern};
export const finishes:Record<Facade,string>={metal:'징크',brick:'벽돌',stone:'석재',white:'백색 미장'};
export const patterns:Record<Pattern,string>={ribbon:'가로 연속창',vertical:'세로 분절창',screen:'수직 루버창'};
export const collection:Look[]=[
  {finish:'metal',pattern:'ribbon'},
  {finish:'brick',pattern:'vertical'},
  {finish:'stone',pattern:'screen'}
];
export function describe({finish,pattern}:Look){
  return finishes[finish]+' · '+patterns[pattern];
}

export function facadePair(study:BuildingStudy,pose:Pick<PhotoPose,'corner'|'front'>,look:Look){
  const {finish,pattern}=look;
  if(study.models.length!==3||study.models[0].id!=='Before'||!Object.hasOwn(finishes,finish)||!Object.hasOwn(patterns,pattern))
    throw new Error('기존 건물과 두 수정안, 외장재 및 창호를 확인하세요.');
  const designs=study.models.slice(1).map((m,i)=>{
    const level=m.floors.at(-1);
    if(m.id!==(i?'B':'A')||!level||level.role!=='addition'||level.floor!==study.count+1)
      throw new Error('두 수정안의 증축층을 확인하세요.');
    const {storey,...stats}=designStorey(level,pose.corner,pose.front,pattern);
    const model={...m,floors:[...m.floors.slice(0,-1),storey]};
    const id=[pose.corner,Number(pose.front),finish,pattern,m.id].join('-');
    return {id,model,stats,finish,pattern};
  });
  return {designs,study:{...study,models:[study.models[0],...designs.map(d=>d.model)]}};
}
export type Design=ReturnType<typeof facadePair>['designs'][number];

// One Codex image job at a time. Keep completed images on failure; resuming
// the collection must not spend subscription usage on those jobs again.
export async function generateSeries(jobs:Design[],known:Record<string,string>,signal:AbortSignal,
  render:(job:Design,i:number,n:number)=>Promise<string>,publish:(job:Design,value:string)=>void){
  const todo=Array.from(new Map(jobs.filter(j=>!known[j.id]).map(j=>[j.id,j])).values());
  for(const [i,job] of todo.entries()){
    signal.throwIfAborted();
    const image=await render(job,i+1,todo.length);
    signal.throwIfAborted();
    publish(job,image);
  }
}
