// Where Better Auth keeps users, sessions, provider accounts and verification tokens: one JSON document saved
// through the same Store as the workspaces (a file in dev and tests, a relay_state row in production), so there
// is no new database driver or table. Better Auth's memory adapter works on the document in memory; every write
// it makes is saved shortly after. See docs/specs/2026-12-better-auth.md, section 1.
import { memoryAdapter } from 'better-auth/adapters/memory';
import { randomBytes } from 'node:crypto';
import type { Store } from './store.ts';

export type AuthTables = Record<string, Record<string, unknown>[]>;
export interface AuthDoc {
  // Only used where BETTER_AUTH_SECRET is not set (dev and tests). Production requires the env var.
  devSecret?: string;
  tables: AuthTables;
}

export const emptyAuthDoc = (): AuthDoc => ({ tables: { user: [], session: [], account: [], verification: [] } });

// Better Auth keeps dates as Date objects, and JSON turns them into strings. These are the date fields of its
// tables; reading them back as Dates keeps expiry checks working after a restart.
const DATE_FIELDS = new Set(['createdAt', 'updatedAt', 'expiresAt', 'accessTokenExpiresAt', 'refreshTokenExpiresAt']);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

export function reviveDates(tables: AuthTables): AuthTables {
  const out: AuthTables = {};
  for (const [name, rows] of Object.entries(tables)) {
    if (!Array.isArray(rows)) continue;
    out[name] = rows.filter((r) => r && typeof r === 'object').map((row) => {
      const copy: Record<string, unknown> = { ...row };
      for (const k of DATE_FIELDS) if (typeof copy[k] === 'string' && ISO.test(copy[k] as string)) copy[k] = new Date(copy[k] as string);
      return copy;
    });
  }
  return out;
}

// Drops what can never be used again, so the document doesn't grow for ever: expired sessions and tokens.
export function pruneExpired(tables: AuthTables, now: number): number {
  let dropped = 0;
  for (const name of ['session', 'verification']) {
    const rows = tables[name];
    if (!rows) continue;
    const kept = rows.filter((r) => !(r.expiresAt instanceof Date) || r.expiresAt.getTime() > now);
    dropped += rows.length - kept.length;
    tables[name] = kept;
  }
  return dropped;
}

export interface AuthStore {
  tables: AuthTables;
  secret: string;
  // The adapter to hand to betterAuth({ database }).
  adapter: ReturnType<typeof memoryAdapter>;
  // Saves now if anything changed. Called on shutdown and by tests.
  flush(): Promise<void>;
}

export async function createAuthStore(store: Store<AuthDoc>, opts: { delayMs?: number; onError?: (err: Error) => void } = {}): Promise<AuthStore> {
  const loaded = await store.load();
  const doc: AuthDoc = { devSecret: loaded?.devSecret, tables: { ...emptyAuthDoc().tables, ...reviveDates(loaded?.tables ?? {}) } };
  const generated = !doc.devSecret;
  doc.devSecret ??= randomBytes(32).toString('base64url');
  pruneExpired(doc.tables, Date.now());
  const tables = doc.tables;
  const delay = opts.delayMs ?? 200;
  const report = opts.onError ?? ((err: Error) => console.error('auth store save failed:', err.message));
  let timer: NodeJS.Timeout | undefined;
  let dirty = false;
  let saving: Promise<void> = Promise.resolve();

  const save = async () => {
    clearTimeout(timer);
    timer = undefined;
    if (!dirty) return;
    dirty = false;
    // One save at a time, in order, so an older snapshot never lands after a newer one.
    saving = saving.then(() => store.save(doc)).catch((err: Error) => {
      dirty = true;
      report(err);
    });
    await saving;
  };
  const changed = () => {
    dirty = true;
    timer ??= setTimeout(() => void save(), delay);
  };
  // The seeded dev secret has to survive a restart, or every session would stop working.
  if (generated) {
    dirty = true;
    await save();
  }

  const base = memoryAdapter(tables);
  const adapter = ((options: Parameters<typeof base>[0]) => {
    const a = base(options);
    // Every write, including the ones a transaction commits at its end, marks the document for saving.
    const marked = <A extends unknown[], R>(fn: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
      try {
        return await fn(...args);
      } finally {
        changed();
      }
    };
    return {
      ...a,
      create: marked(a.create),
      update: marked(a.update),
      updateMany: marked(a.updateMany),
      delete: marked(a.delete),
      deleteMany: marked(a.deleteMany),
      ...(a.transaction ? { transaction: marked(a.transaction) } : {}),
    };
  }) as typeof base;

  return { tables, secret: doc.devSecret, adapter, flush: save };
}
