import type {CadScan} from './cad-client';
import type {AreaContext,AreaStudy} from './overlay-area';
import type {Storey,Point3Plan} from './building-types';
import {existingLevels,buildingFinish} from './building-levels';
import {existingPlans} from './building-plans';
import {unionArea} from './cad-union';
import {identifyPlan} from './cad-plan-source';
import {identifyServices,type Services} from './cad-coordinate-source';
import type {PlanSource} from './cad-plan-types';

export type BuildingSource={
  scan:CadScan;detail?:CadScan;scale:number;context?:AreaContext;
  studies:{buffer?:AreaStudy;compact?:AreaStudy};
};
export type Alternative={id:'Before'|'A'|'B';label:string;floors:Storey[];gross:number;add:number;height:number};
export type BuildingStudy={models:Alternative[];notes:string[];material:'brick'|'unknown';refs:string[];count:number;
  interior?:PlanSource;interiorIssue?:string;interiorDrawing?:string;interiorStamp?:string;
  interiorServices?:Services;interiorServiceIssue?:string};

function overlap(lower:Point3Plan[],upper:Point3Plan[]){
  const a=unionArea([lower]),b=unionArea([upper]),total=unionArea([lower,upper]);
  if(!a||!b||!total)throw new Error('층별 외곽선의 교차 범위를 확인할 수 없습니다.');
  return {ratio:(a+b-total)/Math.min(a,b),outside:Math.max(0,total-a)};
}

export function makeBuildingStudy({scan,detail,scale,context,studies}:BuildingSource):BuildingStudy{
  const building=context?.ctx.building,plan=context?.ctx.plan;
  const count=building?.above,footprint=building?.footprint,height=plan?.before.height??building?.height;
  if(!count||!footprint||!height||!building?.gross||plan?.floor!==count+1||!Number.isFinite(scale)||scale<=0)
    throw new Error('기존 대장과 한 층을 증축하는 도면의 변경 전후 개요를 먼저 대조하세요.');
  const parts=[studies.buffer,studies.compact];
  if(!parts.every(v=>v?.review&&v.outer&&v.floor))throw new Error(
    'A·B안의 마감 외곽선과 면적을 모두 확인해야 합니다. '+(parts.find(v=>!v?.review)?.reason||'기둥과 기존 벽체가 있는 상세도를 추가로 대조하세요.'));
  const levels=existingLevels(scan,count,height,scale,detail);
  if(levels.z.length!==count+1)throw new Error(levels.notes.join(' '));
  const {plans,notes}=existingPlans(scan,count,footprint,scale);
  if(plans.length!==count||plans.some((p,i)=>p.floor!==i+1))
    throw new Error(notes.join(' ')||'층별 평면도를 대지경계와 기둥축에 맞추지 못했습니다.');
  const finish=buildingFinish(scan);
  const base:Storey[]=plans.map((p,i)=>({...p,bottom:levels.z[i],top:levels.z[i+1],role:'existing'}));
  const prior=[...base],roof=base[count-1].ring,head=levels.stair;
  if(head){
    if(overlap(roof,head.ring).outside>.01)throw new Error('옥탑 계단실과 기존 지붕의 위치가 맞지 않습니다.');
    prior.push({...head,floor:count+1,bottom:height,top:height+head.height,openings:[],role:'stair'});
  }
  const models:Alternative[]=[{id:'Before',label:'증축 전',floors:prior,add:0,gross:building.gross,height}];
  const warnings=[...levels.notes,...notes];
  for(const [i,v] of parts.entries()){
    const next=v?.review?.scenario,id=i?'B':'A';
    if(!v?.outer||!v.floor||!next?.height||!next.gross||next.above!==count+1||
      next.height<=height||next.height!==parts[0]?.review?.scenario.height||
      Math.abs(next.gross-building.gross-v.floor.area)>.001)
      throw new Error(id+'안의 층수·높이 또는 면적표를 확인하세요.');
    const cover=overlap(roof,v.outer);
    if(cover.ratio<.5)throw new Error(id+'안과 기존층의 위치가 맞지 않습니다. 도면 원점과 축척을 확인하세요.');
    if(cover.outside>.005)warnings.push(id+'안 마감선 중 '+cover.outside.toFixed(3)+'㎡가 기존 최상층 외벽선 밖에 있습니다. 마감 두께가 달라 실제 돌출 여부는 단면에서 확인하세요.');
    if(head&&(overlap(v.outer,head.ring).outside>.005||height+head.height>next.height))
      throw new Error(id+'안이 기존 옥탑 계단실을 포함하지 않습니다. 계단실과 지붕 계획을 검토하세요.');
    const addition:Storey={bottom:height,top:next.height,role:'addition',floor:count+1,
      ring:v.outer,openings:[],basis:id+'안 마감 외곽선 · 면적 산정선과 구분',handles:v.handles};
    models.push({id,label:'증축 '+id+'안',floors:[...base,addition],gross:next.gross,add:v.floor.area,height:next.height});
  }
  if(head)warnings.push('기존 옥탑을 증축층 외피 안에 포함했습니다. 옥탑 면적을 별도로 더하지 않았습니다.');
  warnings.push(finish.material==='brick'?'기존 외벽은 도면의 벽돌 표기를 적용했습니다. 색·줄눈은 예시입니다.':'기존 외장재를 확인하지 못해 중성색으로 표시했습니다.',
    '개구부 표현에 사용한 창턱 0.9 m, 창·문 상단 2.4 m와 창틀 분할은 표현용 가정입니다. 증축층 창호는 미반영입니다.');
  if(plan.after.height!==models[1].height)warnings.push('증축 높이는 검토 화면에서 바꾼 값을 사용합니다.');
  const result:BuildingStudy={models,material:finish.material,count,notes:warnings,refs:[...levels.handles,...finish.handles]};
  // An unrecognised floor plan must not block the exterior review.
  if(detail&&head){
    try{
      result.interior=identifyPlan(detail,scale,models[1].floors.at(-1)!.ring);
      try {result.interiorServices=identifyServices(detail,scale,result.interior);}
      catch(e){result.interiorServiceIssue=e instanceof Error?e.message:'상세도의 위생기구와 입상관 투영을 대조하세요.';}
      if(detail.scope==='model'&&detail.units===4&&scale===.001&&detail.stamp){
        result.interiorDrawing=detail.name;
        result.interiorStamp=detail.stamp;
      }
    }
    catch(e){result.interiorIssue=e instanceof Error?e.message:'상세도의 실 구획과 문을 확인하세요.';}
  }
  return result;
}
