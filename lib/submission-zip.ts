import type { FileEntry } from '@zip.js/zip.js/lib/zip-core-native.js';

const maxFile = 50 * 1024 * 1024;
const maxTotal = 100 * 1024 * 1024;
const maxEntries = 100;
class ArchiveError extends Error {}
const invalidPath = 'ZIP 안에 사용할 수 없는 경로나 파일명이 있습니다.';
const duplicate = 'ZIP 안에 이름이 같은 파일이 있습니다. 폴더가 달라도 파일명은 서로 다르게 지정하세요.';
const nested = 'ZIP 안의 압축 파일은 풀어서 제출물만 넣어 주세요.';
const excess = '압축을 푼 파일은 각각 50MB, 전체 100MB까지 점검할 수 있습니다.';

function safePath(filename: string, directory: boolean) {
  const path = (directory ? filename.replace(/\/$/, '') : filename).normalize('NFC');
  if (!path || path.length > 4096 || /[\\:*?"<>|\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufffd]/u.test(path)) {
    throw new ArchiveError(invalidPath);
  }
  const parts = path.split('/');
  for (const part of parts) {
    if (!part || part.endsWith('.') || part !== part.trim() || [...part].length > 240 ||
        [...part].some(c => c.charCodeAt(0) < 32) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)) {
      throw new ArchiveError(invalidPath);
    }
  }
  return parts;
}

/** The submission checker compares basenames. Do not write paths or files to disk. */
export async function unpackSubmissionZip(file: File): Promise<File[]> {
  if (!file.size) throw new ArchiveError('빈 ZIP 파일입니다.');
  if (file.size > maxFile) throw new ArchiveError('ZIP 파일은 50MB까지 열 수 있습니다.');

  // This build uses the browser codec or its bundled JS fallback, without a remote worker or WASM.
  const { BlobReader, ZipReader, ERR_UNSAFE_FILENAME } = await import('@zip.js/zip.js/lib/zip-core-native.js');
  const reader = new ZipReader(new BlobReader(file), {
    strictness: 'strict', checkOverlappingEntry: true, checkCrc32: true, useWebWorkers: false,
    // zip.js detects unflagged UTF-8 too. Decode only the remaining legacy filenames as Windows Korean.
    decodeText(bytes, encoding, type) {
      if (type !== 'filename') return;
      try {
        return new TextDecoder(/^utf-?8$/i.test(encoding) ? 'utf-8' : 'euc-kr', { fatal: true }).decode(bytes);
      } catch { throw new ArchiveError('ZIP 파일명을 읽지 못했습니다. UTF-8로 다시 압축하세요.'); }
    },
  });
  try {
    const entries: { entry: FileEntry; name: string }[] = [];
    const paths = new Map<string, boolean>(), names = new Set<string>();
    let count = 0, declared = 0;
    // Validate the whole directory before decompressing the first file.
    for await (const entry of reader.getEntriesGenerator()) {
      if (++count > maxEntries) throw new ArchiveError('폴더를 포함해 ZIP 항목을 100개 이하로 줄여 주세요.');
      if (entry.encrypted) throw new ArchiveError('암호가 설정된 ZIP은 점검할 수 없습니다. 암호를 해제하세요.');
      if (entry.symlink || entry.diskNumberStart !== 0) throw new ArchiveError('링크 또는 분할 ZIP은 지원하지 않습니다.');
      const parts = safePath(entry.filename, entry.directory);
      const path = parts.join('/').toLowerCase();
      if (paths.has(path)) throw new ArchiveError(duplicate);
      for (const [existing, directory] of paths) {
        if ((!directory && path.startsWith(existing + '/')) || (!entry.directory && existing.startsWith(path + '/'))) {
          throw new ArchiveError(invalidPath);
        }
      }
      paths.set(path, entry.directory);
      if (entry.directory) {
        if (entry.uncompressedSize !== 0) throw new ArchiveError(invalidPath);
        continue;
      }
      const name = parts[parts.length - 1];
      if (names.has(name.toLowerCase())) throw new ArchiveError(duplicate);
      names.add(name.toLowerCase());
      if (/\.zip$/i.test(name)) throw new ArchiveError(nested);
      const size = entry.uncompressedSize;
      declared += size;
      if (!Number.isSafeInteger(size) || size < 0 || size > maxFile || declared > maxTotal) throw new ArchiveError(excess);
      entries.push({ entry, name });
    }
    if (!entries.length) throw new ArchiveError('ZIP 안에 점검할 파일이 없습니다.');

    const output: File[] = [];
    let total = 0;
    for (const { entry, name } of entries) {
      let size = 0;
      const parts: BlobPart[] = [];
      await entry.getData(new WritableStream<Uint8Array>({
        write(chunk) {
          size += chunk.byteLength;
          total += chunk.byteLength;
          if (size > maxFile || total > maxTotal || size > entry.uncompressedSize) throw new ArchiveError(excess);
          parts.push(new Uint8Array(chunk));
        },
      }));
      if (size !== entry.uncompressedSize) throw new ArchiveError('압축 해제한 크기가 ZIP 정보와 다릅니다.');
      const type = /\.pdf$/i.test(name) ? 'application/pdf' : 'application/octet-stream';
      const item = new File(parts, name, { type });
      // Office and HWPX documents are ZIP containers themselves. Never recurse into them.
      if (!/\.(?:docx|xlsx|pptx|hwpx|odt|ods|odp)$/i.test(name)) {
        const magic = new DataView(await item.slice(0, 4).arrayBuffer());
        if (magic.byteLength === 4 && [0x04034b50, 0x06054b50, 0x08074b50].includes(magic.getUint32(0, true))) {
          throw new ArchiveError(nested);
        }
      }
      output.push(item);
    }
    return output;
  } catch (error) {
    if (error instanceof ArchiveError) throw error;
    if (error instanceof Error && error.message === ERR_UNSAFE_FILENAME) throw new ArchiveError(invalidPath);
    throw new ArchiveError('ZIP 구조나 파일이 손상되었거나 지원하지 않는 형식입니다. 원본을 다시 압축하세요.');
  } finally {
    await reader.close();
  }
}
