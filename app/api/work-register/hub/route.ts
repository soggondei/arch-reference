import { NextRequest, NextResponse } from 'next/server';
import { database, deviceKey, isUuid, json, readPersonalPost, unavailable } from '../../_personal';
import { hubQuery, parseHubResponse } from '@/lib/hub-ledger';

export async function POST(req: NextRequest) {
  const body = await readPersonalPost(req);
  if (body instanceof NextResponse) return body;
  const key = deviceKey(req);
  if (!key || !isUuid(body.id)) return json({ error: '의뢰 열람 권한을 확인하세요.' }, 403);
  const serviceKey = process.env.DATA_GO_KR_SERVICE_KEY?.trim();
  if (!serviceKey) return json({ enabled: false, error: '건축HUB 인증키 미설정' }, body.statusOnly === true ? 200 : 503);
  try {
    const { data, error } = await database().rpc('lv_work_register', {
      p_key: key, p_action: 'get', p_case: body.id, p_args: {},
    });
    if (error || data?.blueprint?.workflow?.kind !== 'use' || data.data?.archived)
      return json({ error: '진행 중인 용도변경 의뢰를 확인하세요.' }, 403);
  } catch { return unavailable(); }
  if (body.statusOnly === true) return json({ enabled: true });
  const query = hubQuery(body);
  if (!query) return json({ error: '필지 코드와 지번, 쪽 번호를 확인하세요.' }, 400);
  try {
    const url = new URL('https://apis.data.go.kr/1613000/BldRgstHubService/' + query.operation);
    url.search = new URLSearchParams({ ...query.params, serviceKey: decodeURIComponent(serviceKey) }).toString();
    const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error();
    const result = parseHubResponse(await response.json());
    if (result.rows.some(row => row.kind !== body.kind)) throw new Error();
    return json(result);
  } catch {
    return json({ error: '건축HUB 조회에 실패했습니다. 서비스 이용 승인과 필지 정보를 확인하세요.' }, 502);
  }
}
