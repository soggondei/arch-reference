import { useEffect, useState } from 'react';
import { applies, dayKorea, workStates, type WorkCase } from '@/lib/work-register';
import { appendHubRows, hubCheckKey, hubKinds, maxLedgerBytes, parseHubFile, type HubResult } from '@/lib/hub-ledger';
import styles from './HubLookup.module.css';
import SiteLookup from './SiteLookup';

type Props = {
  item: WorkCase;
  busy: boolean;
  onCheck: (args: Record<string, unknown>) => void;
};

async function request(args: Record<string, unknown>) {
  const response = await fetch('/api/work-register/hub', {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!response.headers.get('content-type')?.includes('application/json'))
    throw new Error('대장 조회에 연결할 수 없습니다.');
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || '대장 조회에 실패했습니다.');
  return value;
}

export default function HubLookup({ item, busy, onCheck }: Props) {
  const [open, setOpen] = useState(false);
  const [remote, setRemote] = useState('직접 조회 설정 확인 중');
  const [result, setResult] = useState<HubResult>();
  const [source, setSource] = useState('');
  const [group, setGroup] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const id = item.id;
  const archived = item.data.archived;

  useEffect(() => {
    if (!open || archived) return;
    let current = true;
    request({ id, statusOnly: true }).then(r => {
      if (current) setRemote(r.enabled ? '' : '직접 조회 비활성 · 서버 인증키 미설정');
    }).catch(() => { if (current) setRemote('직접 조회 연결 불가'); });
    return () => { current = false; };
  }, [open, id, archived]);

  async function load(label: string, get: () => Promise<HubResult>) {
    setResult(undefined);
    setSelected([]);
    setGroup('');
    setError('');
    setLoading(true);
    try {
      const data = await get();
      setSource(label);
      setResult(data);
      if (new Set(data.rows.map(r => r.group)).size === 1) setGroup(data.rows[0].group);
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }

  const groups = new Map(result?.rows.map(row => [row.group, row]));
  const current = groups.get(group);
  const key = current && hubCheckKey(current.kind);
  const target = item.blueprint.checks.find(c => c.id === key && applies(c, item.blueprint, item.data.details));
  const existing = key ? item.data.checks[key] : undefined;
  const chosen = result?.rows.filter((row, i) => row.group === group && selected.includes(i)) || [];
  const blocked = busy || loading;
  const canAppend = !blocked && !archived && !!target && !!chosen.length;

  function append() {
    if (!canAppend || !target || !result) return;
    try {
      const sourceNote = source + ' ' + result.page + '쪽 · ' + chosen.length + '행 발췌';
      const note = appendHubRows(existing?.note || '', chosen, sourceNote, dayKorea());
      setError('');
      onCheck({ key: target.id, status: existing?.status || workStates(item.blueprint)[0],
        date: existing?.date || '', note });
    } catch (e) { setError((e as Error).message); }
  }
  return <details className={styles.hub} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>대지·건축물대장 조회 및 근거 가져오기</summary>
    {open&&!archived&&<SiteLookup initial={item.data.address} disabled={blocked} addNote={value=>{
      const key=hubCheckKey('층별개요');
      const current=item.data.checks[key];
      const prior=current?.note||'';
      if(!item.blueprint.checks.some(c=>c.id===key&&applies(c,item.blueprint,item.data.details))){
        setError('현재 의뢰의 층별 대조 항목이 없습니다. 조회표를 내려받으세요.');return;
      }
      const block=value.replace(/\r/g,'');
      const note=[prior,block].filter(Boolean).join('\n\n');
      if(prior.includes(block)){setError('이미 같은 조회표가 있습니다.');return;}
      if(note.length>2000){setError('기존 메모와 합쳐 2,000자를 넘습니다. 조회표를 내려받으세요.');return;}
      if(!window.confirm('조회한 필지와 대상 건물을 확인했나요? 저장한 층별 대조 메모 뒤에 조회표를 추가합니다. 작성 중인 메모는 먼저 저장하세요.'))return;
      setError('');
      onCheck({key,status:current?.status||workStates(item.blueprint)[0],date:current?.date||'',note});
    }}/>}
    <h3>건축HUB 파일 및 상세 조회</h3>
    <p><a href="https://www.data.go.kr/data/15134735/openapi.do" target="_blank" rel="noreferrer">국토교통부 건축HUB</a>의 표제부·층별개요·오수정화시설 응답 파일을 선택하세요. 원본은 이 기기에서만 읽고 선택한 행만 메모에 저장합니다.</p>
    <div className={styles.controls}>
      <label>JSON 또는 XML · 최대 2MB
        <input type="file" accept=".json,.xml" disabled={blocked} onChange={e => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (!file) return;
          void load('건축HUB 파일', async () => {
            if (file.size > maxLedgerBytes) throw new Error('2MB 이하 파일을 선택하세요.');
            return parseHubFile(await file.text());
          });
        }}/>
      </label>
      {result && <button type="button" disabled={blocked} onClick={() => {
        setResult(undefined); setSelected([]); setGroup(''); setError('');
      }}>자료 닫기</button>}
    </div>
    {archived || remote ? <p>{archived ? '보관 의뢰는 직접 조회와 메모 저장을 지원하지 않습니다.' : remote}</p> :
      <details><summary>필지 코드로 직접 조회</summary>
        <p>직접 조회 시 입력한 필지 정보만 건축HUB에 전송합니다. 부번이 없으면 0을 입력하세요.</p>
        <form className={styles.controls} onSubmit={e => {
          e.preventDefault();
          const fields = Object.fromEntries(new FormData(e.currentTarget));
          void load('건축HUB 조회', () => request({ ...fields, id }));
        }}>
          <label>구분<select name="kind">{hubKinds.map(k => <option key={k}>{k}</option>)}</select></label>
          <label>대지 구분<select name="platGbCd"><option value="0">일반</option><option value="1">산</option><option value="2">블록</option></select></label>
          {[['sigunguCd', '시군구 코드', 5], ['bjdongCd', '법정동 코드', 5],
            ['bun', '본번', 4], ['ji', '부번', 4], ['pageNo', '쪽', 3]].map(([name, label, length]) =>
            <label key={name}>{label}<input required name={String(name)} inputMode="numeric" maxLength={Number(length)}
              pattern={length === 5 ? '[0-9]{5}' : '[0-9]+'} defaultValue={name === 'pageNo' ? '1' : ''}/></label>)}
          <button type="submit" disabled={blocked}>대장 조회</button>
        </form>
      </details>}
    {loading && <p role="status">자료를 확인하고 있습니다.</p>}
    {error && <p role="alert">{error}</p>}
    {result && <div className={styles.result}>
      <p role="status">{source} · {result.page}쪽 · {result.rows.length}행 / 전체 {result.total}행
        {result.rows.length < result.total && ' · 일부 자료입니다. 다른 쪽도 대조하세요.'}
        {!result.total && ' · 대장 자료가 없습니다.'}</p>
      {groups.size > 0 && <>
        <label>대장·동 선택<select value={group} onChange={e => {
          setGroup(e.target.value); setSelected([]); setError('');
        }}>
          <option value="">선택하세요</option>
          {[...groups].map(([value, row]) => <option key={value} value={value}>{row.kind} · {row.location}</option>)}
        </select></label>
        {current && <>
          <p>{current.location} · 의뢰 소재지와 동을 대조한 뒤 저장할 행만 선택하세요.</p>
          <div className={styles.rows}>{result.rows.map((row, i) => row.group === group &&
            <label key={i}><input type="checkbox" checked={selected.includes(i)} disabled={blocked}
              onChange={e => setSelected(e.target.checked ? [...selected, i] : selected.filter(n => n !== i))}/>
              {row.content}</label>)}</div>
          {target && !archived && <>
            <p>‘{target.name}’에 덧붙입니다. 수기 작성 중인 메모는 먼저 저장하세요. 기존 상태와 확인일은 유지됩니다.</p>
            <button type="button" onClick={append} disabled={!canAppend}>선택한 {chosen.length}행을 근거 메모에 저장</button>
          </>}
        </>}
      </>}
    </div>}
  </details>;
}
