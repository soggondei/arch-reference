'use client';

import { useEffect, useRef, useState } from 'react';
import type { ProjectFile } from '@/lib/project-files';
import { fileRequest, privateBlob } from '@/lib/project-file-client';
import { readGuidelinePdf } from '@/lib/guideline-pdf';
import styles from './ProjectFiles.module.css';

const limit = 36_000;
const metadata = '파일명과 용량만 검토합니다. 이 형식은 내부 내용을 읽을 수 없습니다. 내용 분석에는 PDF 또는 이미지를 사용하세요.';
const disclosure = {
  metadata,
  pdf: '40MB·120쪽 이내 PDF에서 최대 36,000자를 발췌하고, 텍스트가 적은 앞 4쪽까지 이미지로 보냅니다. 도면과 표는 원문을 확인하세요.',
  image: '긴 변이 최대 1,800픽셀인 JPEG 한 장으로 변환합니다. 작은 글자와 치수는 원본을 확인하세요.',
  text: 'UTF-8 텍스트의 앞 36,000자까지 보냅니다. DXF의 도형이나 치수는 계산하지 않습니다.',
};

function modeOf(name: string) {
  if (/\.pdf$/i.test(name)) return 'pdf';
  if (/\.(jpe?g|png|webp)$/i.test(name)) return 'image';
  if (/\.(txt|csv|md|dxf)$/i.test(name)) return 'text';
  return 'metadata';
}

async function ensureCurrent(file: ProjectFile, signal: AbortSignal) {
  signal.throwIfAborted();
  const listing = await fileRequest<{files?: ProjectFile[]}>(file.projectId);
  signal.throwIfAborted();
  if (!listing.files?.some(f => f.projectId === file.projectId && !f.archived && f.id === file.id &&
      f.version === file.version && f.size === file.size && f.name === file.name)) {
    throw new Error('파일 상태 또는 접근 권한이 바뀌었습니다. 목록을 다시 열어 주세요.');
  }
}

async function imageData(blob: Blob) {
  const bitmap = await createImageBitmap(blob).catch(() => { throw new Error('이미지를 열지 못했습니다. JPEG 또는 PNG로 다시 저장하세요.'); });
  const canvas = document.createElement('canvas');
  try {
    const ratio = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('이미지 변환을 지원하는 브라우저에서 다시 시도하세요.');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.88, 0.7, 0.45]) {
      const data = canvas.toDataURL('image/jpeg', quality).split(',')[1];
      if (data && data.length <= 1_500_000) return { images:[data], text:'', coverage:'JPEG 1장 · ' + canvas.width + ' × ' + canvas.height + 'px' };
    }
    throw new Error('이미지가 너무 큽니다. 해상도를 낮춰 다시 시도하세요.');
  } finally { bitmap.close(); canvas.width = canvas.height = 0; }
}

async function prepare(file: ProjectFile, signal: AbortSignal, progress: (step:string) => void) {
  const mode = modeOf(file.name);
  if (mode === 'metadata') return { text:'', images:[], coverage:'' };
  const blob = await privateBlob(file.projectId, file.id, signal);
  signal.throwIfAborted();
  if (blob.size !== file.size) throw new Error('파일 크기가 달라졌습니다. 목록을 다시 열어 주세요.');
  if (mode === 'image') return imageData(blob);
  if (mode === 'text') {
    const bytes = await blob.slice(0, 4 * limit).arrayBuffer();
    const truncated = bytes.byteLength < blob.size;
    let raw = '';
    try { raw = new TextDecoder('utf-8', {fatal:true}).decode(bytes, {stream:truncated}); } catch { /* handled below */ }
    if (!raw.trim() || raw.includes('\0')) throw new Error('UTF-8 텍스트로 읽지 못했습니다. 텍스트 또는 PDF로 변환하세요.');
    const text = raw.slice(0, limit);
    return { text, images:[], coverage:(truncated || raw.length > limit ? '앞부분 발췌 · ' : '텍스트 전체 · ') + text.length + '자' };
  }
  const doc = await readGuidelinePdf(new File([blob],file.name), signal, (n,total) => progress('PDF 읽는 중 · ' + n + '/' + total));
  try {
    const scanned = doc.pages.filter(p => p.text.trim().length < 50);
    const selected = scanned.slice(0, 4);
    const images: string[] = [];
    for (const p of selected) {
      progress('이미지 변환 중 · ' + p.page + '쪽');
      images.push(await doc.render(p.page));
    }
    const readable = doc.pages.filter(p => p.text.trim());
    const total = readable.reduce((sum,p) => sum + p.text.length,0);
    const perPage = total <= limit ? limit : Math.floor(limit / readable.length);
    const text = readable.map(p => '[' + p.page + '쪽]\n' + p.text.slice(0, perPage)).join('\n');
    const coverage = ['PDF 총 ' + doc.pages.length + '쪽', '텍스트 ' + readable.length + '쪽' + (total > limit ? ' 각 앞 ' + perPage + '자까지' : ''),
      images.length && '이미지 순서 ' + selected.map(p => p.page).join(', ') + '쪽',
      scanned.length > images.length && '이미지 제외 ' + (scanned.length - images.length) + '쪽',
      doc.warnings.length && '일부 원문 읽기 제한'].filter(Boolean).join(' · ');
    return { text, images, coverage };
  } finally { doc.close(); }
}

