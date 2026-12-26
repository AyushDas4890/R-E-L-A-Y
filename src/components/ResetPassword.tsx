import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { friendlyAuthError, resetPassword } from '../auth.ts';

// The page the reset email links to (/reset?token=…, or ?error=INVALID_TOKEN when the link is spent): choose a
// new password, then sign in with it. Rendered inside the sign-in stage (SignInStage in Login.tsx).
export function ResetPassword({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [params] = useState(() => new URLSearchParams(window.location.search));
  const token = params.get('token') ?? '';
  const linkError = params.get('error');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(linkError ? friendlyAuthError({ code: linkError }) : token ? null : 'It’s missing its code. On the sign-in page, choose Forgot password to get a new one.');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function save() {
    setError(null);
    if (password.length < 8) { setError('Use at least 8 characters.'); return; }
    if (password !== confirm) { setError("Passwords don't match."); return; }
    setBusy(true);
    const result = await resetPassword(token, password);
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setPassword('');
    setConfirm('');
    setDone(true);
  }

  // Without a code no password can be set here, so don't ask for one.
  if (!token) {
    return (
      <>
        <h1>This link can’t be used</h1>
        <p className="ap-si-sub" role="alert">{error}</p>
        <Button variant="primary" size="lg" width="100%" label="Go to sign in" onClick={onCancel} />
      </>
    );
  }

  if (done) {
    return (
      <>
        <h1>Password updated</h1>
        <p className="ap-si-sub" role="status">Your new password is set, and other devices were signed out. Sign in with it now.</p>
        <Button variant="primary" size="lg" width="100%" label="Continue" onClick={onDone} />
      </>
    );
  }

  return (
    <>
      <h1>Choose a new password</h1>
      <p className="ap-si-sub">Pick something at least 8 characters long.</p>
      {error && <p className="ap-si-error" role="alert">{error}</p>}
      <form className="ap-si-form" onSubmit={(e) => { e.preventDefault(); if (!busy) void save(); }}>
        <label className="ap-si-field">
          New password
          <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" minLength={8} maxLength={128} required autoFocus />
        </label>
        <label className="ap-si-field">
          Confirm password
          <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Type it again" maxLength={128} required />
        </label>
        <Button type="submit" variant="primary" size="lg" width="100%" isDisabled={busy} label={busy ? 'Saving…' : 'Update password'} />
      </form>
      <p className="si-switch"><button type="button" onClick={onCancel}>Back to sign in</button></p>
    </>
  );
}
