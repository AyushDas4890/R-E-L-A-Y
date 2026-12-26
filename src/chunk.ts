// A part of the app that is downloaded on its own, when it is first needed. After a redeploy the files an open
// tab knows about can be gone, and on a train any download can fail, so a failed one is tried again before giving up.
export type ChunkState = 'idle' | 'loading' | 'ready' | 'failed';

export interface Chunk<M> {
  state(): ChunkState;
  /** The code, once it is here. */
  get(): M | null;
  /** Starts the download, or joins the one under way. Null when every try failed; calling again starts over. */
  load(): Promise<M | null>;
  subscribe(fn: () => void): () => void;
}

const RETRY_AFTER = [500, 2000];
const pause = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });

export function chunk<M>(fetchIt: () => Promise<M>, wait: (ms: number) => Promise<void> = pause): Chunk<M> {
  let state: ChunkState = 'idle';
  let code: M | null = null;
  let under: Promise<M | null> | null = null;
  const listeners = new Set<() => void>();
  const set = (next: ChunkState) => {
    state = next;
    for (const l of listeners) l();
  };
  const run = async (): Promise<M | null> => {
    for (let attempt = 0; ; attempt++) {
      try {
        code = await fetchIt();
        set('ready');
        return code;
      } catch (err) {
        if (attempt >= RETRY_AFTER.length) {
          console.error('part of the app did not load', err);
          under = null;
          set('failed');
          return null;
        }
        await wait(RETRY_AFTER[attempt]);
      }
    }
  };
  return {
    state: () => state,
    get: () => code,
    load() {
      if (!under) {
        under = run();
        set('loading');
      }
      return under;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}
