// Pictures from elsewhere on the web, fetched by the server. Loaded straight from their own address they
// would tell that site who is reading: its owner sees the network address of everyone who opens the page.
import type http from 'node:http';
import { pipeline, Transform } from 'node:stream';
import type { openOutside } from './unfurl.ts';

export type OpenOutside = typeof openOutside;
export const MAX_PICTURE_BYTES = 8 * 1024 * 1024;
const DEADLINE_MS = 20_000;
const TYPE = /^image\/(png|apng|jpe?g|gif|webp|avif|bmp|svg\+xml|x-icon|vnd\.microsoft\.icon)\s*(;|$)/i;

export async function servePicture(url: string, req: http.IncomingMessage, res: http.ServerResponse, open: OpenOutside): Promise<void> {
  const no = (): void => {
    res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'private, max-age=60', 'x-content-type-options': 'nosniff' });
    res.end('No picture there.');
  };
  const got = await open(url, 'image/*', DEADLINE_MS).catch(() => null);
  if (!got) return no();
  const from = got.res;
  const type = String(from.headers['content-type'] ?? '');
  const size = Number(from.headers['content-length'] ?? 0);
  if (from.statusCode !== 200 || !TYPE.test(type) || from.headers['content-encoding'] || size > MAX_PICTURE_BYTES || res.destroyed) {
    from.destroy();
    return no();
  }
  res.writeHead(200, {
    'content-type': type,
    ...(size ? { 'content-length': size } : {}),
    'cache-control': 'private, max-age=21600',
    'x-content-type-options': 'nosniff',
    // A drawing can hold a script. Inside a page it never runs; this is for someone who opens it on its own.
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    'cross-origin-resource-policy': 'cross-origin',
    'referrer-policy': 'no-referrer',
  });
  if (req.method === 'HEAD') {
    from.destroy();
    res.end();
    return;
  }
  let sent = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _, done) {
      sent += chunk.length;
      done(sent > MAX_PICTURE_BYTES ? new Error('too big') : null, chunk);
    },
  });
  // Whichever side stops first, the other one stops too.
  pipeline(from, limit, res, () => undefined);
}
