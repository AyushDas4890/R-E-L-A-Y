import { useState } from 'react';
import type { User } from '../types.ts';
import { initials } from '../format.tsx';
import { pictures } from '../pictures.ts';
import { BotFace } from './Robot.tsx';

// Shows the photo they chose, or the one from the sign-in provider; initials otherwise,
// including when the picture fails to load.
export function Avatar({ user, size = 36, online }: { user?: User; size?: number; online?: boolean }) {
  const name = user?.name ?? '?';
  // The address that failed, so that a new picture gets its chance.
  const [broken, setBroken] = useState('');
  const src = user?.bot ? undefined : pictures.src(user?.photo?.url ?? user?.avatarUrl);
  const photo = src && src !== broken ? src : undefined;
  return (
    <span className={`avatar ${photo ? 'has-photo' : ''}`} style={{ width: size, height: size, background: user?.bot ? '#ffe3cd' : user?.color ?? '#555', fontSize: size * 0.38 }} title={name}>
      {photo ? (
        <img src={photo} alt="" referrerPolicy="no-referrer" loading="lazy" decoding="async" onError={() => setBroken(photo)} />
      ) : user?.bot ? <BotFace size={Math.round(size * 0.86)} /> : initials(name)}
      {online !== undefined && <i className={`dot ${online ? 'on' : ''}`} />}
    </span>
  );
}
