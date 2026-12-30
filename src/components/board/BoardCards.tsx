// Things on a whiteboard that are more than a drawn shape: pictures, files, link cards and live databases.
import { memo, useState } from 'react';
import { embedFor, siteOf } from '../../boardEmbeds.ts';
import { pictures } from '../../pictures.ts';
import type { Shape } from '../../whiteboard.ts';
import { DatabaseView } from '../db/DatabaseView.tsx';
import { Svg } from './boardLook.tsx';

// Presses inside a card are its own: they don't move it or draw on it.
const own = { onPointerDown: (e: React.PointerEvent) => e.stopPropagation(), onDoubleClick: (e: React.MouseEvent) => e.stopPropagation() };

function Picture({ s }: { s: Shape }) {
  const [broken, setBroken] = useState('');
  const src = pictures.src(s.url);
  if (!src || broken === src) return <div className="wb-card wb-missing"><Svg n="image" size={28} /><span>{s.text || 'This picture can’t be shown'}</span></div>;
  return <img className="wb-picture" src={src} alt={s.text} draggable={false} decoding="async" onError={() => setBroken(src)} />;
}

function FileCard({ s }: { s: Shape }) {
  return (
    <div className="wb-card wb-filecard">
      <Svg n="file" size={26} />
      <span className="wb-card-words"><b>{s.text || 'File'}</b>{s.note && <small>{s.note}</small>}</span>
      {s.url && <a className="wb-card-go" href={s.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${s.text || 'file'}`} title="Open" {...own}><Svg n="open" /></a>}
    </div>
  );
}

function LinkCard({ s }: { s: Shape }) {
  const [playing, setPlaying] = useState(false);
  const embed = embedFor(s.link);
  const cover = pictures.src(s.url);
  const site = s.link ? siteOf(s.link) : '';
  return (
    <div className="wb-card wb-link">
      {playing && embed ? (
        <iframe className="wb-frame-in" src={embed.src} title={s.text || embed.name} sandbox="allow-scripts allow-same-origin allow-popups allow-presentation" allow="fullscreen; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin" {...own} />
      ) : (
        <div className="wb-link-cover" style={cover ? { backgroundImage: `url("${cover.replace(/["\\\n]/g, encodeURIComponent)}")` } : undefined}>
          {!cover && <Svg n="globe" size={34} />}
          {embed && <button type="button" className="wb-play" onClick={() => setPlaying(true)} title={`Loads this from ${embed.name}, which then sees that you opened it`} {...own}><Svg n="play" size={16} /> Play here</button>}
        </div>
      )}
      <div className="wb-link-foot">
        <span className="wb-card-words"><b>{s.text || site}</b><small>{s.note || site}</small></span>
        {s.link && <a className="wb-card-go" href={s.link} target="_blank" rel="noopener noreferrer" aria-label={`Open ${s.text || site}`} title="Open" {...own}><Svg n="open" /></a>}
      </div>
    </div>
  );
}

// Not drawn again for every cursor that moves: a database can hold hundreds of rows.
const DataCard = memo(function DataCard({ dbId, onOpen }: { dbId: string; onOpen: (id: string) => void }) {
  return (
    <div className="wb-card wb-datacard">
      <div className="wb-data-grip" aria-hidden><Svg n="more" size={16} /></div>
      <div className="wb-live" {...own}><DatabaseView dbId={dbId} inline onOpenRow={(d, r) => onOpen(r ? `${d}.${r}` : d)} /></div>
    </div>
  );
});

export function BoardCard({ s, onOpen }: { s: Shape; onOpen: (id: string) => void }) {
  if (s.kind === 'image') return <Picture s={s} />;
  if (s.kind === 'file') return <FileCard s={s} />;
  if (s.kind === 'embed') return <LinkCard s={s} />;
  return s.ref ? <DataCard dbId={s.ref} onOpen={onOpen} /> : null;
}
