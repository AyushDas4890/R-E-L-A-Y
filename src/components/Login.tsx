import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LogoMark } from './LogoIntro.tsx';
import { MicrosoftIcon } from './MicrosoftIcon.tsx';
import { VStack } from '@astryxdesign/core/VStack';
import { Card } from '@astryxdesign/core/Card';
import { Button } from '@astryxdesign/core/Button';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import { SiteFrame } from './Site.tsx';
import { Mascot } from './SiteShots.tsx';
import '../signin.css';
import { EMAIL_SIGN_IN, friendlyAuthError, requestPasswordReset, resendConfirmation, signInOptions, signInWithPassword, signInWithProvider, signUpWithPassword, type Provider } from '../auth.ts';

interface Props {
  invite: string;
  onInvite: (code: string) => void;
  // Set when the server rejected a signed-in user (e.g. no valid invite).
  error?: string | null;
  signedIn?: boolean;
  onSignOut: () => void;
  onBack?: () => void;
  // Opens on a given screen, e.g. 'verify' when the server says the email is unconfirmed.
  initialMode?: Mode;
  // Prefills the email field; falls back to the last email used on this device.
  email?: string;
}

export type Mode ='signin' | 'signup' | 'forgot' | 'sent' | 'verify';
type Busy = Provider | 'form' | null;

const GoogleIcon = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
  </svg>
);

const GithubIcon = () => (
  <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden fill="currentColor">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
  </svg>
);

const PROVIDERS: { id: Provider; label: string; icon: React.ReactNode }[] = [
  { id: 'google', label: 'Google', icon: <GoogleIcon /> },
  { id: 'github', label: 'GitHub', icon: <GithubIcon /> },
  { id: 'microsoft', label: 'Microsoft', icon: <MicrosoftIcon /> },
];

// A rough hint while choosing a password; length matters far more than character classes.
function strength(password: string): string | null {
  if (!password) return null;
  if (password.length < 10) return 'Weak';
  if (password.length < 14) return 'Good';
  return 'Strong';
}

const SUBTITLES: Record<Mode, string> = {
  signin: EMAIL_SIGN_IN ? 'Welcome back. Sign in with your email and password.' : 'New or returning, you use the same button.',
  signup: 'Create an account to join your team.',
  forgot: "Enter your email and we'll send you a reset link.",
  // These two say who the email went to instead (below).
  sent: '',
  verify: '',
};

const TITLES: Record<Mode, string> = {
  signin: 'Sign in to Relay',
  signup: 'Create your account',
  forgot: 'Reset your password',
  sent: 'Reset link sent',
  verify: 'Confirm your email',
};

