'use client';

import { useMemo, useState } from 'react';
import {
  approvalKey, closingTime, ganttEvents, publication, timeline, type GanttScale,
} from '@/lib/project-gantt';
import type { CalendarEvent } from '@/lib/project-calendar';
import { projectColor } from '@/lib/project-color';
import { SCHEDULE_STATUS_LABEL, type Reference } from '@/lib/types';
import styles from './ProjectGantt.module.css';

type Props = {
  projects: Reference[];
  selected?: Reference;
  today: string;
  onSelect: (id: string) => void;
};

function dateRange(row: { start: string; end: string }, time = '') {
  return (row.start === row.end ? row.end : row.start + ' ~ ' + row.end) + (time ? ' ' + time : '');
}

function tickLabel(day: string, scale: GanttScale) {
  return scale === 'week' ? day.slice(2).replaceAll('-', '.') : day.slice(0, 7).replace('-', '.');
}

// The print window receives only the reviewed title and the projected publication
// rows. Keep markup independent from the private parent document and all user text
// in text nodes, including strings that look like HTML.
function printSheet(title: string, rows: ReturnType<typeof publication>, scale: GanttScale) {
  const axis = timeline(rows, scale, 9);
  if (!title.trim() || !axis) return false;
  const sheet = window.open('', '_blank');
  if (!sheet) return false;
  sheet.opener = null;
  const doc = sheet.document;
  doc.documentElement.lang = 'ko';
  doc.title = '예정공정표';
  function append(parent: HTMLElement, tag: string, text = '') {
    const el = doc.createElement(tag);
    el.textContent = text;
    parent.appendChild(el);
    return el;
  }
  append(doc.head, 'style', [
    '@page{size:A4 landscape;margin:13mm}',
    'body{font:10pt/1.5 "Malgun Gothic",sans-serif;color:#162d2b;margin:0}',
    'h1{font-size:20pt;margin:0;border-top:3px solid;padding-top:6mm}h2{font-size:13pt;overflow-wrap:anywhere}',
    'table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid #9daaa5;padding:2.3mm}',
    'th{text-align:left}th:first-child{width:32%}small{display:block;font-variant-numeric:tabular-nums}',
    'tr{break-inside:avoid}td:first-child{overflow-wrap:anywhere}td+td,th+th{padding:0;position:relative}',
    'span{position:absolute;box-sizing:border-box;top:0;bottom:0;border-left:1px solid #cbd2d0;display:grid;align-items:center;text-align:center;font-size:7pt;white-space:nowrap}',
    'i{position:absolute;top:50%;transform:translateY(-50%);box-sizing:border-box;border:1.4mm solid #285e57;min-width:1px}',
    '@media screen{body{margin:2rem auto;max-width:1100px;padding:0 1.2rem}}',
  ].join(''));
  append(doc.body, 'h1', '예정공정표');
  append(doc.body, 'h2', title.trim());
  append(doc.body, 'p', dateRange(axis) + '　·　' + rows.length + '개 공정');
  const table = append(doc.body, 'table');
  const heading = append(append(table, 'thead'), 'tr');
  append(heading, 'th', '공정명 / 예정 기간');
  function track(cell: HTMLElement, header = false) {
    for (const tick of axis!.ticks) {
      const line = append(cell, 'span', header ? tickLabel(tick.first, scale) : '');
      line.style.left = tick.left + '%';
      line.style.width = tick.width + '%';
    }
  }
  track(append(heading, 'th'), true);
  const body = append(table, 'tbody');
  for (const row of rows) {
    const tr = append(body, 'tr');
    append(append(tr, 'td', row.name), 'small', dateRange(row, row.time));
    const cell = append(tr, 'td');
    track(cell);
    const span = axis.span(row);
    const bar = append(cell, 'i');
    bar.style.left = span.left + '%';
    bar.style.width = span.width + '%';
  }
  sheet.focus();
  sheet.print();
  return true;
}

function PrintOptions({ events, projectId, scale }: { events: CalendarEvent[]; projectId: string; scale: GanttScale }) {
  const [title, setTitle] = useState('');
  const [labels, setLabels] = useState(new Map<string, string>());
  const [error, setError] = useState(false);
  const approved = publication(events, projectId, labels);
  function update(key: string, name?: string) {
    setLabels(previous => {
      const next = new Map(previous);
      if (name === undefined) next.delete(key);
      else next.set(key, name);
      return next;
    });
  }
  const missing = events.some(row => labels.has(approvalKey(row)) && !labels.get(approvalKey(row))?.trim());
  return <div className={styles.printBox}>
    <h3>제출용 공정표 만들기</h3>
    <p>공개할 공정과 제목을 확인하세요. 선택한 공정명, 기간과 마감 시각만 새 창에 출력합니다. 원본 일정은 유지됩니다.</p>
    <label className={styles.publicTitle}>제출용 사업명
      <input type="text" maxLength={160} value={title} placeholder="출력할 사업명을 입력하세요" onChange={e => setTitle(e.target.value)} />
    </label>
    <ul className={styles.approvals}>{events.map(row => {
      const key = approvalKey(row);
      const checked = labels.has(key);
      return <li key={key}>
        <label><input type="checkbox" checked={checked} onChange={e => update(key, e.target.checked ? row.title : undefined)} />
          <span>{row.title}<small>{dateRange(row, closingTime(row))}</small></span>
        </label>
        {checked && <input type="text" aria-label={row.title + ' 제출용 공정명'} maxLength={240}
          placeholder="제출용 공정명" value={labels.get(key)} onChange={e => update(key, e.target.value)} />}
      </li>;
    })}</ul>
    <div className={styles.actions}>
      <button type="button" disabled={!title.trim() || missing || !approved.length}
        onClick={() => setError(!printSheet(title, approved, scale))}>선택 {approved.length}건 인쇄 / PDF 저장</button>
      <button type="button" onClick={() => setLabels(new Map())}>선택 해제</button>
    </div>
    {missing && <p role="alert">선택한 공정의 제출용 이름을 입력하세요.</p>}
    {error && <p role="alert">새 창이 열리지 않았습니다. 이 사이트의 팝업 설정을 확인하세요.</p>}
  </div>;
}

