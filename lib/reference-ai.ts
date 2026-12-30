import { NextRequest, NextResponse } from 'next/server';

// The browser may submit an uploaded image or a public reference URL. Never
// download a caller-selected host from our server.
export async function boundedBytes(request: Request | Response, limit: number) {
  if (!request.body || Number(request.headers.get('content-length')) > limit) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, length);
}

function publicImage(value: string) {
  if (value.startsWith('data:')) {
    return /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
  }
  if (value.length > 4096 || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port
    && /\.[a-z]{2,}$/i.test(url.hostname) && !/\.(?:localhost|local|internal)$/i.test(url.hostname)
    && !url.hash && !/[?&](?:token|access_token|signature|x-amz-signature)=/i.test(url.search);
}

export async function referenceInput(req: NextRequest, seoulOnly = false) {
  if (req.headers.get('origin') !== req.nextUrl.origin) {
    return NextResponse.json({ error: 'LV LAB 화면에서 다시 시도해 주세요.' }, { status: 403 });
  }
  if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return NextResponse.json({ error: '요청 형식을 확인해 주세요.' }, { status: 415 });
  }
  const bytes = await boundedBytes(req, seoulOnly ? 4096 : 4_200_000);
  if (!bytes) return NextResponse.json({ error: '입력한 이미지나 제목이 너무 큽니다.' }, { status: 413 });
  let body: { imageUrl?: unknown; title?: unknown } | null;
  try {
    body = JSON.parse(bytes.toString('utf8'));
  } catch {
    return NextResponse.json({ error: '요청 내용을 확인해 주세요.' }, { status: 400 });
  }
  const imageUrl = body?.imageUrl;
  const title = body?.title ?? '';
  if (typeof imageUrl !== 'string' || typeof title !== 'string' || title.length > 300
    || (seoulOnly ? !/^https:\/\/project\.seoul\.go\.kr\/downloadFile\.do\?fileSeq=\d{1,18}$/.test(imageUrl) : !publicImage(imageUrl))) {
    return NextResponse.json({ error: '공개 이미지 주소나 업로드한 파일을 확인해 주세요.' }, { status: 400 });
  }
  return { imageUrl, title };
}
