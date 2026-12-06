// For tests: a real server in its own process with throwaway data, browser tabs that talk to it, and a small
// stand-in for Supabase so the hosted setup (rows, files, sign-in tokens) can be tried without an account.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SignJWT } from 'jose';
import { WebSocket } from 'ws';
import type { ServerEvent, Snapshot } from '../src/types.ts';

export type Ev = ServerEvent & Record<string, any>;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const freePort = () => new Promise<number>((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address() as net.AddressInfo;
    s.close(() => resolve(port));
  });
});

export interface Served { port: number; data: string; stop: () => Promise<void>; restart: () => Promise<void> }

export async function serve(env: Record<string, string> = {}): Promise<Served> {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-test-'));
  const port = await freePort();
  const start = async () => {
    const child = spawn(process.execPath, [path.join(root, 'server/index.ts')], {
      env: { ...process.env, PORT: String(port), DATA_DIR: data, NODE_ENV: 'development', SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', SUPABASE_JWT_SECRET: '', SUPABASE_JWKS_URL: '', RELAY_EMAIL_PROVIDER: '', RELAY_OWNER_EMAIL: '', ...env },
      stdio: process.env.RELAY_TEST_LOG ? 'inherit' : 'ignore',
    });
    for (let i = 0; i < 150; i++) {
      if (await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok, () => false)) return child;
      await sleep(100);
    }
    child.kill('SIGKILL');
    throw new Error('the server did not start');
  };
  let child = await start();
  const kill = async () => {
    child.kill('SIGKILL');
    await sleep(200);
  };
  return {
    port,
    data,
    stop: async () => {
      await kill();
      fs.rmSync(data, { recursive: true, force: true });
    },
    restart: async () => {
      await kill();
      child = await start();
    },
  };
}

// One browser tab. `ask` sends an event and returns everything that came back in the next moment.
export const tabsOf = (port: () => number) => class Tab {
  ev: Ev[] = [];
  ws = new WebSocket(`ws://127.0.0.1:${port()}/ws`);
  closed = new Promise<number>((r) => this.ws.on('close', (code) => r(code)));
  static async open(): Promise<Tab> {
    const t = new Tab();
    t.ws.on('message', (m) => t.ev.push(JSON.parse(String(m))));
    t.ws.on('error', () => undefined);
    await new Promise((r) => t.ws.on('open', r));
    return t;
  }
  // `who` is a name for local dev sign-in, or a whole token.
  static async join(who: string, workspace?: string): Promise<Tab> {
    const t = await Tab.open();
    await t.ask({ t: 'auth', token: who.includes('.') ? who : `${who}:${who}`, workspace });
    return t;
  }
  send(ev: unknown): void {
    this.ws.send(JSON.stringify(ev));
  }
  async ask(ev: unknown, ms = 120): Promise<Ev[]> {
    const from = this.ev.length;
    this.send(ev);
    await sleep(ms);
    return this.ev.slice(from);
  }
  last(type: string): Ev | undefined {
    return this.ev.filter((e) => e.t === type).at(-1);
  }
  get snap(): Snapshot {
    return this.last('init')!.snapshot;
  }
};

export const JWT_SECRET = 'a-secret-for-tests-that-is-long-enough';
export const tokenFor = (id: string, seconds = 3600): Promise<string> =>
  new SignJWT({ email: `${id}@example.com`, role: 'authenticated', user_metadata: { full_name: id } })
    .setProtectedHeader({ alg: 'HS256' }).setSubject(id).setExpirationTime(Math.floor(Date.now() / 1000) + seconds).sign(new TextEncoder().encode(JWT_SECRET));

export interface FakeSupabase { env: Record<string, string>; url: string; rows: Map<string, unknown>; files: Map<string, { type: string; body: Buffer }>; bucketPublic: boolean; stop: () => Promise<void> }

// Only the calls the server makes: rows of relay_state, and one storage bucket.
export async function fakeSupabase(): Promise<FakeSupabase> {
  const rows = new Map<string, unknown>();
  const files = new Map<string, { type: string; body: Buffer }>();
  const signed = new Map<string, string>();
  const srv = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url ?? '/', 'http://x');
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    const serveFile = (name: string) => {
      const f = files.get(name);
      if (!f) return json(404, { error: 'not found' });
      res.writeHead(200, { 'content-type': f.type });
      res.end(f.body);
    };
    const own = req.headers.authorization === 'Bearer service-key';
    if (url.pathname === '/rest/v1/relay_state') {
      const id = url.searchParams.get('id')?.replace(/^eq\./, '');
      if (req.method === 'GET') return json(200, id && rows.has(id) ? [{ data: rows.get(id) }] : []);
      if (req.method === 'DELETE') rows.delete(id ?? '');
      else for (const r of [JSON.parse(body.toString())].flat()) rows.set(r.id, r.data);
      return json(201, null);
    }
    const at = (prefix: string) => (url.pathname.startsWith(prefix) ? decodeURIComponent(url.pathname.slice(prefix.length)) : null);
    let name = at('/storage/v1/object/public/relay-files/');
    if (name !== null) return out.bucketPublic ? serveFile(name) : json(400, { error: 'Bucket not found' });
    name = at('/storage/v1/object/sign/relay-files/');
    if (name !== null && req.method === 'POST') {
      if (!own || !files.has(name)) return json(400, { error: 'not found' });
      const token = `tok${signed.size}`;
      signed.set(token, name);
      return json(200, { signedURL: `/object/sign/relay-files/${name}?token=${token}` });
    }
    if (name !== null) return signed.get(url.searchParams.get('token') ?? '') === name ? serveFile(name) : json(400, { error: 'bad token' });
    name = at('/storage/v1/object/relay-files/');
    if (name !== null && own) {
      if (req.method === 'GET') return serveFile(name);
      files.set(name, { type: req.headers['content-type'] ?? '', body });
      return json(200, { Key: `relay-files/${name}`, Id: name });
    }
    if (url.pathname === '/storage/v1/bucket/relay-files' && own) return json(200, { id: 'relay-files', name: 'relay-files', public: out.bucketPublic });
    json(404, { error: 'unknown call' });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const address = `http://127.0.0.1:${(srv.address() as net.AddressInfo).port}`;
  const out: FakeSupabase = {
    env: { SUPABASE_URL: address, SUPABASE_SERVICE_ROLE_KEY: 'service-key', SUPABASE_JWT_SECRET: JWT_SECRET },
    url: address,
    rows,
    files,
    bucketPublic: false,
    stop: () => new Promise((r) => { srv.closeAllConnections(); srv.close(() => r()); }),
  };
  return out;
}
