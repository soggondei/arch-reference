import { useRef, useState, type ReactNode } from 'react';
import { applies, dayKorea, journey, workStates, type WorkCase } from '@/lib/work-register';
import {
  buildUseReview, comparisonChecks, reviewEntry, reviewKind, reviewTitle, type ReviewSheet,
} from '@/lib/use-review';
import styles from './UseReview.module.css';

type Save = (args: Record<string, unknown>) => void;
type Props = {
  item: WorkCase;
  busy: boolean;
  onOpen: (part: string) => void;
  onRecord: Save;
  onCheck: Save;
  children?: ReactNode;
};

// Print just the preview in an empty, local document. The register, its URL,
// form inputs, evidence editor and any lookup widget stay out of the print tree.
function printSheet(preview: HTMLElement) {
  const frame = document.createElement('iframe');
  frame.title = reviewTitle + ' 인쇄';
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-2000px;top:0;width:794px;height:1123px;border:0';
  document.body.appendChild(frame);
  const cleanup = () => frame.remove();
  try {
    const page = frame.contentDocument;
    const view = frame.contentWindow;
    if (!page || !view) throw new Error();
    page.documentElement.lang = 'ko';
    page.title = reviewTitle;
    const css = page.createElement('style');
    css.textContent = [
      '@page{size:A4 portrait;margin:13mm}',
      'body{margin:0;font:10pt/1.45 "Malgun Gothic","Apple SD Gothic Neo",sans-serif;color:#182c21;overflow-wrap:anywhere}',
      'h2{font-size:17pt;margin:0 0 4pt}h3{font-size:11pt;margin:11pt 0 3pt;break-after:avoid}',
      'p{margin:3pt 0;white-space:pre-wrap}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:9pt}',
      'th,td{border:1px solid #9baea0;padding:4pt 5pt;text-align:left;vertical-align:top;white-space:pre-wrap}',
      'thead{display:table-header-group}tr{break-inside:avoid}small{display:block}ul{padding-left:15pt;margin:4pt 0}',
    ].join('');
    page.head.appendChild(css);
    page.body.appendChild(page.importNode(preview, true));
    view.addEventListener('afterprint', cleanup, { once: true });
    window.setTimeout(cleanup, 180000);
    view.print();
  } catch {
    cleanup();
    throw new Error('인쇄 화면을 열지 못했습니다. 브라우저의 인쇄 지원 여부를 확인하세요.');
  }
}

function ReviewRows({ rows, docs, notes }: { rows: ReviewSheet['checks']; docs?: boolean; notes: boolean }) {
  return <table>
    <thead><tr><th>{docs ? '자료명' : '항목'}</th><th>상태 · 확인일</th>{docs && <th>첨부</th>}
      <th>남은 확인{notes && ' · 근거 메모'}</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.name}>
      <th scope="row">{row.name}</th>
      <td>{row.status}<small>{row.date}</small></td>
      {docs && <td>{row.files}건</td>}
      <td>{row.attention && <strong className={styles.pending}>{row.attention}</strong>}
        {row.note && <p>{row.note}</p>}{!row.attention && !row.note && '—'}</td>
    </tr>)}</tbody>
  </table>;
}

function EvidenceEditors({ item, busy, onCheck }: Pick<Props, 'item' | 'busy' | 'onCheck'>) {
  const { blueprint, data } = item;
  const states = workStates(blueprint);
  return <div className={styles.compare}>
    {comparisonChecks.map(({ id, title, hint }) => {
      const definition = blueprint.checks.find(v => v.id === id && applies(v, blueprint, data.details));
      if (!definition) return null;
      const record = data.checks[id];
      const options = record?.status && !states.includes(record.status) ? [...states, record.status] : states;
      return <details key={id}>
        <summary>{title} <small>{record?.status || states[0]}</small></summary>
        <p>{hint}</p>
        <form key={JSON.stringify(record)} onSubmit={e => {
          e.preventDefault();
          const values = Object.fromEntries(new FormData(e.currentTarget));
          onCheck({ ...values, key: id });
        }}>
          <label>기존 검토 항목 · {definition.name}
            <textarea name="note" maxLength={2000} defaultValue={record?.note} readOnly={data.archived} />
          </label>
          <div className={styles.tools}>
            <label>검토 상태<select name="status" defaultValue={record?.status || states[0]} disabled={data.archived}>
              {options.map(s => <option key={s}>{s}</option>)}
            </select></label>
            <label>확인일<input type="date" name="date" defaultValue={record?.date || ''} readOnly={data.archived}/></label>
            {!data.archived && <button disabled={busy}>{title} 저장</button>}
          </div>
        </form>
      </details>;
    })}
  </div>;
}

