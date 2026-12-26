// On Cloudflare Pages the UI and the Relay server are separate hosts. The files in functions/ are the only paths
// passed on to the server (the same list as the rewrites in vercel.json), so sign-in stays on the app's own address.
// The WebSocket goes straight to the server (VITE_WS_URL).
const SERVER = 'https://relay-server-m7b5.onrender.com';

export function toServer({ request, env }: { request: Request; env: { RELAY_SERVER_URL?: string } }): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  const passed = new Request(new URL(pathname + search, env.RELAY_SERVER_URL || SERVER), request);
  // The server counts sign-in tries per caller by the first address here. Always overwritten, never taken from the
  // request, or anyone could pretend to be someone new each time.
  passed.headers.set('x-forwarded-for', request.headers.get('cf-connecting-ip') ?? '');
  // Redirects (provider sign-in, confirmation links) are for the browser to follow.
  return fetch(passed, { redirect: 'manual' });
}
