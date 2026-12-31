import { useEffect, useRef, useState } from 'react';
import type { Reference } from '@/lib/types';
import type { ProjectFile } from '@/lib/project-files';
import { fileRequest, privateBlob, sendProjectFile } from '@/lib/project-file-client';
import { checkSheet, fileBase, isSheet, isSitePhoto, localDay, MAX_SHEET_BYTES, newFinding, newSheet,
  photoSlots, readSheet, sheetExtension, type PhotoCell, type PhotoSheet, type PhotoSlot, type SiteFinding } from '@/lib/photo-sheet';
import { printPhotos, toPhoto, type PhotoImage } from '@/lib/photo-render';
import { blockedField, photoDraft, selectedSuggestions, sortFindings, suggestionFields, suggestionLabels,
  type PhotoDraft, type SuggestedField } from '@/lib/photo-suggestions';
import { SCHEDULE_STATUS_LABEL } from '@/lib/types';
import { projectHref } from '@/lib/workspace-navigation';
import SiteRequest from './SiteRequest';
import styles from './PhotoSheetEditor.module.css';

type Props = {
  project: Reference; files: ProjectFile[]; maxBytes: number; fileBusy: boolean;
  syncFiles: (files: ProjectFile[]) => void; start: () => boolean; finish: () => void;
};
const fileLabel = (f: ProjectFile) => f.name + ' · ' + localDay(Date.parse(f.createdAt));
const message = (e: unknown) => e instanceof Error ? e.message : '사진 처리 중 문제가 발생했습니다. 다시 시도해 주세요.';

function Preview({ projectId, id }: {projectId: string; id: string}) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const request = new AbortController();
    let local = '';
    void privateBlob(projectId, id, request.signal).then(blob => toPhoto(blob, 520)).then(photo => {
      if (request.signal.aborted) return;
      local = URL.createObjectURL(photo.blob);
      setUrl(local);
    }).catch(e => { if (!request.signal.aborted) setError(message(e)); });
    return () => { request.abort(); if (local) URL.revokeObjectURL(local); };
  }, [id, projectId]);
  if (error) return <span className={styles.error}>{error}</span>;
  if (!url) return <span>사진을 읽는 중…</span>;
  // eslint-disable-next-line @next/next/no-img-element -- Private, short-lived browser blob
  return <img alt="선택한 현장 사진" src={url}/>;
}

