import { useState } from 'react';
import type { User } from '../types.ts';
import { initials } from '../format.tsx';
import { pictures } from '../pictures.ts';
import { BotFace } from './Robot.tsx';

// Shows the profile picture from the sign-in provider when there is one; initials otherwise,
// including when the picture fails to load.
export function Avatar({ user, size = 36, online }: { user?: User; size?: number; online?: boolean }) {
  const name = user?.name ?? '?';
  const [broken, setBroken] = useState(false);
  const photo = !user?.bot && !broken ? pictures.src(user?.avatarUrl) : undefined;
  return (
    <span className={`avatar ${photo ? 'has-photo' : ''}`} style={{ width: size, height: size, background: user?.bot ? '#ffe3cd' : user?.color ?? '#555', fontSize: size * 0.38 }} title={name}>
      {photo ? (
        <img src={photo} alt="" referrerPolicy="no-referrer" loading="lazy" decoding="async" onError={() => setBroken(true)} />
      ) : user?.bot ? <BotFace size={Math.round(size * 0.86)} /> : initials(name)}
      {online !== undefined && <i className={`dot ${online ? 'on' : ''}`} />}
    </span>
  );
}
