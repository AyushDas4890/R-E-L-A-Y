// What Relay AI can be asked on a whiteboard, and what comes back. The server asks the model (server/boardAi.ts); the
// board shows the answer as a preview, and nothing is added until someone accepts it.
export type AiAsk =
  | { kind: 'ideas'; prompt: string; count: number }
  | { kind: 'summary' }
  // Only these shapes; without any, every note on the canvas page.
  | { kind: 'group'; ids: string[] }
  | { kind: 'plan'; ids: string[] };

export interface AiTask { title: string; why: string; priority: 'High' | 'Medium' | 'Low' }
export type AiAnswer =
  | { kind: 'ideas'; notes: string[] }
  | { kind: 'summary'; text: string; points: string[]; questions: string[] }
  | { kind: 'group'; groups: { name: string; ids: string[] }[] }
  | { kind: 'plan'; goal: string; tasks: AiTask[] };

export const AI_LIMITS = { prompt: 500, ideas: 20, notes: 200, tasks: 25 } as const;