export default function UseReview({ item, busy, onOpen, onCheck, onRecord, children }: Props) {
  const [site, setSite] = useState(false);
  const [notes, setNotes] = useState(false);
  const [history, setHistory] = useState(false);
  const [reviewer, setReviewer] = useState('');
  const [date, setDate] = useState(dayKorea);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const preview = useRef<HTMLDivElement>(null);
  const sheet = buildUseReview(item, { site, notes, history });
  const labels = item.blueprint.workflow!.labels;
  const canRecord = !sheet.archived && journey(item.blueprint, item.data.details).events.includes(reviewKind);
  const pastReview = item.events.find(e => e.kind === reviewKind && e.reference?.startsWith(reviewTitle + ' · R'));
  const pending = sheet.missing.length + sheet.openChecks + sheet.openDocs;
  const print = () => {
    setError('');
    try { if (preview.current) printSheet(preview.current); }
    catch (e) { setError((e as Error).message); }
  };

  return <section className={styles.review} aria-label={reviewTitle}>
    <div className={styles.controls}>
      <h2>저장한 자료 확인</h2>
      <p>아래에서 수정할 항목을 열 수 있습니다. 저장한 내용만 검토표에 반영됩니다.</p>
      <div className={styles.links}>
        {[
          ['기본정보', '기본정보', sheet.missing.length],
          ['검토 항목', labels.checks, sheet.openChecks],
          ['필요서류', labels.docs, sheet.openDocs],
          ['진행 이력', labels.history, item.events.length],
        ].map(([key, name, count]) => <button type="button" key={key} disabled={busy} onClick={() => onOpen(String(key))}>
          {name}<b>{key === '진행 이력' ? count + '건' : '확인 필요 ' + count}</b>
        </button>)}
      </div>
      {children}
      <EvidenceEditors item={item} busy={busy} onCheck={onCheck}/>
      <p>각 메모를 저장하면 기존 용도·법규 검토 항목도 함께 변경됩니다. 대장 원문과 현장 조건을 대조하세요.</p>
      {!!item.blueprint.workflow?.links.length && <div className="flow-links">
        {item.blueprint.workflow.links.map(l => <a key={l.url} href={l.url} target="_blank" rel="noreferrer">{l.name}</a>)}
      </div>}
    </div>

    <div className={styles.controls}>
      <h2>검토 기록 및 출력 설정</h2>
      <form onSubmit={e => {
        e.preventDefault();
        if (!canRecord || busy) return;
        setError('');
        try { onRecord(reviewEntry(item, reviewer, date, note, crypto.randomUUID())); }
        catch (e) { setError((e as Error).message); }
      }}>
        <div className={styles.tools}>
          <label>검토자<input value={reviewer} onChange={e => setReviewer(e.target.value)} maxLength={70} required placeholder="성명 입력"/></label>
          <label>검토일<input type="date" value={date} max={dayKorea()} required onChange={e => setDate(e.target.value)}/></label>
          <label className={styles.wide}>검토 의견<input value={note} maxLength={1000} onChange={e => setNote(e.target.value)} placeholder="보완할 사항 또는 결론"/></label>
          {canRecord && <button type="submit" disabled={busy}>처리 이력에 저장</button>}
        </div>
      </form>
      {pastReview && <p role="status">최근 기록　{pastReview.date} · {pastReview.party} · {pastReview.reference}</p>}
      <p>{canRecord ? '저장하면 검토자·검토일·의견과 현재 판의 요약이 이력에 추가됩니다. ' : ''}인쇄한 PDF는 절차별 도서의 ‘전후 용도·시설군·면적 검토표’에 첨부할 수 있습니다.</p>
      <div className={styles.printOptions}>
        <strong>출력에 추가</strong>
        <label><input type="checkbox" checked={site} onChange={e => setSite(e.target.checked)}/> 의뢰명·소재지</label>
        <label><input type="checkbox" checked={notes} onChange={e => setNotes(e.target.checked)}/> 판단 근거·항목 메모</label>
        <label><input type="checkbox" checked={history} onChange={e => setHistory(e.target.checked)}/> 전체 처리 이력</label>
        <button type="button" className="primary" onClick={print} disabled={busy}>검토표 인쇄 / PDF 저장</button>
      </div>
      <p>아래 미리보기만 출력합니다. 의뢰인·연락처 입력란과 첨부 파일명은 제외됩니다. 직접 입력한 내용에 개인정보가 있는지 확인하세요.</p>
      {error && <p role="alert">{error}</p>}
    </div>

    <div ref={preview} className={styles.sheet}>
      <h2>{reviewTitle} · 검토 초안</h2>
      <p>LV LAB　{sheet.serial} · R{sheet.revision}　{sheet.archived && '보관 · '}{sheet.stage}　{date || '검토일 미정'}　검토자 {reviewer.trim() || '미입력'}</p>
      {site && <p>{[sheet.title, sheet.address].filter(Boolean).join('　/　')}</p>}
      <h3>01　변경 전후</h3>
      <table>
        <thead><tr><th>구분</th><th>기존 승인 내용</th><th>변경 계획</th></tr></thead>
        <tbody>
          <tr><th scope="row">세부 용도</th><td>{sheet.fromUse || '미입력'}</td><td>{sheet.toUse || '미입력'}</td></tr>
          <tr><th scope="row">시설군</th><td>{sheet.fromGroup || '미입력'}</td><td>{sheet.toGroup || '미입력'}</td></tr>
        </tbody>
      </table>
      <p><b>변경 부분 바닥면적</b>　{sheet.area || '확인 필요'}　 /　<b>대수선</b>　{sheet.major || '미정'}</p>
      <p><b>선택한 절차</b>　{sheet.procedure || '미정'}{sheet.approval !== null && <>　 /　<b>사용승인</b>　{sheet.approval || '미정'}</>}</p>
      {sheet.basis && <p><b>판단 근거·회신</b>　{sheet.basis}</p>}
      {!!sheet.advisory.length && <div className={styles.advice}>
        <b>입력값에 따른 1차 안내</b>
        {sheet.advisory.map(line => <p key={line}>{line}</p>)}
      </div>}
      {!!sheet.missing.length && <p><strong className={styles.pending}>입력 확인</strong>　{sheet.missing.join(' · ')}</p>}
      <h3>02　{labels.checks} · 확인 필요 {sheet.openChecks}건</h3>
      <ReviewRows rows={sheet.checks} notes={notes}/>
      <h3>03　{labels.docs} · 확인 필요 {sheet.openDocs}건</h3>
      <ReviewRows rows={sheet.docs} docs notes={notes}/>
      {history && <>
        <h3>04　전체 처리 이력 · 이전 경로 포함</h3>
        {sheet.events.length ? <table><thead><tr><th>일자 · 종류</th><th>문서번호 · 기록</th></tr></thead>
          <tbody>{sheet.events.map((event, i) => <tr key={i}>
            <th scope="row">{event.date}<small>{event.kind}</small></th>
            <td>{event.reference && <b>{event.reference}</b>}<p>{event.body}</p></td>
          </tr>)}</tbody>
        </table> : <p>저장한 이력이 없습니다.</p>}
      </>}
      {note.trim() && <p><b>검토 의견</b>　{note.trim()}</p>}
      <p>확인 필요 {pending}건 · 현재 업무 경로의 기록을 기준으로 집계했습니다. 최종 판단 전 세부 용도, 건축법 제19조·시행령 제14조, 적용 조례와 관할청 회신을 확인하세요.</p>
    </div>
  </section>;
}