export default function ProjectGantt({ projects, selected, today, onSelect }: Props) {
  const events = useMemo(() => ganttEvents(projects), [projects]);
  const [unit, setUnit] = useState<GanttScale>();
  const [printing, setPrinting] = useState(false);
  const groups = useMemo(() => {
    const grouped = new Map<string, CalendarEvent[]>();
    for (const row of events) {
      const list = grouped.get(row.projectId) ?? [];
      list.push(row);
      grouped.set(row.projectId, list);
    }
    return projects.flatMap(project => {
      const rows = grouped.get(project.id);
      return rows?.length ? [{ project, rows }] : [];
    });
  }, [events, projects]);
  const monthly = useMemo(() => timeline(events, 'month'), [events]);
  const scale = unit ?? (monthly && monthly.ticks.length > 4 ? 'month' : 'week');
  const axis = scale === 'month' ? monthly : timeline(events, 'week');
  if (!axis) return <div className={styles.empty}>
    <h2>예정공정표</h2>
    <p>표시할 일정이 없습니다. 일정 추가 또는 프로젝트의 진행 설정에서 기본 프로세스를 적용해 주세요.</p>
  </div>;
  const canPrint = selected && selected.competitionData?.workspaceKind !== 'office';
  const marker = today >= axis.startBound && today <= axis.endBound ? axis.span({ start: today, end: today }) : null;
  return <section className={styles.panel} aria-label="예정공정표">
    <div className={styles.toolbar}>
      <div><h2>예정공정표 <small>{groups.length}개 프로젝트 · {events.length}건</small></h2>
        <p>{dateRange(axis)}　·　취소 제외</p></div>
      <div className={styles.actions}>
        <div role="group" aria-label="공정표 시간 단위">
          <button type="button" aria-pressed={scale === 'week'} onClick={() => setUnit('week')}>주간</button>
          <button type="button" aria-pressed={scale === 'month'} onClick={() => setUnit('month')}>월간</button>
        </div>
        {canPrint && <button type="button" aria-expanded={printing} onClick={() => setPrinting(!printing)}>
          {printing ? '출력 설정 닫기' : '제출용 출력'}</button>}
      </div>
    </div>
    {printing && selected && canPrint && <PrintOptions events={events} projectId={selected.id} scale={scale} />}
    <div className={styles.legend}>
      <span><i />예정</span><span><i data-state="in-progress" />진행중</span>
      <span><i data-state="done" />완료</span><span>◆ 주요 마감</span>
      {marker && <span className={styles.today}>│ 오늘</span>}
      {axis.stride > 1 && <span>한 칸에 {axis.stride}{scale === 'week' ? '주' : '개월'}</span>}
    </div>
    {!selected && <p className={styles.tip}>프로젝트 이름을 선택하면 해당 공정표를 따로 보고 제출용으로 출력할 수 있습니다.</p>}
    <div className={styles.scroller} role="region" aria-label="전체 기간 공정표" tabIndex={0}>
      <div className={styles.chart} style={{ minWidth: 'calc(var(--label) + ' + Math.max(22, axis.ticks.length * 5.2) + 'rem)' }}>
        <div className={styles.axis}>
          <div className={styles.name}>공정명 / 예정 기간</div>
          <div className={styles.track}>
            {axis.ticks.map(tick => <time key={tick.first} dateTime={tick.first} style={{ width: tick.width + '%' }}>
              {tickLabel(tick.first, scale)}</time>)}
          </div>
        </div>
        {groups.map(({ project, rows }) => <div key={project.id}>
          <div className={styles.band}>
            <button type="button" style={{ borderColor: projectColor(project) }} disabled={Boolean(selected)}
              onClick={() => onSelect(project.id)}>{project.title} · {rows.length}건{!selected && ' →'}</button>
          </div>
          {rows.map(row => {
            const range = dateRange(row, closingTime(row));
            const position = axis.span(row);
            const important = row.milestone || row.officialField;
            const state = row.status ? SCHEDULE_STATUS_LABEL[row.status] : '공식 일정';
            return <div key={row.id} className={styles.line}>
              <div className={styles.name}>
                <strong>{important && '◆ '}{row.title}</strong>
                <small>{range} · {state}</small>
              </div>
              <div className={styles.track} aria-hidden="true" title={row.title + ' · ' + range + ' · ' + state}>
                {axis.ticks.map(tick => <span key={tick.first} style={{ width: tick.width + '%' }} />)}
                <i className={styles.bar} data-state={row.status} data-major={Boolean(important)}
                  style={{ left: position.left + '%', width: position.width + '%' }} />
                {marker && <b style={{ left: marker.left + marker.width / 2 + '%' }} />}
              </div>
            </div>;
          })}
        </div>)}
      </div>
    </div>
  </section>;
}
