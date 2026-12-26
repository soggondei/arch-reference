import {
  applies, documentStates, facilityGroupGuidance, journey, occupancyApprovalGuidance,
  serialLabel, workStates, type Definition, type WorkCase,
} from './work-register';

export type ReviewOptions = {
  site?: boolean;
  notes?: boolean;
  history?: boolean;
};
export const reviewKind = '절차·법규 검토';
export const reviewTitle = '용도변경 검토표';
export const comparisonChecks = [
  { id: 'use-check-item0', title: '층별 대장 대조', hint: '대장 발급일, 동·층, 승인 용도와 면적, 현장과 다른 점' },
  { id: 'use-check-comfort', title: '정화시설·위생·설비', hint: '기존 형식과 용량·단위, 변경 후 필요량, 산정 근거와 협의 결과' },
];

// Build a separate printable model. Never pass the case, client, contact, attachment
// names or temporary download links through to the print document.
export function buildUseReview(item: WorkCase, options: ReviewOptions = {}) {
  const { data, blueprint: b } = item;
  const details = data.details ?? {};
  const flow = b.workflow;
  if (flow?.kind !== 'use') throw new Error('용도변경 의뢰를 선택하세요.');

  const active = flow.fields.filter(f => applies(f, b, details));
  const read = (key: string) => active.some(f => f.key === key) ? details[key]?.trim() || '' : '';
  const area = read('area');
  const areaValid = /^\d{1,9}(?:\.\d{1,4})?$/.test(area) && Number(area) > 0;
  const missing = active.filter(f => f.key === 'area' ? !areaValid : !read(f.key)).map(f => f.label);
  const advisory = [
    facilityGroupGuidance(details),
    areaValid ? occupancyApprovalGuidance(details) : '',
  ].filter(Boolean);

  function rows(kind: 'checks' | 'docs') {
    const isDoc = kind === 'docs';
    const initial = (isDoc ? documentStates : workStates(b))[0];
    return b[kind].filter(v => applies(v, b, details)).map((v: Definition) => {
      const record = data[kind][v.id];
      const status = record?.status || initial;
      const note = record?.note?.trim() || '';
      const files = isDoc ? item.files.filter(f => f.doc === v.id && !f.archived).length : 0;
      let attention = '';
      if (status === '해당 없음') {
        if (!note) attention = '제외 근거 확인';
      } else if (isDoc) {
        if (status === '검토 완료') {
          if (!files && !note) attention = '첨부 또는 보관처 확인';
        } else if (status === '보완 요청') attention = '보완 대기';
        else if (status === '수합' || files) attention = '검토 대기';
        else attention = '수합 대기';
      } else if (status !== '확인 완료') {
        attention = status === '보완 필요' ? '보완 필요' : '검토 대기';
      }
      return {
        name: v.name, date: record?.date || '', status, files, attention,
        note: options.notes ? note : '',
      };
    });
  }

  const checks = rows('checks');
  const docs = rows('docs');
  return {
    serial: serialLabel(item.serial), revision: item.revision, archived: data.archived, stage: data.stage,
    title: options.site ? data.title : '', address: options.site ? data.address : '',
    fromUse: read('fromUse'), toUse: read('toUse'),
    fromGroup: read('fromGroup'), toGroup: read('toGroup'),
    area: areaValid ? area + ' ㎡' : '', major: read('major'),
    procedure: read('procedure'), approval: active.some(f => f.key === 'approval') ? read('approval') : null,
    basis: options.notes ? read('basis') : '',
    missing, advisory, checks, docs,
    openChecks: checks.filter(v => v.attention).length, openDocs: docs.filter(v => v.attention).length,
    // Only the current path determines the checklist. History spans path changes.
    events: options.history ? item.events.map(({ date, kind, reference, body }) => ({ date, kind, reference, body })) : [],
  };
}

export type ReviewSheet = ReturnType<typeof buildUseReview>;

export function reviewEntry(item: WorkCase, reviewer: string, date: string, note: string, id: string) {
  if (item.data.archived || !journey(item.blueprint, item.data.details).events.includes(reviewKind))
    throw new Error('현재 의뢰에는 검토 이력을 저장할 수 없습니다.');
  if (!reviewer.trim()) throw new Error('검토자를 입력하세요.');
  const sheet = buildUseReview(item);
  const summary = [
    [sheet.fromUse || '미입력', sheet.toUse || '미입력'].join(' → '),
    [sheet.fromGroup || '미입력', sheet.toGroup || '미입력'].join(' → '),
    [sheet.area || '면적 미확인', sheet.procedure || '절차 미정', sheet.major && '대수선 ' + sheet.major,
      sheet.approval && '사용승인 ' + sheet.approval].filter(Boolean).join(' · '),
    '입력 확인 ' + sheet.missing.length + '건 · 검토 중인 항목 ' + sheet.openChecks + '건 · 확인할 도서 ' + sheet.openDocs + '건',
    note.trim(),
  ].filter(Boolean).join('\n');
  return {
    id, date, kind: reviewKind, reference: reviewTitle + ' · R' + item.revision,
    party: '사무소 검토 · ' + reviewer.trim(), body: summary,
  };
}