export function Login({ invite, onInvite, error, signedIn, onSignOut, onBack, initialMode, email: initialEmail }: Props) {
  const [mode, setMode] = useState<Mode>(initialMode ?? 'signin');
  const [code, setCode] = useState(invite);
  const [name, setName] = useState('');
  const [email, setEmail] = useState(() => { if (initialEmail) return initialEmail; try { return localStorage.getItem('relay.lastEmail') ?? ''; } catch { return ''; } });
  const [resent, setResent] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  // A provider sign-in that failed comes back with ?error=<code>.
  const [formError, setFormError] = useState<string | null>(() => {
    const code = new URLSearchParams(window.location.search).get('error');
    return code ? friendlyAuthError({ code, message: `Sign-in with that provider failed. Try again${EMAIL_SIGN_IN ? ' or use your email' : ''}.` }) : null;
  });
  const [busy, setBusy] = useState<Busy>(null);
  // The providers the server has keys for (empty until known, so no button leads nowhere).
  const [enabled, setEnabled] = useState<Provider[]>([]);
  const [options, setOptions] = useState<'loading' | 'ready' | 'failed'>('loading');
  // False when the server's last confirmation or reset email was refused by the email provider.
  const [mailOk, setMailOk] = useState(true);
  const shownError = formError || error;
  // On a phone the button is well below the message, so bring a new one into view.
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (shownError) errorRef.current?.scrollIntoView({ block: 'nearest' }); }, [shownError]);

  function loadOptions() {
    setOptions('loading');
    signInOptions().then(
      (o) => { setEnabled(o.providers); setMailOk(o.emailWorking); setOptions('ready'); },
      (err) => { console.warn('sign-in options unavailable', err); setOptions('failed'); },
    );
  }

  useEffect(() => {
    loadOptions();
    const url = new URL(window.location.href);
    if (url.searchParams.has('error')) {
      url.searchParams.delete('error');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
  }, []);

  // Back from the provider's page can restore this page from the back/forward cache with the
  // buttons still disabled; re-enable them whenever the page is shown again.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) setBusy(null); };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  // The server sends emails after it has answered, so whether one went out is only known a moment later.
  async function emailWentOut(): Promise<boolean> {
    await new Promise((r) => setTimeout(r, 2000));
    try {
      const o = await signInOptions();
      setMailOk(o.emailWorking);
      return o.emailWorking;
    } catch (err) {
      console.warn('sign-in options unavailable', err);
      return true;
    }
  }
  const notSent = () => `We couldn’t send the email just now. Try again later${enabled.length ? ', or use one of the sign-in options below' : ''}.`;

  function switchMode(next: Mode) {
    setMode(next);
    setFormError(null);
    setResent(false);
    setPassword('');
    setConfirm('');
  }

  async function signIn() {
    setFormError(null);
    if (!email || !password) { setFormError('Enter your email and password.'); return; }
    setBusy('form');
    const result = await signInWithPassword(email, password);
    setBusy(null);
    if (!result.ok) { setFormError(result.message); return; }
    if (code) onInvite(code);
  }

  async function signUp() {
    setFormError(null);
    if (!name.trim()) { setFormError('Enter your name.'); return; }
    if (!email) { setFormError('Enter your email.'); return; }
    if (password.length < 8) { setFormError('Use at least 8 characters.'); return; }
    if (password !== confirm) { setFormError("Passwords don't match."); return; }
    setBusy('form');
    const result = await signUpWithPassword(email, password, name.trim(), code);
    setBusy(null);
    if (!result.ok) { setFormError(result.message); return; }
    if (code) onInvite(code);
    if (result.needsVerification) {
      switchMode('verify');
      if (!(await emailWentOut())) setFormError(notSent());
    }
  }

  async function sendReset() {
    setFormError(null);
    if (!email) { setFormError('Enter your email.'); return; }
    setBusy('form');
    const result = await requestPasswordReset(email);
    setBusy(null);
    if (!result.ok) { setFormError(result.message); return; }
    if (await emailWentOut()) switchMode('sent'); else setFormError(notSent());
  }

  async function resend() {
    setFormError(null);
    setResent(false);
    if (!email) { setFormError('Enter your email.'); return; }
    setBusy('form');
    const result = await resendConfirmation(email, code);
    if (!result.ok) { setBusy(null); setFormError(result.message); return; }
    const sent = await emailWentOut();
    setBusy(null);
    if (sent) setResent(true); else setFormError(notSent());
  }

  async function provider(id: Provider) {
    setFormError(null);
    setBusy(id);
    const result = await signInWithProvider(id, code);
    // On success the browser is already leaving for the provider, so the buttons stay disabled.
    if (!result.ok) { setFormError(result.message); setBusy(null); }
  }

  const inviteField = (
    <label className="ap-si-field">
      Invite code
      <input value={code} onChange={(e) => setCode(e.target.value.trim())} placeholder="Optional" maxLength={32} />
    </label>
  );
  const emailField = (
    <label className="ap-si-field">
      Email
      <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value.trim())} placeholder="you@company.com" maxLength={120} required />
    </label>
  );
  const submit = (label: string, busyLabel: string) => (
    <Button type="submit" variant="primary" size="lg" width="100%" isDisabled={!!busy} label={busy === 'form' ? busyLabel : label} />
  );
  const hint = strength(password);
  const providers = PROVIDERS.filter((p) => enabled.includes(p.id));
  const providerButtons = providers.length > 0 && (
    <>
      {EMAIL_SIGN_IN && <div className="ap-si-divider">or continue with</div>}
      <div className="si-providers">
        {providers.map((p) => (
          <button key={p.id} type="button" className="si-provider" disabled={!!busy} onClick={() => void provider(p.id)}>
            {p.icon}<span>{busy === p.id ? 'Opening…' : EMAIL_SIGN_IN ? p.label : `Continue with ${p.label}`}</span>
          </button>
        ))}
      </div>
    </>
  );
  // Email-only steps can't finish while emails aren't going out; say so before anyone fills in a form.
  const mailDown = !mailOk && (mode === 'signup' || mode === 'forgot' || mode === 'verify') && (
    <p className="ap-si-error" role="status">Confirmation and reset emails aren’t going out right now.{providers.length ? ' You can still sign in with ' + providers.map((p) => p.label).join(' or ') + '.' : ' Try again later.'}</p>
  );

  // Without the email form the provider buttons are the only way in, so waiting and failing need saying.
  function providersOnly() {
    return (
      <>
        {options === 'loading' && <p className="ap-si-sub" role="status">Connecting to Relay. This can take a minute if it’s been quiet.</p>}
        {(options === 'failed' || (options === 'ready' && !providers.length)) && (
          <>
            <p className="ap-si-error" role="alert">Couldn’t load the sign-in options.</p>
            <button type="button" className="ap-pill quiet full" onClick={loadOptions}>Try again</button>
          </>
        )}
        {providerButtons}
        <div className="ap-si-divider">Have an invite?</div>
        {inviteField}
      </>
    );
  }

  function forms() {
    if (!EMAIL_SIGN_IN && mode !== 'verify') return providersOnly();
    switch (mode) {
      case 'signin':
        return (
          <>
            <form className="ap-si-form" onSubmit={(e) => { e.preventDefault(); if (!busy) void signIn(); }}>
              {emailField}
              <label className="ap-si-field">
                Password
                <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" maxLength={128} required />
              </label>
              <button type="button" className="si-forgot" onClick={() => switchMode('forgot')}>Forgot password?</button>
              {submit('Sign in', 'Signing in…')}
            </form>
            {providerButtons}
            <div className="ap-si-divider">Have an invite?</div>
            {inviteField}
            <p className="si-switch">New here? <button type="button" onClick={() => switchMode('signup')}>Create an account</button></p>
          </>
        );
      case 'signup':
        return (
          <>
            <form className="ap-si-form" onSubmit={(e) => { e.preventDefault(); if (!busy) void signUp(); }}>
              <label className="ap-si-field">
                Name
                <input autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" maxLength={40} required />
              </label>
              {emailField}
              <label className="ap-si-field">
                Password
                <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" minLength={8} maxLength={128} required aria-describedby="si-strength" />
              </label>
              <p id="si-strength" className="si-strength" data-level={hint?.toLowerCase()} aria-live="polite">{hint ? `${hint} password` : 'Longer is stronger.'}</p>
              <label className="ap-si-field">
                Confirm password
                <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Type it again" maxLength={128} required />
              </label>
              {inviteField}
              {submit('Create account', 'Creating account…')}
            </form>
            {providerButtons}
            <p className="si-switch">Already have an account? <button type="button" onClick={() => switchMode('signin')}>Sign in</button></p>
          </>
        );
      case 'forgot':
        return (
          <>
            <form className="ap-si-form" onSubmit={(e) => { e.preventDefault(); if (!busy) void sendReset(); }}>
              {emailField}
              {submit('Send reset link', 'Sending…')}
            </form>
            {!mailOk && providerButtons}
            <p className="si-switch"><button type="button" onClick={() => switchMode('signin')}>Back to sign in</button></p>
          </>
        );
      case 'sent':
        return (
          <>
            <p className="ap-si-sub" role="status">Check your inbox. We sent a reset link to <b>{email}</b>.</p>
            <p className="si-switch"><button type="button" onClick={() => switchMode('signin')}>Back to sign in</button></p>
          </>
        );
      case 'verify':
        return (
          <>
            {mailOk && <p className="ap-si-sub" role="status">Check your inbox. We sent a confirmation link to <b>{email || 'your email'}</b>. Open it, then sign in.</p>}
            {resent && <p className="ap-si-ok" role="status">Confirmation email sent.</p>}
            {!mailOk && providerButtons}
            <button type="button" className="ap-pill quiet full" disabled={!!busy || !email} onClick={() => void resend()}>
              {busy === 'form' ? 'Sending…' : 'Resend confirmation'}
            </button>
            {signedIn
              ? <button type="button" className="ap-pill quiet full" onClick={onSignOut}>Sign out</button>
              : <p className="si-switch"><button type="button" onClick={() => switchMode('signin')}>Back to sign in</button></p>}
          </>
        );
    }
  }

  // A signed-in person the server turned away. The verify screen keeps its own layout (with a
  // Sign out button); every other case offers an invite code.
  const joinView = signedIn && mode !== 'verify';

  return (
    <SignInStage onBack={onBack}>
          <h1>{joinView ? 'Join a workspace' : TITLES[mode]}</h1>
          {(joinView || SUBTITLES[mode]) && <p className="ap-si-sub">{joinView ? 'Paste the invite code your team sent you.' : SUBTITLES[mode]}</p>}
          {shownError && <p ref={errorRef} className="ap-si-error" role="alert">{shownError}</p>}
          {!shownError && !joinView && mailDown}

          {joinView ? (
            <>
              <label className="ap-si-field">
                Invite code
                <input value={code} onChange={(e) => setCode(e.target.value.trim())} placeholder="Code" maxLength={32} autoFocus />
              </label>
              <Button variant="primary" size="lg" width="100%" isDisabled={!code} label="Join with invite" onClick={() => onInvite(code)} />
              <button className="ap-pill quiet full" onClick={onSignOut}>Sign out</button>
            </>
          ) : forms()}


    </SignInStage>
  );
}

