// The parts the app is downloaded in, and when. Sign-in comes first and alone; the workspace shell follows as soon
// as somebody is signing in; the views follow when the shell is up, before they are asked for.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { chunk, type Chunk } from './chunk.ts';

// Set once the shell is here, which is before anything in a workspace renders.
export let gsap: typeof import('gsap').gsap;

export const shell = chunk(async () => {
  const m = await import('./shell.ts');
  gsap = m.gsap;
  return m;
});
export const homeScreen = chunk(() => import('./components/HomeScreen.tsx'));
export const panels = chunk(() => import('./components/Panels.tsx'));
export const drafts = chunk(() => import('./components/DraftsView.tsx'));
export const threads = chunk(() => import('./components/ThreadsView.tsx'));
export const emoji = chunk(() => import('./components/EmojiPicker.tsx'));
export const chatDialogs = chunk(() => import('./components/ChatDialogs.tsx'));
export const lists = chunk(() => import('./components/Lists.tsx'));
export const views = chunk(() => import('./components/Views.tsx'));
export const inbox = chunk(() => import('./components/pages/InboxView.tsx'));
export const tasks = chunk(() => import('./components/MyTasksView.tsx'));
export const page = chunk(() => import('./components/pages/PageView.tsx'));
export const pagesHome = chunk(() => import('./components/pages/HomeView.tsx'));
export const library = chunk(() => import('./components/pages/LibraryView.tsx'));
export const calendar = chunk(() => import('./components/pages/CalendarApp.tsx'));
export const decisions = chunk(() => import('./components/DecisionsView.tsx'));
export const addToPipeline = chunk(() => import('./components/AddToPipeline.tsx'));
export const pipelines = chunk(() => import('./components/PipelinesView.tsx'));
export const whiteboard = chunk(() => import('./components/board/WhiteboardView.tsx'));
export const settings = chunk(() => import('./components/UserSettings.tsx'));
export const admin = chunk(() => import('./components/Admin.tsx'));
export const spaces = chunk(() => import('./components/pages/TeamspaceModal.tsx'));

// In the order people are likely to want them.
const LATER: Chunk<unknown>[] = [panels, emoji, inbox, threads, drafts, chatDialogs, views, page, tasks, settings, lists, calendar, pagesHome, library, decisions, addToPipeline, pipelines, spaces, admin, whiteboard, homeScreen];

const idle = () => new Promise<void>((done) => {
  if ('requestIdleCallback' in window) window.requestIdleCallback(() => done(), { timeout: 2000 });
  else setTimeout(done, 200);
});

// Downloads the rest while nobody waits for it, one part at a time, and all at once when someone reaches for the
// navigation. Returns how to stop. A browser set to save data only gets what is opened.
export function warmViews(): () => void {
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return () => {};
  let stopped = false;
  const reach = (e: Event) => {
    if (!(e.target instanceof Element) || !e.target.closest('.sidebar, .tabbar')) return;
    stop();
    for (const c of LATER) void c.load();
  };
  const stop = () => {
    stopped = true;
    clearTimeout(start);
    document.removeEventListener('pointerover', reach);
    document.removeEventListener('focusin', reach);
  };
  // After the entrance has played.
  const start = setTimeout(async () => {
    for (const c of LATER) {
      await idle();
      // One failure means offline or a redeploy: the others would fail too, and each view tries again when opened.
      if (stopped || !(await c.load())) return stop();
    }
    stop();
  }, 1500);
  document.addEventListener('pointerover', reach);
  document.addEventListener('focusin', reach);
  return stop;
}

export const useChunkState = (c: Chunk<unknown>) => useSyncExternalStore(c.subscribe, c.state);

// For a part the whole screen is made of: true once it is here. Until then the caller stays on the loading screen.
export function useGate(c: Chunk<unknown>, wanted: boolean): boolean {
  const state = useChunkState(c);
  const asked = useRef(false);
  useEffect(() => {
    asked.current = wanted;
    if (wanted) void c.load();
  }, [c, wanted]);
  // Caught by the ErrorBoundary, which has the reload button.
  if (wanted && asked.current && state === 'failed') throw new Error('Part of Relay did not load. It may have been updated since you opened it, or the connection dropped.');
  return state === 'ready';
}
