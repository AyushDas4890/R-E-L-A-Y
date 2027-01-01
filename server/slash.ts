export type Slash =
  | { kind: 'remind'; text: string; inMs: number; label: string; channel?: string }
  | { kind: 'topic'; text: string }
  | { kind: 'huddle' }
  | { kind: 'summarize' }
  | { kind: 'recap' }
  | { kind: 'explain'; term: string }
  | { kind: 'say'; text: string }
  | { kind: 'usage'; text: string };

const UNITS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

export function parseSlash(input: string): Slash | null {
  const text = input.trim();
  if (!text.startsWith('/')) return null;
  const [cmd, ...rest] = text.slice(1).split(/\s+/);
  const arg = rest.join(' ').trim();
  switch (cmd.toLowerCase()) {
    case 'remind': {
      const m = arg.match(/^(?:me\s+)?(.+?)\s+in\s+(\d+)\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?)$/i);
      if (!m) return { kind: 'usage', text: 'Usage: /remind me <what> in <10m|2h|1d>, or /remind #channel <what> in <10m|2h|1d>' };
      const n = Number(m[2]);
      if (n <= 0 || !Number.isSafeInteger(n) || n > 100_000) return { kind: 'usage', text: 'Duration must be a positive number up to 100000' };
      const unit = m[3][0].toLowerCase();
      // "/remind #launch ship notes in 2h" posts the reminder in that channel instead of a DM.
      const target = m[1].match(/^#([\w-]+)\s+(.+)$/);
      return target
        ? { kind: 'remind', text: target[2], inMs: n * UNITS[unit], label: `${n}${unit}`, channel: target[1].toLowerCase() }
        : { kind: 'remind', text: m[1], inMs: n * UNITS[unit], label: `${n}${unit}` };
    }
    case 'topic':
      return arg ? { kind: 'topic', text: arg } : { kind: 'usage', text: 'Usage: /topic <new topic>' };
    // The page opens the poll form itself; this answers a tab from before polls existed.
    case 'poll':
      return { kind: 'usage', text: 'Reload Relay to make polls with /poll.' };
    case 'huddle':
      return { kind: 'huddle' };
    case 'summarize':
      return { kind: 'summarize' };
    case 'recap':
      return { kind: 'recap' };
    case 'explain':
      return arg ? { kind: 'explain', term: arg } : { kind: 'usage', text: 'Usage: /explain <term>' };
    case 'shrug':
      return { kind: 'say', text: `${arg} ¯\\_(ツ)_/¯`.trim() };
    case 'me':
      return arg ? { kind: 'say', text: `_${arg}_` } : { kind: 'usage', text: 'Usage: /me <what you are doing>' };
    default:
      return null;
  }
}
