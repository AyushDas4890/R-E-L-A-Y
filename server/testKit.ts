// For tests: a real server in its own process with throwaway data, browser tabs that talk to it, and a small
// stand-in for Supabase so the hosted setup (rows and files) can be tried without an account. People sign in
// through Better Auth for real: sign-up, the confirmation link from the outbox, sign-in.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

// Where each test server keeps its data, so a sign-in can find the emails it sent.
const dataOf = new Map<number, string>();

export async function serve(env: Record<string, string> = {}): Promise<Served> {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-test-'));
  const port = await freePort();
  dataOf.set(port, data);
  const start = async () => {
    const child = spawn(process.execPath, [path.join(root, 'server/index.ts')], {
      env: { ...process.env, PORT: String(port), DATA_DIR: data, NODE_ENV: 'development', SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', BETTER_AUTH_SECRET: '', BETTER_AUTH_URL: '', RELAY_APP_URL: '', RELAY_EMAIL_PROVIDER: 'outbox', RELAY_TEST_USER_IDS: '1', RELAY_OWNER_EMAIL: '', RELAY_OPEN_HQ: '1', ...env },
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
      dataOf.delete(port);
      for (const k of tokens.keys()) if (k.startsWith(`${port}:`)) tokens.delete(k);
      fs.rmSync(data, { recursive: true, force: true });
    },
    restart: async () => {
      await kill();
      child = await start();
    },
  };
}

export const PASSWORD = 'test-password-1';
export const emailOf = (name: string) => `${name}@relay.test`;

// Calls the server's Better Auth routes the way the browser does (same origin).
export async function authCall(port: number, route: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}/api/auth${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}`, ...headers },
    body: JSON.stringify(body),
    redirect: 'manual',
  });
}

// The last email the server sent to this address, from the outbox file.
export function lastEmail(port: number, to: string): { subject: string; text: string } | undefined {
  const file = path.join(dataOf.get(port) ?? '', 'outbox.jsonl');
  if (!fs.existsSync(file)) return undefined;
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.to === to).at(-1);
}
// Every email the server sent to this address, oldest first.
export function emailsTo(port: number, to: string): { subject: string; text: string }[] {
  const file = path.join(dataOf.get(port) ?? '', 'outbox.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.to === to);
}
export const linkIn = (text: string): string => /https?:\/\/\S+/.exec(text)![0];

// Signs in with email and password and returns the session token, or the error code.
export async function passwordSignIn(port: number, email: string, password = PASSWORD): Promise<{ token?: string; code?: string }> {
  const r = await authCall(port, '/sign-in/email', { email, password });
  if (r.ok) return { token: r.headers.get('set-auth-token') ?? undefined };
  return { code: ((await r.json().catch(() => ({}))) as { code?: string }).code ?? String(r.status) };
}

// A new person: sign up, open the confirmation link, sign in. With RELAY_TEST_USER_IDS their id is `name`.
export async function signUp(port: number, name: string): Promise<string> {
  const email = emailOf(name);
  const r = await authCall(port, '/sign-up/email', { email, password: PASSWORD, name });
  if (r.ok) {
    let mail;
    for (let i = 0; i < 50 && !(mail = lastEmail(port, email)); i++) await sleep(20);
    if (!mail) throw new Error(`no confirmation email for ${name}`);
    await fetch(linkIn(mail.text), { redirect: 'manual' });
  }
  const signed = await passwordSignIn(port, email);
  if (!signed.token) throw new Error(`${name} could not sign in: ${signed.code}`);
  return signed.token;
}

// One token per person per server, made the first time it's needed.
const tokens = new Map<string, Promise<string>>();
export const tokenOf = (port: number, name: string): Promise<string> => {
  const key = `${port}:${name}`;
  if (!tokens.has(key)) tokens.set(key, signUp(port, name).catch((err) => { tokens.delete(key); throw err; }));
  return tokens.get(key)!;
};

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
  // `who` is a person's name (they're signed up and in on first use), or a whole session token.
  static async join(who: string, workspace?: string): Promise<Tab> {
    const token = who.includes('.') ? who : await tokenOf(port(), who);
    const t = await Tab.open();
    // Nobody lands in Relay HQ by default any more, so the suites that live there ask for it.
    await t.ask({ t: 'auth', token, workspace: workspace ?? 'hq' });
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
  // DMs open only between connections: this person asks, the other accepts.
  async connect(other: Tab): Promise<void> {
    const them = other.last('connections')!.state.me.id as string;
    await this.ask({ t: 'connect', userId: them });
    const req = (other.last('connections')!.state.incoming as { id: string; person: { id: string } }[]).find((r) => r.person.id === this.last('connections')!.state.me.id);
    if (req) await other.ask({ t: 'connectAnswer', id: req.id, accept: true });
  }
  last(type: string): Ev | undefined {
    return this.ev.filter((e) => e.t === type).at(-1);
  }
  get snap(): Snapshot {
    return this.last('init')!.snapshot;
  }
};

export interface FakeSupabase { env: Record<string, string>; url: string; rows: Map<string, unknown>; files: Map<string, { type: string; body: Buffer }>; bucketPublic: boolean; down: boolean; stop: () => Promise<void> }

// Only the calls the server makes: rows of relay_state (the auth document is one of them), and one storage bucket.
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
      if (out.down) return json(503, { message: 'down' });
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
    env: { SUPABASE_URL: address, SUPABASE_SERVICE_ROLE_KEY: 'service-key' },
    url: address,
    rows,
    files,
    bucketPublic: false,
    down: false,
    stop: () => new Promise((r) => { srv.closeAllConnections(); srv.close(() => r()); }),
  };
  return out;
}
