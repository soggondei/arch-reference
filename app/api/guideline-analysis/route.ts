// An older, cached client may still POST its PDF contents. Do not read, retain
// or forward the body. Refreshing loads the browser-only extractor.
export async function POST() {
  return Response.json(
    { error: '서버 분석은 종료되었습니다. 화면을 새로고침하고 PDF에서 기본 항목을 직접 추출하세요.' },
    { status: 410, headers: { 'Cache-Control': 'no-store' } },
  );
}
