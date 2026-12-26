import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const hooks = registerHooks({ resolve(specifier, context, next) {
  if (specifier === './competition-dates' || specifier === './project-calendar') {
    return next(specifier + '.ts', context);
  }
  return next(specifier, context);
} });
const { approvalKey, ganttEvents, publication, timeline } = await import('../lib/project-gantt.ts');
const { scheduleHref } = await import('../lib/workspace-navigation.ts');
hooks.deregister();

const project = {
  id: 'alpha', title: '내부 프로젝트명', competitionData: {
    submissionDate: '2026-04-17 (17:00)', schedules: [
      { id: 'm', category: 'external', taskName: '작품접수', isMilestone: true, endDate: '2026-04-17', status: 'planned' },
      { id: 'd', category: 'design', taskName: '도면 담당자 내부검토', startDate: '2026-03-26', endDate: '2026-04-04',
        status: 'done', assignee: '미공개 담당', nextAction: '내부 메모' },
      { id: 'x', category: 'admin', taskName: '취소', endDate: '2026-03-01', status: 'cancelled' },
    ],
  },
};

test('예정공정표 주소에서 프로젝트와 표시 방식을 유지한다', () => {
  const href = scheduleHref('p 01', 'month', '2026-01-01', 'gantt');
  const q = new URLSearchParams(href.split('?')[1]);
  assert.equal(q.get('tab'), 'schedule');
  assert.equal(q.get('layout'), 'gantt');
  assert.equal(q.get('project'), 'p 01');
});

test('공식 마감은 기존 일정과 병합하고 취소를 빼며 원본을 수정하지 않는다', () => {
  const before = structuredClone(project);
  const events = ganttEvents([project]);
  assert.deepEqual(events.map(row => row.title), ['도면 담당자 내부검토', '작품접수']);
  assert.equal(events[1].endTime, '17:00');
  assert.equal(events[1].officialField, 'submissionDate');
  assert.deepEqual(project, before);
});

test('월별 폭과 시작·종료일 포함 기간은 윤년을 반영한다', () => {
  const rows = [{ start: '2028-02-29', end: '2028-03-02' }];
  const axis = timeline(rows, 'month');
  assert.equal(axis.startBound, '2028-02-01');
  assert.equal(axis.endBound, '2028-03-31');
  assert.equal(axis.ticks.length, 2);
  assert.ok(Math.abs(axis.ticks[0].width - 29 / 60 * 100) < 0.0001);
  assert.equal(axis.span(rows[0]).width, 5);
});

test('단일 일정을 주간 축에 표시하고 잘못된 기간을 거절한다', () => {
  const day = { start: '2026-01-01', end: '2026-01-01' };
  const axis = timeline([day], 'week');
  assert.equal(axis.startBound, '2025-12-29');
  assert.equal(axis.endBound, '2026-01-04');
  assert.equal(axis.span(day).width, 100 / 7);
  assert.equal(timeline([], 'week'), null);
  assert.equal(timeline([{...day, end: '2026-02-29'}], 'month'), null);
  assert.equal(timeline([{...day, end: '2025-12-30'}], 'week'), null);
});

test('긴 프로젝트의 눈금 개수를 제한해도 전체 기간을 표시한다', () => {
  const row = { start: '0001-01-01', end: '9999-12-31' };
  for (const scale of ['week', 'month']) {
    const axis = timeline([row], scale, 9);
    assert.ok(axis.ticks.length <= 9);
    assert.equal(axis.span(row).width, 100);
    assert.equal(axis.start, row.start);
    assert.equal(axis.end, row.end);
    assert.ok(Math.abs(axis.ticks.reduce((total, tick) => total + tick.width, 0) - 100) < 0.0001);
  }
});

test('승인한 공정만 제출용 이름과 기간으로 출력하고 다른 프로젝트를 가린다', () => {
  const rows = ganttEvents([project, { ...project, id: 'beta' }]);
  assert.deepEqual(publication(rows, 'alpha', new Map()), []);
  const reviewed = new Map(rows.map(row => [approvalKey(row), row.officialField ? '최종 납품' : '설계 검토']));
  assert.deepEqual(publication(rows, 'alpha', reviewed), [
    { name: '설계 검토', start: '2026-03-26', end: '2026-04-04', time: '' },
    { name: '최종 납품', start: '2026-04-17', end: '2026-04-17', time: '17:00' },
  ]);
});

test('승인 후 제목·기한 변경, 취소, 공백 이름은 출력하지 않는다', () => {
  const event = ganttEvents([project])[1];
  const key = approvalKey(event);
  const approved = new Map([[key, '납품']]);
  for (const patch of [{ title: '수정' }, { end: '2026-04-18' }, { endTime: '18:00' }, { status: 'cancelled' }]) {
    assert.deepEqual(publication([{ ...event, ...patch }], project.id, approved), []);
  }
  assert.deepEqual(publication([event], project.id, new Map([[key, '  ']])), []);
});
