import Link from 'next/link';
import type { Reference } from '@/lib/types';
import type { CalendarView } from '@/lib/project-calendar';
import { projectHref, scheduleHref, calendarHref, type ProjectSection } from '@/lib/workspace-navigation';
import s from './ProjectFlow.module.css';

type Group = {name:string; entries:[ProjectSection,string][]};
export default function ProjectFlow({project,section,date,view}:{
  project:Reference; section:ProjectSection; date:string; view:CalendarView;
}) {
  const kind=project.competitionData?.workspaceKind;
  const groups: Group[] = [];
  if (kind !== 'office') groups.push({name:'설계 준비', entries:[['process','진행 설정'],['references','레퍼런스']]});
  groups.push({name:'일정·업무', entries:[['calendar','캘린더'],['schedule','업무 목록']]});
  if(kind !== 'office') groups.push({name:'파일·도면 검토', entries:[['files','프로젝트 파일'],['drawings','도면 검토']]});
  if(!kind) groups.push({name:'제출물 점검',entries:[['submission','제출물 점검']]});
  groups.push({name:kind==='office'?'주간 리포트':'보고·회고',entries:kind==='office'?[['report','주간 리포트']]:[['report','주간 리포트'],['planning','계획·회고']]});
  if(kind==='office') groups.push({name:'레퍼런스', entries:[['references','레퍼런스']]});
  const current=groups.find(g=>g.entries.some(([key])=>key===section));
  const href=(key:ProjectSection)=>key==='calendar'?calendarHref(project.id,view,date):projectHref(project.id,key);
  return <nav className={s.flow} aria-label="프로젝트 상세 메뉴">
    <div className={s.main}>{groups.map((g,i)=><Link key={g.name} href={href(g===current?section:g.entries[0][0])}
      scroll={false} aria-current={g===current?'page':undefined}><span>{String(i+1).padStart(2,'0')}</span>{g.name}</Link>)}</div>
    {current && current.entries.length>1 && <div className={s.sub}>
      {current.entries.map(([key,label])=><Link key={key} href={href(key)} scroll={false} aria-current={key===section?'page':undefined}>{label}</Link>)}
      {(section==='calendar'||section==='schedule') && <Link href={scheduleHref(project.id,view,date,'gantt')}>예정공정표</Link>}
    </div>}
  </nav>;
}