export default function ProjectFileAnalysis({ file, busy, close }: { file: ProjectFile; busy: boolean; close: () => void }) {
  const [question,setQuestion] = useState('');
  const [status,setStatus] = useState('');
  const [answer,setAnswer] = useState('');
  const [coverage,setCoverage] = useState('');
  const [error,setError] = useState('');
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  const mode = modeOf(file.name);

  async function analyze() {
    if (current.current || busy) return;
    const ac = new AbortController();
    current.current = ac;
    const { signal } = ac;
    setStatus('파일 확인 중'); setError(''); setAnswer(''); setCoverage('');
    try {
      const data = await prepare(file, signal, setStatus);
      await ensureCurrent(file, signal);
      setCoverage(data.coverage || '파일명·용량만 검토');
      setStatus('Codex 분석 중…');
      const res = await fetch('/api/project-file-analysis', {
        method:'POST', headers:{'Content-Type':'application/json'}, cache:'no-store', signal,
        body:JSON.stringify({ name:file.name, size:file.size, mode, question, ...data }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || typeof result.analysis !== 'string') throw new Error(result.error || '분석을 마치지 못했습니다. 다시 시도하세요.');
      await ensureCurrent(file, signal);
      setAnswer(result.analysis);
    } catch (e) {
      if (!signal.aborted) setError(e instanceof Error ? e.message : '분석을 완료하지 못했습니다.');
    } finally {
      if (!signal.aborted) setStatus('');
      current.current = null;
    }
  }

  return <section className="mt-3 grid min-w-0 gap-2 rounded-lg bg-teal-50/60 p-3 text-sm leading-relaxed" aria-label="Codex 파일 분석">
    <strong>{mode === 'metadata' ? 'Codex 파일 정보 검토' : 'Codex 요약 및 후속 업무'}</strong>
    <p>{disclosure[mode]}</p>
    <p className="text-xs text-zinc-600">실행하면 파일명·용량, 질문과 위 범위의 자료를 OpenAI 모델로 전송합니다. 서버 설정에 따라 Vercel AI Gateway를 거칠 수 있습니다. 외부 전송이 허용된 자료만 사용하세요. 결과는 이 화면에만 표시됩니다.</p>
    <label>확인할 내용 (선택)
      <textarea disabled={!!status} rows={2} maxLength={500} className="w-full rounded border border-teal-900/20 bg-white p-2 font-normal" value={question}
        onChange={e => setQuestion(e.target.value)} placeholder={mode === 'metadata' ? '파일명에서 버전을 알아볼 수 있나요?' : '설계팀이 먼저 확인할 사항은 무엇인가요?'} />
    </label>
    <div className={styles.buttons}>
      <button type="button" className={styles.primary} disabled={busy || !!status} onClick={() => void analyze()}>OpenAI에 보내 분석</button>
      <button type="button" onClick={() => { current.current?.abort(); close(); }}>{status ? '중단하고 닫기' : '닫기'}</button>
    </div>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {coverage && <small>{coverage}</small>}
    {answer && <div className="whitespace-pre-wrap rounded border border-teal-900/10 bg-white p-3 [overflow-wrap:anywhere]" aria-live="polite">{answer}</div>}
  </section>;
}
