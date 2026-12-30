'use client';

import { useEffect, useRef, useState } from 'react';
import {
  blankInputs, evaluateSubmission, extension, formatsOf, planError,
  type Candidate, type CheckRow, type SubmissionPlan, type SubmissionRule,
} from '@/lib/submission-check';
import { inspectSubmissionPdf } from '@/lib/submission-pdf';
import { unpackSubmissionZip } from '@/lib/submission-zip';
import s from './SubmissionWorkspace.module.css';

type Scenario = { title: string; extraPage?: boolean; omit?: string; portrait?: string };
type Result = { title: string; count: number; rows: CheckRow[] };
const labels = { ok: '확인', issue: '보완', unknown: '미확인' };

function sampleName(rule: SubmissionRule) {
  const stem = rule.title.trim().replace(/[\\/:*?"<>|]/g, '_');
  return rule.filename.trim() || stem + '.' + formatsOf(rule.formats)[0];
}

async function jpeg() {
  const canvas = document.createElement('canvas');
  canvas.width = 120;
  canvas.height = 80;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('시험 이미지를 만들 수 없습니다.');
  ctx.fillStyle = '#0e655c';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'white';
  ctx.fillText('TEST', 46, 43);
  const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg'));
  if (image?.type !== 'image/jpeg') throw new Error('시험 JPG를 만들 수 없습니다.');
  return image;
}

async function runTrial(plan: SubmissionPlan, target: SubmissionRule, signal: AbortSignal, checkZipLimit: boolean) {
  const names = plan.rules.map(sampleName);
  if (new Set(names.map(name => name.normalize('NFC').toLowerCase())).size !== names.length) {
    throw new Error('시험 파일명이 겹칩니다. 제출물 이름이나 지정 파일명을 구분해 주세요.');
  }
  const { PDFDocument, PageSizes } = await import('pdf-lib');
  const { BlobReader, BlobWriter, ZipWriter } = await import('@zip.js/zip.js/lib/zip-core-native.js');
  const image = plan.rules.find(rule => extension(sampleName(rule)) !== 'pdf');
  const sheet = plan.rules.find(rule => rule.a3Landscape && extension(sampleName(rule)) === 'pdf');
  const limit = Number(target.maxPages);
  const scenarios: Scenario[] = [
    { title: target.title + ' ' + limit + '쪽 · 제한과 동일' },
    { title: target.title + ' ' + (limit + 1) + '쪽 · 1쪽 초과 시험', extraPage: true },
  ];
  if (image) scenarios.push({ title: image.title + ' · JPG 누락 시험', omit: image.id });
  if (sheet) scenarios.push({ title: sheet.title + ' · 첫 쪽 A3 세로 시험', portrait: sheet.id });

  const sampleImage = image ? await jpeg() : null;
  const results: Result[] = [];
  let sizeTrial: Result | undefined;
  for (const scenario of scenarios) {
    const writer = new ZipWriter(new BlobWriter('application/zip'), { level: 0, useWebWorkers: false });
    for (const rule of plan.rules) {
      signal.throwIfAborted();
      if (scenario.omit === rule.id) continue;
      const name = sampleName(rule);
      if (sampleImage && extension(name) !== 'pdf') {
        await writer.add(name, new BlobReader(sampleImage));
        continue;
      }
      const pdf = await PDFDocument.create();
      const pages = rule === target ? limit + Number(!!scenario.extraPage) : 1;
      const [short, long] = PageSizes.A3;
      for (let i = 0; i < pages; i++) {
        const portrait = scenario.portrait === rule.id && i === 0;
        pdf.addPage(portrait ? [short, long] : [long, short]).drawText('TEST ' + (i + 1), { x: 40, y: 40 });
      }
      const blob = new Blob([Uint8Array.from(await pdf.save())], { type: 'application/pdf' });
      await writer.add(name, new BlobReader(blob));
    }
    const zip = new File([await writer.close()], 'ZX-00000.zip', { type: 'application/zip' });
    const files = await unpackSubmissionZip(zip);
    const candidates: Candidate[] = [];
    for (const file of files) {
      signal.throwIfAborted();
      const info = extension(file.name) === 'pdf' ? await inspectSubmissionPdf(file) : {};
      candidates.push({ id: String(candidates.length), name: file.name, size: file.size, ...info });
    }
    const rows = evaluateSubmission(plan, candidates, blankInputs(), { name: zip.name, size: zip.size });
    results.push({ title: scenario.title, count: files.length, rows });
    if (checkZipLimit && plan.archive && plan.archive.maxMB > 0 && scenario === scenarios[0]) {
      // Reuse the baseline files. Only the archive byte count is simulated.
      const { maxMB } = plan.archive;
      sizeTrial = {
        title: 'ZIP ' + maxMB + 'MB + 1바이트 · 용량 모의 시험',
        count: files.length,
        rows: evaluateSubmission(plan, candidates, blankInputs(), { name: zip.name, size: maxMB * 1_000_000 + 1 }),
      };
    }
  }
  if (sizeTrial) results.push(sizeTrial);
  return results;
}

export default function SubmissionTrial({ plan, checkZipLimit = false }: { plan: SubmissionPlan; checkZipLimit?: boolean }) {
  const eligible = plan.rules.every(rule => formatsOf(rule.formats).every(f => ['pdf', 'jpg', 'jpeg'].includes(f)));
  const target = plan.rules.filter(r => Number(r.maxPages) > 0 && Number(r.maxPages) <= 30 && formatsOf(r.formats).includes('pdf'))
    .sort((a, b) => Number(b.maxPages) - Number(a.maxPages))[0];
  if (!eligible || !target) return null;
  // A rule change invalidates all previous trial results, including a run in progress.
  return <TrialPanel key={JSON.stringify([plan, checkZipLimit])} plan={plan} target={target} checkZipLimit={checkZipLimit} />;
}

function TrialPanel({ plan, target, checkZipLimit }: { plan: SubmissionPlan; target: SubmissionRule; checkZipLimit: boolean }) {
  const [results, setResults] = useState<Result[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const invalid = planError(plan);

  async function check() {
    if (active.current || invalid) return;
    const controller = new AbortController();
    active.current = controller;
    setResults([]); setBusy(true); setError('');
    try {
      const next = await runTrial(plan, target, controller.signal, checkZipLimit);
      if (!controller.signal.aborted) setResults(next);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '시험 파일을 점검하지 못했습니다.');
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <details className={s.more}>
    <summary>점검 기준 시험</summary>
    <p>현재 기준에 맞춰 이 기기에서 시험용 ZIP을 만듭니다. 실제 제출 파일은 사용하지 않으며 시험 결과는 저장하거나 공유하지 않습니다.</p>
    <button type="button" onClick={check} disabled={busy || !!invalid}>시험 파일로 점검</button>
    {invalid && <p>{invalid}</p>}
    {busy && <p role="status">시험 ZIP을 풀고 파일별로 점검하고 있습니다.</p>}
    {error && <p role="alert" className={s.error}>{error}</p>}
    {results.length > 0 && <div className={s.stack}>
      <p role="status">시험 {results.length}건 완료 · 실제 제출 전에 직접 확인할 항목은 미확인으로 남습니다.</p>
      {results.map(({ title, count, rows }) => <div className={s.result} key={title}>
        <div className={s.row}><strong>{title}</strong><span>ZIP 안의 파일 {count}개</span></div>
        <p>{rows.filter(r => r.status === 'issue').length}건 보완 · {rows.filter(r => r.status === 'unknown').length}건 미확인</p>
        {rows.filter(r => r.status === 'issue').map(row => <strong key={row.key}>{row.title} · {row.detail}</strong>)}
        <details className={s.more}>
          <summary>항목별 시험 결과</summary>
          {rows.map(row => <div key={row.key}>
            <div className={s.row}><strong>{row.title}</strong><span className={s.tag} data-status={row.status}>{labels[row.status]}</span></div>
            <p>{row.file?.name && row.file.name + ' · '}{row.detail}</p>
            {row.rule?.manual && <p>직접 확인 · {row.rule.manual}</p>}
          </div>)}
        </details>
      </div>)}
    </div>}
  </details>;
}
