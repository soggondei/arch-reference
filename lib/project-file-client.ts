import type { ProjectFileKind, ProjectFileStage } from './project-files';

export async function fileRequest<T>(projectId: string, body?: Record<string, unknown>): Promise<T> {
  const response = body
    ? await fetch('/api/project-files', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, projectId }) })
    : await fetch('/api/project-files?projectId=' + encodeURIComponent(projectId), { cache: 'no-store' });
  const data = await response.json();
  if (!body && (response.status === 401 || response.status === 403)) return { connected: false } as T;
  if (!response.ok) throw new Error(data.error || '프로젝트 파일 요청을 완료하지 못했습니다.');
  return data;
}

type Upload = {
  id: string; file: File; stage: ProjectFileStage; kind: ProjectFileKind; taskId: string | null;
};

export async function sendProjectFile(projectId: string, { id, file, stage, kind, taskId }: Upload) {
  const prep = await fileRequest<{ uploadUrl?: string; ready?: boolean; uploaded?: boolean }>(projectId, {
    action: 'prepare', id, name: file.name, size: file.size, stage, taskId, kind,
  });
  if (prep.ready || prep.uploaded) return;
  if (!prep.uploadUrl) throw new Error('업로드 주소를 받지 못했습니다.');
  const form = new FormData();
  form.append('cacheControl', '0'); form.append('', file);
  const sent = await fetch(prep.uploadUrl, { method: 'PUT', credentials: 'omit',
    headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! }, body: form });
  if (!sent.ok) throw new Error(file.name + ' 전송을 완료하지 못했습니다. 다시 시도해 주세요.');
}

// Request a new, short-lived URL for each read. Only the file ID is kept in the draft.
export async function privateBlob(projectId: string, id: string, signal?: AbortSignal) {
  for (let i = 0; i < 2; i++) {
    signal?.throwIfAborted();
    const { url } = await fileRequest<{ url?: string }>(projectId, { action: 'download', id });
    if (!url) break;
    const response = await fetch(url, { signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (response.ok) return response.blob();
    if (![400, 401, 403].includes(response.status)) break;
  }
  throw new Error('파일을 열 수 없습니다. 연결 상태와 접근 권한을 확인해 주세요.');
}
