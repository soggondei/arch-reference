// Node 24+. The signed-in Codex agent executes the SQL via the Supabase connector.
// Never load database secrets or upload a document, user login, test or inspection result.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { updateSubmissionPlan } from '../lib/submission-check.ts';

function literal(value) {
  return "convert_from(decode('"+Buffer.from(value,'utf8').toString('hex')+"','hex'),'UTF8')";
}
function normalized(plan) {
  return {...plan,version:0,confirmed:false,codex:{note:plan.codex?.note}};
}
export function prepareSync(current,request,reviewed=false,now=new Date()) {
  if (!current || current.ref_type!=='entry' || current.kind!==null ||
      !/^[\w-]{1,100}$/.test(current.id) || !current.title?.trim() ||
      request.projectId!==current.id || request.title!==current.title) throw Error('대상 공모가 일치하지 않습니다.');
  const revision=Number(current.revision??0);
  if (!Number.isSafeInteger(revision) || revision<0 || !('revision' in current) || !('plan' in current)) throw Error('공모 변경 이력을 다시 조회하세요.');
  const previous=current.plan;
  const version=previous?.version??0;
  if (version!==request.baseVersion || (previous && version<1)) throw Error('기준 버전이 변경되었습니다. 원문과 변경분을 다시 대조하세요.');
  if (!Array.isArray(request.rules)||!request.note?.trim()) throw Error('근거와 검토 메모가 필요합니다.');
  const rules=request.rules.map(r=>{
    if (!r.source?.trim() || (r.a3Landscape!==undefined && typeof r.a3Landscape!=='boolean')) throw Error('제출물별 근거와 용지 조건을 확인하세요.');
    return {filename:'',drawing:'',revision:'',maxPages:'',manual:'',...r};
  });
  const draft={version,basis:request.basis,confirmed:false,area:previous?.area??false,rules,
    codex:{note:request.note,syncedAt:now.toISOString()},archive:request.archive};
  const plan=updateSubmissionPlan({submissionPlan:previous??undefined},draft).submissionPlan;
  if (previous && isDeepStrictEqual(normalized(plan),normalized(previous))) return {plan:previous,sql:null};
  if (previous) {
    if (!reviewed || previous.confirmed || !previous.codex) throw Error('기존 확정본·수동 입력 보호. 변경분을 대조하세요.');
    if (previous.rules.some(r=>!plan.rules.some(p=>p.id===r.id))) throw Error('기존 기준을 삭제할 수 없습니다.');
  }
  if (Buffer.byteLength(JSON.stringify(plan))>180000) throw Error('공유 기준을 간결하게 정리하세요.');
  const oldPlan=previous ? literal(JSON.stringify(previous))+'::jsonb' : "'null'::jsonb";
  const guard=current.revision==null ? 'is null' : "= '"+revision+"'";
  const sql=[
    'update public.refs set competition_data = competition_data || jsonb_build_object(',
    "  'submissionPlan', "+literal(JSON.stringify(plan))+"::jsonb, 'scheduleRevision', "+(revision+1)+')',
    'where id = '+literal(current.id)+' and title = '+literal(current.title),
    "  and ref_type='entry' and jsonb_typeof(competition_data)='object' and competition_data->>'workspaceKind' is null",
    "  and (competition_data->>'scheduleRevision') "+guard,
    "  and coalesce(competition_data->'submissionPlan','null'::jsonb) = "+oldPlan,
    "returning id, competition_data->>'scheduleRevision' as revision, competition_data->'submissionPlan'->>'version' as version,",
    "  jsonb_array_length(competition_data->'submissionPlan'->'rules') as count;",
  ].join('\n');
  return {plan,sql};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const args=process.argv.slice(2);
  if (args.length<2) throw Error('node scripts/sync-guideline.mjs current.json analysis.json [--reviewed]');
  const [current,request]=args.slice(0,2).map(f=>JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,'')));
  const result=prepareSync(current,request,args[2]==='--reviewed');
  console.log(JSON.stringify(result));
}