function PhotoPicker({ projectId, files, cell, phase, onChange, upload }: {
  projectId: string; files: ProjectFile[]; cell: PhotoCell; phase: PhotoSlot;
  onChange: (value: PhotoCell) => void; upload: (file: File, camera: boolean) => void;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  const missing = cell.fileId && !files.some(f => f.id === cell.fileId);
  const heading = phase === 'before' ? '현황 · 조치 전' : '조치 후';
  function choose(input: HTMLInputElement, capture: boolean) {
    const file = input.files?.[0];
    input.value = '';
    if (file) upload(file, capture);
  }
  return <div className={styles.picker}>
    <div className={styles.toolbar}><strong>{heading}</strong><div className={styles.actions}>
      <input type="file" ref={camera} hidden accept="image/*" capture="environment" onChange={e => choose(e.target, true)}/>
      <input type="file" ref={album} hidden accept="image/*" onChange={e => choose(e.target, false)}/>
      <button type="button" aria-label={heading + ' 촬영'} onClick={() => camera.current?.click()}>촬영</button>
      <button type="button" aria-label={heading + ' 사진 추가'} onClick={() => album.current?.click()}>사진 추가</button>
    </div></div>
    <div className={styles.preview}>{missing ? <span className={styles.error}>사진을 찾지 못했습니다. 보관함을 확인하거나 다시 선택해 주세요.</span>
      : cell.fileId ? <Preview key={cell.fileId} projectId={projectId} id={cell.fileId}/>
      : <span>{phase === 'before' ? '첫 사진을 선택하세요' : '미조치 시 비워 두세요'}</span>}</div>
    <label>프로젝트 사진<select aria-label={heading + ' 프로젝트 사진'} value={cell.fileId}
      onChange={e => onChange({fileId:e.target.value, date:''})}>
      <option value="">선택 안 함</option>{missing && <option value={cell.fileId}>사용할 수 없는 사진</option>}
      {files.map(f => <option key={f.id} value={f.id}>{fileLabel(f)}</option>)}
    </select></label>
    <label>촬영일<input type="date" aria-label={heading + ' 촬영일'} disabled={!cell.fileId} value={cell.date}
      onChange={e => onChange({...cell,date:e.target.value})}/></label>
  </div>;
}

function PhotoAnalysis({row, file, busy, inspect, apply}: {
  row: SiteFinding; file?: ProjectFile; busy: boolean;
  inspect: (file: ProjectFile, signal: AbortSignal) => Promise<PhotoDraft>;
  apply: (values: Partial<PhotoDraft['values']>) => void;
}) {
  const request = useRef<AbortController | null>(null);
  const [reading, setReading] = useState(false);
  const [draft, setDraft] = useState<PhotoDraft>();
  const [checked, setChecked] = useState<SuggestedField[]>([]);
  const [error, setError] = useState('');
  useEffect(() => () => request.current?.abort(), []);

  async function analyze() {
    if (!file || busy || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError(''); setReading(true);
    try {
      const result = await inspect(file, controller.signal);
      if (!controller.signal.aborted) setDraft(result);
    } catch (e) {
      if (!controller.signal.aborted) setError(message(e));
    } finally {
      request.current = null;
      setReading(false);
    }
  }
  function dismiss() { setChecked([]); setDraft(undefined); }
  const patch = draft && selectedSuggestions(row, draft, checked);
  const count = patch ? Object.keys(patch).length : 0;
  return <section aria-label="현장사진 분석" className={styles.review}>
    {!draft && <div className={styles.scan}>
      {reading ? <div className={styles.actions}>
        <span role="status">현황 사진 분석 중…</span>
        <button type="button" onClick={() => request.current?.abort()}>분석 취소</button>
      </div> : <button type="button" disabled={!file || busy} onClick={() => void analyze()}>PC Codex 사진 분석</button>}
      <p className={styles.guide}>{!file ? '현황 · 조치 전 사진을 선택하세요.' :
        '분석을 누르면 이 현황 사진 한 장을 축소해 PC Codex를 통해 OpenAI로 보냅니다. ChatGPT 구독 한도를 사용합니다. 얼굴·차량번호 등 민감한 정보는 먼저 가려 주세요.'}</p>
    </div>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {draft && <>
      <div className={styles.toolbar}>
        <strong role="status">현장 기록 초안{draft.trade && ' · ' + draft.trade}</strong>
        <button type="button" onClick={dismiss}>초안 닫기</button>
      </div>
      <p className={styles.guide}>사진과 대조한 항목만 선택하세요. 빈칸에만 반영합니다. 하자 여부와 보완 방법은 현장에서 확인하세요.</p>
      {suggestionFields.map(key => {
        const reason = blockedField(row, draft, key);
        return <label key={key} className={styles.suggestion}>
          <input type="checkbox" disabled={!!reason} checked={!reason && checked.includes(key)}
            onChange={e => setChecked(e.target.checked ? [...checked,key] : checked.filter(k=>k!==key))}/>
          <span>{suggestionLabels[key]}{reason && <small>{reason}</small>}</span>
          <span>{draft.values[key] || '사진만으로 확인하기 어렵습니다.'}</span>
        </label>;
      })}
      {draft.uncertain && <p className={styles.uncertain}>추가 확인 · {draft.uncertain}</p>}
      <div className={styles.actions}>
        <button type="button" disabled={!count} className={styles.primary}
          onClick={() => { if (patch && count) { apply(patch); dismiss(); } }}>선택한 {count}개 반영</button>
        <small>초안은 사진대지에 반영한 뒤 새 판으로 저장하세요.</small>
      </div>
    </>}
  </section>;
}

export default function PhotoSheetEditor({project, files, maxBytes, fileBusy, syncFiles, start, finish}: Props) {
  const projectId = project.id;
  const tasks = project.competitionData?.schedules ?? [];
  const [sheet, setSheet] = useState<PhotoSheet>(() => newSheet(projectId));
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState('');
  const [requestId, setRequestId] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [edition, setEdition] = useState(0);
  const finding = sheet.rows.find(row => row.id === requestId);
  const [dirty, setDirty] = useState(false);
  const [progress, setProgress] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const drafts = files.filter(f => isSheet(f, projectId));
  const photos = files.filter(f => isSitePhoto(f, projectId));
  const available = new Map(photos.map(f => [f.id, f]));
  const linked = new Map(tasks.map(t => [t.id, t]));
  const unpaired = sheet.rows.filter(row => available.has(row.before.fileId) && !available.has(row.after.fileId)).length;
  const pending = sheet.rows.filter(row => {
    const status = linked.get(row.taskId)?.status;
    return status === 'planned' || status === 'in-progress';
  }).length;

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!dirty) return;
    const guard = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);

  function update(value: PhotoSheet) {
    setSheet(value); setDirty(true); setError(''); setNotice('');
  }
  function patch(id: string, values: Partial<SiteFinding>) {
    update({ ...sheet, rows: sheet.rows.map(row => row.id === id ? {...row,...values} : row) });
  }
  function move(index: number, delta: number) {
    const rows = sheet.rows.slice();
    const [row] = rows.splice(index, 1);
    rows.splice(index + delta, 0, row);
    update({...sheet, rows});
  }
  function discard() {
    return !dirty || window.confirm('저장하지 않은 사진대지 내용이 사라집니다. 계속할까요?');
  }
  async function run(label: string, work: (signal: AbortSignal) => Promise<void>) {
    if (active.current || !start()) return;
    const controller = new AbortController();
    active.current = controller;
    setProgress(label); setError(''); setNotice('');
    try { await work(controller.signal); }
    catch (e) { if (!controller.signal.aborted) setError(message(e)); }
    finally { active.current = null; setProgress(''); finish(); }
  }
  async function refresh(signal: AbortSignal) {
    const listing = await fileRequest<{files?: ProjectFile[]}>(projectId);
    signal.throwIfAborted();
    if (!Array.isArray(listing.files)) throw new Error('연결된 기기에서만 사진대지를 열 수 있습니다.');
    syncFiles(listing.files);
    return listing.files;
  }
  async function inspect(file: ProjectFile, signal: AbortSignal) {
    setAnalyzing(true);
    try {
      const fresh = await fileRequest<{files?:ProjectFile[]}>(projectId);
      signal.throwIfAborted();
      if (!fresh.files?.some(f => f.id === file.id && f.version === file.version && isSitePhoto(f, projectId)))
        throw new Error('현재 프로젝트의 사진이 변경되었거나 사용할 수 없습니다. 파일 목록을 확인해 주세요.');
      const image = await privateBlob(projectId, file.id, signal);
      const { inspectPhoto } = await import('@/lib/visual-client');
      signal.throwIfAborted();
      return photoDraft(file.id, await inspectPhoto(image, signal));
    } finally {
      setAnalyzing(false);
    }
  }
  async function store(file: File, kind: 'image' | 'document', taskId: string | null, signal: AbortSignal) {
    if (file.size < 1 || file.size > maxBytes) throw new Error('프로젝트 파일 업로드 용량을 확인해 주세요.');
    const id = crypto.randomUUID();
    signal.throwIfAborted();
    await sendProjectFile(projectId, { id, file, kind, taskId, stage: 'process' });
    await fileRequest(projectId, {action:'finish', id});
    const fresh = await refresh(signal);
    if (!fresh.some(f => f.id === id)) throw new Error('저장 결과를 확인할 수 없습니다. 파일 목록을 새로 고쳐 주세요.');
    return id;
  }
  function upload(row: SiteFinding, phase: PhotoSlot, file: File, camera: boolean) {
    void run('사진을 프로젝트 파일에 저장 중…', async signal => {
      if (file.size > maxBytes) throw new Error('사진이 파일당 허용 용량을 초과했습니다.');
      const jpeg = await toPhoto(file, 2400);
      const today = localDay(Date.now());
      const recent = file.lastModified > 0 && file.lastModified <= Date.now() ? localDay(file.lastModified) : '';
      const date = camera ? today : recent;
      const name = ['현장', date || today, phase === 'before' ? '현황' : '조치후', crypto.randomUUID().slice(0, 6)].join('_') + '.jpg';
      const fileId = await store(new File([jpeg.blob], name, { type: 'image/jpeg' }), 'image', row.taskId || null, signal);
      patch(row.id, { [phase]: { fileId, date } });
      setNotice('비공개 프로젝트 파일에 사진을 저장했습니다. ' +
        (camera ? '촬영일을 확인해 주세요.' : '파일 수정일을 제안했습니다. 실제 촬영일로 확인·수정하세요.'));
    });
  }
  function loadDraft() {
    if (!selected || !discard()) return;
    void run('저장한 사진대지를 여는 중…', async signal => {
      const fresh = await refresh(signal);
      if (!fresh.some(f => f.id === selected && isSheet(f, projectId))) throw new Error('선택한 사진대지를 찾을 수 없습니다.');
      const blob = await privateBlob(projectId, selected, signal);
      if (blob.size > MAX_SHEET_BYTES) throw new Error('사진대지 파일 크기를 확인해 주세요.');
      const content = await blob.text();
      signal.throwIfAborted();
      let json: unknown;
      try { json = JSON.parse(content); } catch { throw new Error('사진대지 파일을 읽을 수 없습니다.'); }
      setSheet(readSheet(json, projectId)); setDirty(false); setNotice('저장한 사진대지를 열었습니다.');
      setEdition(n=>n+1);
    });
  }
  function saveDraft() {
    void run('사진대지를 저장하는 중…', async signal => {
      const fresh = await refresh(signal);
      const value = checkSheet(sheet, projectId, fresh, tasks, false);
      const stamp = new Date(Date.now() + 9 * 3600000).toISOString().slice(0,19).replace('T','_').replaceAll(':','');
      const file = new File([JSON.stringify(value)], fileBase(value.title) + '_' + stamp + sheetExtension, {type:'application/json'});
      if (file.size > MAX_SHEET_BYTES) throw new Error('사진대지 내용이 많습니다. 여러 건으로 나눠 주세요.');
      const id = await store(file, 'document', null, signal);
      setSelected(id); setDirty(false); setNotice('프로젝트 파일에 새 판으로 저장했습니다. 기존 판은 유지됩니다.');
    });
  }
  function output(kind: 'print' | 'word' | 'hwpx') {
    void run('출력할 사진을 확인하는 중…', async signal => {
      const fresh = await refresh(signal);
      const value = checkSheet(sheet, projectId, fresh, tasks, true);
      const ids = value.rows.flatMap(row => photoSlots.map(slot => row[slot].fileId)).filter(Boolean);
      const images = new Map<string,PhotoImage>();
      for (const id of ids) {
        setProgress('출력 사진 준비 중 · ' + (images.size + 1) + ' / ' + ids.length);
        images.set(id, await toPhoto(await privateBlob(projectId, id, signal)));
      }
      signal.throwIfAborted();
      const data = {sheet:value, projectTitle:project.title, images};
      if (kind === 'print') {
        await printPhotos(data);
        setNotice('인쇄 화면에서 PDF로 저장할 수 있습니다.');
      } else {
        const format = kind === 'hwpx' ? '한글(HWPX)' : 'Word';
        setProgress(format + ' 문서를 만드는 중…');
        const generate = kind === 'hwpx'
          ? (await import('@/lib/photo-hwpx')).photoHwpx
          : (await import('@/lib/photo-docx')).photoDocument;
        const doc = await generate(data);
        signal.throwIfAborted();
        const url = URL.createObjectURL(doc);
        const a = document.createElement('a');
        a.href = url; a.download = fileBase(value.title) + (kind === 'hwpx' ? '.hwpx' : '.docx');
        document.body.appendChild(a); a.click(); a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
        setNotice(format + ' 문서를 만들었습니다. 제출 전 사진과 쪽 나눔을 확인하세요.');
      }
    });
  }

  return <section className={styles.editor} aria-label="현장사진대지">
    <div className={styles.toolbar}>
      <div><h3>현장사진대지 · 보완 요청서</h3><small>비공개 · 사진 {photos.length}장 · 저장본 {drafts.length}개 · PC Codex 사진 분석{dirty ? ' · 변경사항 미저장' : ''}</small></div>
      <button type="button" className={styles.primary} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? '접기' : dirty ? '이어서 작성' : '사진대지 작성·열기'}
      </button>
    </div>
    {open && <fieldset className={styles.body} disabled={fileBusy}>
      <div className={styles.library}>
        <label>사진대지 저장본<select value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">{drafts.length ? '열려는 판을 선택하세요' : '저장된 사진대지가 없습니다'}</option>
          {drafts.map(f => <option key={f.id} value={f.id}>{f.name.slice(0, -sheetExtension.length)}</option>)}
        </select></label>
        <button type="button" disabled={!drafts.some(f => f.id === selected)} onClick={loadDraft}>열기</button>
        <button type="button" onClick={() => {
          if (!discard()) return;
          setSheet(newSheet(projectId)); setDirty(false); setSelected(''); setNotice(''); setError('');
        }}>새로 작성</button>
      </div>
      <div className={styles.fields}>
        <label>사진대지 제목<input maxLength={60} value={sheet.title} onChange={e => update({...sheet,title:e.target.value})}/></label>
        <label>작성자<input maxLength={30} value={sheet.author} placeholder="선택 입력" onChange={e => update({...sheet,author:e.target.value})}/></label>
      </div>
      <p className={styles.guide}>새 사진은 선택 즉시 위치정보를 제거한 JPG로 프로젝트 파일에 저장됩니다. 원본을 보존하려면 아래 파일 업로드를 이용하세요. 촬영일은 직접 확인해 주세요.</p>
      {sheet.rows.length>1 && <div className={styles.toolbar}>
        <small>전체 {sheet.rows.length}건 · 조치 후 사진 대기 {unpaired}건 · 연결 업무 진행 전·진행 중 {pending}건</small>
        <button type="button" onClick={() => update({...sheet, rows:sortFindings(sheet.rows)})}>위치·공종순 정렬</button>
      </div>}
      {sheet.rows.map((row, i) => {
        const task = linked.get(row.taskId);
        const before = available.get(row.before.fileId);
        return <fieldset key={row.id} className={styles.card} aria-label={'사진대지 ' + (i + 1) + '번 항목'}>
          <div className={styles.toolbar}><strong>현장 기록 {String(i+1).padStart(2,'0')}</strong>
            <div className={styles.actions}>
              <button type="button" disabled={i===0} onClick={() => move(i,-1)}>위로</button>
              <button type="button" disabled={i===sheet.rows.length-1} onClick={() => move(i,1)}>아래로</button>
              <button type="button" disabled={sheet.rows.length===1} onClick={() => {
                if (window.confirm('이 항목을 사진대지에서 제외할까요? 프로젝트 사진 파일은 유지됩니다.'))
                  update({...sheet,rows:sheet.rows.filter(r=>r.id!==row.id)});
              }}>항목 제외</button>
            </div></div>
          <div className={styles.fields}>
            <label>위치 · 층<input value={row.location} maxLength={50} placeholder="예) 2층 서측" onChange={e => patch(row.id,{location:e.target.value})}/></label>
            <label>부위 · 공종<input value={row.part} maxLength={40} placeholder="예) 창호 하부" onChange={e => patch(row.id,{part:e.target.value})}/></label>
          </div>
          <div className={styles.fields}>{photoSlots.map(phase => <PhotoPicker key={phase} phase={phase} projectId={projectId} files={photos}
            cell={row[phase]} onChange={cell=>patch(row.id,{[phase]:cell})}
            upload={(file,camera) => upload(row,phase,file,camera)}/>)}</div>
          <PhotoAnalysis key={JSON.stringify([edition,row.before.fileId,before?.version])} row={row}
            file={before} busy={analyzing} inspect={inspect} apply={values=>patch(row.id,values)}/>
          <div className={styles.fields}>
            <label>현황 · 지적사항<textarea rows={2} maxLength={160} value={row.description}
              placeholder="예) 창틀 하부 실란트 누락" onChange={e => patch(row.id,{description:e.target.value})}/></label>
            <label>조치 내용<textarea rows={2} maxLength={160} value={row.action}
              placeholder="예) 보완 후 재점검 예정" onChange={e => patch(row.id,{action:e.target.value})}/></label>
          </div>
          <label>보완 업무 연결 · 내부용<select value={row.taskId} onChange={e=>patch(row.id,{taskId:e.target.value})}>
            <option value="">연결 안 함</option>
            {row.taskId && !task && <option value={row.taskId}>이전 업무 · 다시 선택하세요</option>}
            {tasks.map(t => <option value={t.id} key={t.id}>{t.taskName} · {t.endDate}</option>)}
          </select></label>
          {task && <a target="_blank" rel="noopener noreferrer" href={projectHref(projectId,'schedule',row.taskId)}>
            연결 업무 열기 · {SCHEDULE_STATUS_LABEL[task.status]} ↗</a>}
          <div className={styles.actions}>
            <button type="button" className={styles.primary} onClick={() => setRequestId(row.id)}>보완 요청서 작성</button>
            <small>이 기록만 사용 · 검토 후 TXT 저장</small>
          </div>
        </fieldset>;
      })}
      <button type="button" className={styles.add} onClick={() => update({...sheet,rows:[...sheet.rows,newFinding()]})}>＋ 현장 기록 추가</button>
      <p className={styles.guide}>저장하면 수정 가능한 새 판이 만들어집니다. 다른 화면으로 이동하기 전에 저장하세요. 출력물에는 프로젝트명·작성자·기록과 사진이 포함되므로 공개 범위를 확인하세요.</p>
      <div className={styles.actions}>
        <button type="button" className={styles.primary} onClick={saveDraft}>새 판 저장</button>
        <button type="button" onClick={() => output('print')}>인쇄 · PDF 저장</button>
        <button type="button" onClick={() => output('hwpx')}>한글(HWPX) 다운로드</button>
        <button type="button" onClick={() => output('word')}>Word 다운로드</button>
      </div>
    </fieldset>}
    {finding && <SiteRequest project={project} sheet={sheet} row={finding} photos={photos} close={() => setRequestId('')}/>}
    {(progress || notice) && <p role="status" className={styles.status}>{progress || notice}</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </section>;
}
