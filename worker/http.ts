export function fromApp(request: Request, origin: string) {
  const source = request.headers.get('Origin');
  return new URL(request.url).origin === origin && (source === origin || (source === null && request.method === 'GET'));
}

export function contentType(request: Request) {
  return request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
}

// Check the stream, not just the declared length: clients can send a chunked body.
export async function readBody(request: Request, limit: number): Promise<Uint8Array | 400 | 413> {
  if (Number(request.headers.get('Content-Length')) > limit) return 413;
  if (!request.body) return 400;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => undefined);
        return 413;
      }
      chunks.push(value);
    }
  } catch {
    return 400;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
