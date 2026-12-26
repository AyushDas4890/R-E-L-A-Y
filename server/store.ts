// Persistence abstraction. Two backends:
//  - file: JSON on disk (local dev, CI, and fallback when Supabase env is absent)
//  - supabase: one JSONB row per document in the relay_state table (each workspace is a row;
//    the original workspace keeps the 'singleton' row)
// Both expose the same async { load, save } interface over an opaque snapshot T.
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface Store<T> {
  load(): Promise<T>;
  save(state: T): Promise<void>;
}

// One save at a time per document, in order: two at once can land the wrong way round, or mix in one file. While
// one is on its way only the newest state waits, so a slow database doesn't build up a queue.
interface Line { running: Promise<void>; waiting?: { state: unknown; done: Promise<void> } }
const lines = new Map<string, Line>();
function inTurn<T>(document: string, state: T, write: (state: T) => Promise<void>): Promise<void> {
  const begin = (s: T): Promise<void> => {
    const line: Line = { running: write(s) };
    lines.set(document, line);
    const over = () => { if (lines.get(document) === line && !line.waiting) lines.delete(document); };
    line.running.then(over, over);
    return line.running;
  };
  const line = lines.get(document);
  if (!line) return begin(state);
  if (line.waiting) {
    line.waiting.state = state;
    return line.waiting.done;
  }
  const waiting: Line['waiting'] = { state, done: Promise.resolve() };
  const next = () => begin(waiting.state as T);
  // Whoever asked for the running save hears about its failure; this one goes ahead either way.
  waiting.done = line.running.then(next, next);
  line.waiting = waiting;
  return waiting.done;
}

// Once nothing is on its way any more. The server waits for this before it stops.
export async function savesDone(): Promise<void> {
  while (lines.size) await Promise.allSettled([...lines.values()].map((l) => l.waiting?.done ?? l.running));
}

export function createFileStore<T>(filePath: string, seed: () => T): Store<T> {
  return {
    async load() {
      if (!fs.existsSync(filePath)) return seed();
      return JSON.parse(await fs.promises.readFile(filePath, 'utf8')) as T;
    },
    save: (state) => inTurn(filePath, state, async (s) => {
      await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
      // Beside it first, then in its place: a crash in the middle leaves the last whole file.
      await fs.promises.writeFile(`${filePath}.tmp`, JSON.stringify(s));
      await fs.promises.rename(`${filePath}.tmp`, filePath);
    }),
  };
}

const TABLE = 'relay_state';
const ROW_ID = 'singleton';

export function createSupabaseStore<T>(client: SupabaseClient, seed: () => T, rowId: string = ROW_ID): Store<T> {
  return {
    async load() {
      const { data, error } = await client.from(TABLE).select('data').eq('id', rowId).maybeSingle();
      if (error) throw new Error(`relay_state load failed: ${error.message}`);
      if (!data) {
        const seeded = seed();
        await this.save(seeded);
        return seeded;
      }
      return data.data as T;
    },
    save: (state) => inTurn(`row ${rowId}`, state, async (s) => {
      const { error } = await client
        .from(TABLE)
        .upsert({ id: rowId, data: s, updated_at: new Date().toISOString() }, { onConflict: 'id' });
      if (error) throw new Error(`relay_state save failed: ${error.message}`);
    }),
  };
}

// Chooses the backend from the environment. Supabase when both vars are present,
// otherwise the file at `fallbackPath`.
export function createStore<T>(seed: () => T, fallbackPath: string, rowId?: string): Store<T> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) {
    const client = createClient(url, key, { auth: { persistSession: false } });
    return createSupabaseStore<T>(client, seed, rowId);
  }
  return createFileStore<T>(fallbackPath, seed);
}
