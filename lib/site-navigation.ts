// Keep the established tab query keys, even when the labels or the grouping change.
export const siteGroups = [
  { label: '사무소', tabs: ['office'], routes: [['/work-register', '업무대장']] },
  { label: '공모·입찰', tabs: ['competitions', 'changwon'], routes: [] },
  { label: '프로젝트', tabs: ['projects', 'schedule'], routes: [] },
  { label: '자료실', tabs: ['refs', 'links'], routes: [['/stats', '태그 통계'], ['/bookmarklet', '북마클릿']] },
  { label: '내 업무', tabs: ['tasks'], routes: [['/attendance', '내 근태']] },
] as const;

export type SiteTab = (typeof siteGroups)[number]['tabs'][number];

export const tabLabels: Record<SiteTab, string> = {
  office: '사무소 홈', competitions: '공모전', changwon: '경상남도 입찰정보',
  projects: '프로젝트 관리', schedule: '프로젝트 일정',
  refs: '레퍼런스', links: '링크', tasks: '담당 업무',
};

export function tabFromQuery(tab: string | null): SiteTab {
  return siteGroups.flatMap(group => group.tabs).find(key => key === tab) ?? 'office';
}

export function tabHref(tab: SiteTab) {
  return tab === 'office' ? '/' : '/?tab=' + tab;
}