// The sign-in page is the front door: the public site's light nav, Relay Bot with the one-line promise
// on the left, and the card that Login and the password reset page render their form into on the right.
// On a phone the promise shrinks to one line above the card. Links in the nav leave sign-in for that page.
export function SignInStage({ onBack, children }: { onBack?: () => void; children: ReactNode }) {
  const wide = useMediaQuery('(min-width: 860px)');
  return (
    <SiteFrame>
      <VStack hAlign="center" paddingInline={4} paddingBlockStart={wide ? 10 : 6} paddingBlockEnd={10} className="ap-si si-light">
        <Grid columns={wide ? 2 : 1} gap={wide ? 10 : 6} width="100%" maxWidth={1000} align="center">
          <VStack gap={4} hAlign={wide ? 'start' : 'center'}>
            {wide && <Mascot say="Your channels are right where you left them" />}
            <Heading level={2} type={wide ? 'display-3' : undefined} weight="semibold" justify={wide ? 'start' : 'center'}>Where teams and work flow together</Heading>
            {wide && <Text color="secondary">Channels, direct messages, pages and tasks for your whole organisation. Sign in with the account your team invited.</Text>}
            {onBack && wide && <Button variant="ghost" label="Back to home" onClick={onBack} />}
          </VStack>
          <VStack gap={4} hAlign="center">
            <Card padding={8} elevation="med" width="100%" maxWidth={440} className="ap-si-card">
              <span className="ap-si-mark" aria-hidden><LogoMark size={28} /></span>
              {children}
              <p className="ap-si-foot">Powered by Flo Studios</p>
            </Card>
            {onBack && !wide && <Button variant="ghost" label="Back to home" onClick={onBack} />}
          </VStack>
        </Grid>
      </VStack>
    </SiteFrame>
  );
}
