// Pure helpers for invite codes. Who may join with them is in signup.ts.
// No I/O so they can be unit-tested in isolation.
import { randomInt } from 'node:crypto';
import { inviteWorks } from '../src/premium.ts';
import type { Invite } from '../src/types.ts';

// A short, url-safe, lowercase code. `rand` is injectable for deterministic tests; the default
// is cryptographic so codes can't be predicted from earlier ones.
export function generateCode(rand: () => number = () => randomInt(0x7fffffff) / 0x7fffffff): string {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  let code = '';
  for (let i = 0; i < 10; i++) code += alphabet[Math.floor(rand() * alphabet.length)];
  return code;
}

export function validateInvite(code: string | undefined, invites: Invite[], now: number = Date.now()): boolean {
  if (!code) return false;
  return invites.some((i) => i.code === code && inviteWorks(i, now));
}

// How the audit log names an invite: enough to tell two apart, not enough to join with.
export const inviteLabel = (code: string): string => `${code.slice(0, 3)}…`;
