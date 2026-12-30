'use client';

import { useState } from 'react';
import { type ScheduleItem, type CompetitionData, SCHEDULE_STATUS_LABEL } from '@/lib/types';
import { patchNotionRegistrationDate, syncNotionSchedule } from '@/lib/notion-schedule-client';
import { getDeadlineDate } from '@/lib/competition-dates';

interface Props {
  projectName: string;
  registrationBusy: boolean;
  competitionData: CompetitionData;
  onUpdate: (schedules: ScheduleItem[]) => Promise<CompetitionData>;
}

function isLinkedRegistration(item: ScheduleItem, cd: CompetitionData) {
  return !!(cd.notionPageId && item.notionPageId && item.isMilestone && !item.startDate &&
    item.category === 'external' && item.taskName === '응모 등록 마감' &&
    item.endDate === getDeadlineDate(cd.registrationDate));
}

export default function ScheduleSection({ projectName, competitionData, registrationBusy, onUpdate }: Props) {
  const schedules = competitionData.schedules ?? [];
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState('');
  const selected = schedules.find(item => item.id === deleteId);
  const registration = schedules.find(item => isLinkedRegistration(item, competitionData));

  async function handleDelete(item: ScheduleItem) {
    const linked = item.notionPageId ? ' 연결된 Notion 일정도 보관 처리됩니다.' : '';
    if (!window.confirm(`‘${item.taskName}’ 일정을 삭제할까요?${linked}`)) return;
    setSyncing(true);
    setSyncMsg(null);
    try {
      await onUpdate(schedules.filter(s => s.id !== item.id));
      setDeleteId('');
      if (item.notionPageId) {
        let archived = false;
        try {
          const response = await fetch('/api/notion-schedule', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ notionPageId: item.notionPageId }),
          });
          archived = response.ok;
        } catch { /* The project change has already been saved. */ }
        if (!archived) {
          setSyncMsg('프로젝트 일정을 삭제했습니다. 연결된 Notion 일정은 직접 확인해 주세요.');
          return;
        }
      }
      setSyncMsg('✓ 일정을 삭제했습니다.');
    } catch {
      setSyncMsg('일정을 삭제하지 못했습니다. 최신 일정을 확인한 후 다시 시도해 주세요.');
    } finally {
      setSyncing(false);
    }
  }

  async function handleNotionSync() {
    setSyncing(true);
    setSyncMsg(null);
    const updatedSchedules: ScheduleItem[] = [];
    let failures = 0;
    let projectSyncFailed = false;
    try {
      for (const item of schedules) {
        try {
          updatedSchedules.push(await syncNotionSchedule(projectName, item));
        } catch {
          updatedSchedules.push(item);
          failures++;
        }
      }
      await onUpdate(updatedSchedules);
      if (competitionData.notionPageId && getDeadlineDate(competitionData.registrationDate)) {
        try {
          await patchNotionRegistrationDate('project', competitionData.notionPageId, competitionData.registrationDate!);
        } catch {
          projectSyncFailed = true;
        }
      }
      const messages = [`${schedules.length - failures}개 일정 동기화`];
      if (failures) messages.push(`${failures}개 일정 실패`);
      if (projectSyncFailed) messages.push('프로젝트 등록 마감일 동기화 실패');
      setSyncMsg(`${failures || projectSyncFailed ? '' : '✓ '}${messages.join(' · ')}`);
    } catch {
      setSyncMsg('동기화 결과를 저장하지 못했습니다. 목록을 새로고침해 확인해 주세요.');
    } finally {
      setSyncing(false);
    }
  }

  async function applyRegistrationDeadline(itemId: string) {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const saved = await onUpdate(schedules);
      const item = saved.schedules?.find(schedule => schedule.id === itemId);
      if (!item || !isLinkedRegistration(item, saved)) {
        setSyncMsg('연결된 등록 마감 일정이 변경되었습니다. 새로고침 후 확인해 주세요.');
        return;
      }
      const [schedule, project] = await Promise.allSettled([
        patchNotionRegistrationDate('schedule', item.notionPageId!, saved.registrationDate!),
        patchNotionRegistrationDate('project', saved.notionPageId!, saved.registrationDate!),
      ]);
      const failed = [];
      if (schedule.status === 'rejected') failed.push('노션 일정');
      if (project.status === 'rejected') failed.push('노션 프로젝트');
      setSyncMsg(failed.length
        ? `앱 마감일 저장 완료 · ${failed.join(', ')} 반영 실패. 등록 마감 반영을 다시 눌러 주세요.`
        : '✓ 등록 마감 반영 완료 · 앱, 노션 일정, 노션 프로젝트');
    } catch {
      setSyncMsg('마감일을 저장하지 못했습니다. 새로고침 후 다시 시도해 주세요.');
    } finally {
      setSyncing(false);
    }
  }

  const syncedCount = schedules.filter(s => s.notionPageId).length;
  if (!schedules.length && !syncing && !syncMsg) return null;

  return (
    <details className="rounded-xl border border-zinc-200 bg-white text-xs text-zinc-700">
      <summary className="cursor-pointer px-4 py-3 font-semibold hover:text-zinc-950">
        Notion 동기화 및 일정 삭제
        <span className="ml-2 font-normal text-zinc-500">연결 {syncedCount} / {schedules.length}</span>
      </summary>
      <fieldset disabled={syncing || registrationBusy || !schedules.length} className="min-w-0 border-t border-zinc-100 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void handleNotionSync()}
            className="rounded-md border border-zinc-300 px-3 py-2.5 font-medium hover:bg-zinc-50 disabled:opacity-50">
            Notion 동기화
          </button>
          {registration && (
            <button type="button" onClick={() => void applyRegistrationDeadline(registration.id)}
              className="rounded-md border border-zinc-300 px-3 py-2.5 font-medium hover:bg-zinc-50 disabled:opacity-50">
              등록 마감 반영 · {registration.endDate}
            </button>
          )}
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1">
            삭제할 일정
            <select className="mt-1 block w-full rounded-md border border-zinc-300 bg-white px-2 py-2 text-sm"
              value={deleteId} onChange={e => setDeleteId(e.target.value)}>
              <option value="">일정 선택</option>
              {[...schedules].sort((a, b) => a.endDate.localeCompare(b.endDate)).map(item => (
                <option key={item.id} value={item.id}>
                  {item.endDate} · {item.taskName} · {SCHEDULE_STATUS_LABEL[item.status]}{item.notionPageId ? ' · Notion' : ''}
                </option>
              ))}
            </select>
          </label>
          <button type="button" disabled={!selected} onClick={() => selected && void handleDelete(selected)}
            className="rounded-md border border-zinc-200 px-3 py-2.5 text-red-700 hover:bg-red-50 disabled:opacity-50">
            일정 삭제
          </button>
        </div>
      </fieldset>
      {(syncing || syncMsg) && (
        <p role="status" className={`px-4 pb-3 ${syncing ? 'text-zinc-600' : syncMsg?.startsWith('✓') ? 'text-teal-700' : 'text-red-700'}`}>
          {syncing ? '처리 중…' : syncMsg}
        </p>
      )}
    </details>
  );
}
