/**
 * A device or service answered with more than the caller is willing to hold.
 * Carries a 502 so a route that lets it propagate answers Bad Gateway.
 */
export class ResponseTooLarge extends Error {
  readonly statusCode = 502;
  constructor(maxBytes: number) {
    super(`Response is larger than ${maxBytes} bytes`);
    this.name = 'ResponseTooLarge';
  }
}

/**
 * The whole body of `response`, refused once it passes `maxBytes`. The stream
 * is cancelled at that point, so a peer that never stops sending costs at most
 * `maxBytes` of memory.
 */
export async function readBodyWithin(
  response: Response,
  maxBytes: number,
): Promise<Buffer> {
  const declared = Number(response.headers.get('content-length'));
  if (declared > maxBytes) {
    await response.body?.cancel();
    throw new ResponseTooLarge(maxBytes);
  }
  if (!response.body) return Buffer.alloc(0);

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new ResponseTooLarge(maxBytes);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
