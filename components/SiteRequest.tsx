import { useEffect, useRef, useState } from 'react';
import { checkSheet, type PhotoCell, type PhotoSheet, type SiteFinding } from '@/lib/photo-sheet';
import type { Reference, TaskFeedback } from '@/lib/types';
import type { ProjectFile } from '@/lib/project-files';
import styles from './PhotoSheetEditor.module.css';

type Props = { project: Reference; sheet: PhotoSheet; row: SiteFinding; photos: ProjectFile[]; close: () => void };

// Leave private file references, internal task names, assignees and authors out of the draft.
function quote(value: string) {
  return value.replace(/\s+/g, ' ').replace(/(?:https?:\/\/|www\.)\S+/gi, '[링크 제외]').trim();
}
function photo(cell: PhotoCell) {
  return !cell.fileId ? '미등록' : cell.date || '촬영일 미입력';
}

function draftFor({ project, sheet, row, photos }: Props, review?: TaskFeedback) {
  if (!row.description.trim()) throw new Error('현황 · 지적사항을 먼저 입력해 주세요.');
  // Validate just this finding, so other unfinished rows never enter the letter.
  checkSheet({ ...sheet, rows: [row] }, project.id, photos, project.competitionData?.schedules ?? [], false);
  const location = [quote(row.location), quote(row.part)].filter(Boolean).join(' · ');
  return [
    '현장 보완 요청서 (초안)',
    quote(project.title),
    '',
    '아래 현장 기록을 확인하시고 보완이 필요한 사항과 조치 예정일을 회신해 주시기 바랍니다.',
    '이미 조치한 경우에는 처리 내역과 확인 자료를 보내 주십시오.',
    '',
    '대상  ' + (location || '위치 및 부위 확인 필요'),
    '현황  ' + quote(row.description),
    '조치 기록  ' + (quote(row.action) || '미입력'),
    '확인 상태  조치 완료 여부 미확인',
    '',
    '조치 전 사진  ' + photo(row.before),
    '조치 후 사진  ' + photo(row.after),
    ...(review ? ['', '검토 의견 (' + review.date + ')', '“' + quote(review.body) + '”'] : []),
  ].join('\n');
}

export default function SiteRequest(props: Props) {
  const { project, row, close } = props;
  const modal = useRef<HTMLDialogElement>(null);
  const [reviewId, setReviewId] = useState('');
  const [edit, setEdit] = useState<{ source: string; text: string }>();
  const [confirmed, setConfirmed] = useState('');
  const [saved, setSaved] = useState('');
  const reviews = (project.competitionData?.feedback ?? [])
    .filter(f => row.taskId && (f.taskId === row.taskId || f.followUpTaskId === row.taskId))
    .sort((a, b) => b.date.localeCompare(a.date));
  const review = reviews.find(f => f.id === reviewId);
  let source = '', error = '';
  try {
    if (reviewId && !review) throw new Error('검토 의견이 변경되었습니다. 인용할 의견을 다시 선택하세요.');
    source = draftFor(props, review);
  } catch (e) {
    error = e instanceof Error ? e.message.replace(/^1번 항목 · /, '') : '현장 기록을 확인해 주세요.';
  }
  const text = edit?.text ?? source;
  const stale = edit && edit.source !== source;
  const checked = !!text.trim() && confirmed === text;
  useEffect(() => {
    const node = modal.current!;
    node.showModal();
    return () => node.close();
  }, []);
  function discard() {
    return !edit || text === saved || text === edit.source || window.confirm('저장하지 않은 요청서 수정 내용이 사라집니다. 계속할까요?');
  }
  function reset(id: string) {
    if (!discard()) return;
    setReviewId(id); setEdit(undefined); setConfirmed(''); setSaved('');
  }
  function download() {
    if (!checked || stale || error) return;
    const file = new Blob(['\ufeff', text.replace(/\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = '현장보완요청서_' + String(props.sheet.rows.indexOf(row) + 1).padStart(2, '0') + '.txt';
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    setSaved(text);
  }
  return <dialog ref={modal} aria-label="현장 보완 요청서" onCancel={e => { e.preventDefault(); if (discard()) close(); }}
    className="m-auto max-h-[90dvh] w-[min(92vw,42rem)] rounded-xl bg-white p-4 shadow-xl backdrop:bg-black/40">
    <div className={styles.body}>
      <div className={styles.toolbar}>
        <h3>현장 보완 요청서</h3>
        <button type="button" onClick={() => { if (discard()) close(); }}>닫기</button>
      </div>
      <p className={styles.guide}>입력한 기록을 바탕으로 작성합니다. 사진은 첨부되지 않으며 조치 완료 여부는 현장에서 확인하세요. 초안은 자동 저장되거나 발송되지 않습니다.</p>
      {(reviews.length > 0 || reviewId) && <label>연결 업무의 검토 의견 인용
        <select value={reviewId} onChange={e => reset(e.target.value)}>
          <option value="">인용 안 함</option>
          {reviewId && !review && <option value={reviewId} disabled>다시 선택하세요</option>}
          {reviews.map(f => <option key={f.id} value={f.id}>{f.date} · {quote(f.body).slice(0, 70)}</option>)}
        </select>
      </label>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {stale && <div className={styles.actions}><p role="alert" className={styles.error}>기록이 변경되었습니다.</p>
        <button type="button" onClick={() => reset('')}>새 기록으로 다시 작성</button></div>}
      {(!error || edit) && <>
        <label>요청서 내용<textarea rows={14} value={text} readOnly={!!stale}
          onChange={e => { setEdit({ source, text: e.target.value }); setConfirmed(''); setSaved(''); }}/></label>
        <label style={{ display: 'flex', alignItems: 'center' }}>
          <input style={{ width: 'auto' }} type="checkbox" checked={checked} disabled={!text.trim() || !!stale}
            onChange={e => setConfirmed(e.target.checked ? text : '')}/>
          촬영일과 사실관계, 내부 정보의 공개 범위를 확인했습니다.
        </label>
        <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={!checked || !!stale} onClick={download}>TXT 내려받기</button>
          {saved && saved === text && <span role="status" className={styles.status}>다운로드를 요청했습니다.</span>}
        </div>
      </>}
    </div>
  </dialog>;
}
