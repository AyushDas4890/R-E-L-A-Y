// The picture across the top of a profile: one someone uploaded, one of these drawings, or their own colour. The
// drawings are made of plain shapes here, so they are sharp at any size and nothing has to be fetched for them. Their
// weight sits to the right: the photo covers the lower left.
import { memo, useId, type ReactNode } from 'react';
import { BANNERS, type BannerId } from '../profile.ts';
import { pictures } from '../pictures.ts';

// The same scatter every time, so that a banner doesn't change between two drawings of it.
const scatter = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const times = <T,>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));
const wave = (y: number, tall: number, long: number, shift: number) => {
  let d = `M${-long + shift} ${y}`;
  for (let x = -long + shift; x < 1600 + long; x += long) d += ` q${long / 4} ${-tall} ${long / 2} 0 t${long / 2} 0`;
  return `${d} V400 H${-long} Z`;
};

function scene(id: BannerId, g: string, color: string): ReactNode {
  const r = scatter(id.length * 977 + 41);
  switch (id) {
    case 'day': {
      // The logo's working day, coming apart into pixels.
      return (
        <>
          <defs><linearGradient id={g}><stop stopColor="#ffb880" /><stop offset=".3" stopColor="#ff7c38" /><stop offset=".5" stopColor="#fa5f31" /><stop offset=".68" stopColor="#f14344" /><stop offset="1" stopColor="#d95a8e" /></linearGradient></defs>
          <rect width="1600" height="400" fill={`url(#${g})`} />
          {times(150, (i) => {
            const x = Math.floor((1 - r() ** 1.8 * .72) * 40) * 40;
            const y = Math.floor(r() * 10) * 40;
            return <rect key={i} x={x + 3} y={y + 3} width="34" height="34" rx="10" fill={r() > .4 ? '#fff' : '#7a1238'} opacity={.07 + r() * .2} />;
          })}
        </>
      );
    }
    case 'hills':
      return (
        <>
          <defs><linearGradient id={g} x2="0" y2="1"><stop stopColor="#ffd9a8" /><stop offset="1" stopColor="#ff9e7a" /></linearGradient></defs>
          <rect width="1600" height="400" fill={`url(#${g})`} />
          <circle cx="1180" cy="190" r="104" fill="#fff3dc" />
          <path d="M0 262 Q210 168 420 246 T860 220 T1290 250 T1600 196 V400 H0Z" fill="#ee7a63" />
          <path d="M0 318 Q240 214 520 306 T1010 286 T1420 300 T1600 268 V400 H0Z" fill="#b84a5a" />
          <path d="M0 366 Q300 288 640 358 T1240 340 T1600 352 V400 H0Z" fill="#5d2546" />
          {[[930, 96], [975, 118], [890, 130]].map(([x, y]) => <path key={x} d={`M${x} ${y} q12 -13 22 0 q10 -13 22 0`} fill="none" stroke="#8a3a48" strokeWidth="4" strokeLinecap="round" />)}
        </>
      );
    case 'tide':
      return (
        <>
          <rect width="1600" height="400" fill="#d8f0ee" />
          <circle cx="1290" cy="118" r="62" fill="#ff8a5c" />
          <path d={wave(176, 58, 420, 0)} fill="#8fd3cf" />
          <path d={wave(232, 52, 360, 130)} fill="#43a9ae" />
          <path d={wave(290, 46, 440, 40)} fill="#1c7485" />
          <path d={wave(346, 36, 330, 210)} fill="#0f4659" />
        </>
      );
    case 'night':
      return (
        <>
          <defs><linearGradient id={g} x2="0" y2="1"><stop stopColor="#141233" /><stop offset="1" stopColor="#4a3277" /></linearGradient></defs>
          <rect width="1600" height="400" fill={`url(#${g})`} />
          {times(70, (i) => <circle key={i} cx={r() * 1600} cy={r() * 240} r={1 + r() * 2.4} fill="#fff" opacity={.35 + r() * .65} />)}
          <path d="M1386 60 a56 56 0 1 0 46 90 a46 46 0 1 1 -46 -90Z" fill="#ffe3b3" />
          {times(34, (i) => {
            const x = i * 48;
            const h = 60 + r() * 150;
            return (
              <g key={i}>
                <rect x={x} y={400 - h} width="48.5" height={h} fill={i % 2 ? '#0d0b24' : '#15122f'} />
                {times(Math.floor(h / 26), (k) => r() > .52 && <rect key={k} x={x + (r() > .5 ? 10 : 27)} y={400 - h + 12 + k * 26} width="9" height="11" rx="2" fill="#ffc877" opacity=".9" />)}
              </g>
            );
          })}
        </>
      );
    case 'shapes':
      return (
        <>
          <rect width="1600" height="400" fill="#f6ead9" />
          {times(16, (i) => {
            const x = (i % 8) * 200;
            const y = Math.floor(i / 8) * 200;
            const c = ['#e4472e', '#1f4e8c', '#f2b134', '#1d1210', '#2b8a78', '#ef8fa3'];
            const a = c[Math.floor(r() * 6)];
            let b = c[Math.floor(r() * 6)];
            if (b === a) b = '#f6ead9';
            const turn = `rotate(${Math.floor(r() * 4) * 90} ${x + 100} ${y + 100})`;
            const kind = Math.floor(r() * 5);
            return (
              <g key={i} transform={turn}>
                <rect x={x} y={y} width="200.5" height="200.5" fill={a} />
                {kind === 0 && <circle cx={x + 100} cy={y + 100} r="70" fill={b} />}
                {kind === 1 && <path d={`M${x} ${y} h200 a200 200 0 0 1 -200 200Z`} fill={b} />}
                {kind === 2 && <path d={`M${x} ${y + 200} L${x + 200} ${y} V${y + 200}Z`} fill={b} />}
                {kind === 3 && <path d={`M${x} ${y} a100 100 0 0 0 200 0Z M${x} ${y + 100} a100 100 0 0 0 200 0Z`} fill={b} />}
                {kind === 4 && times(4, (k) => <rect key={k} x={x} y={y + k * 50} width="200" height="25" fill={b} />)}
              </g>
            );
          })}
        </>
      );
    case 'arcs':
      return (
        <>
          <rect width="1600" height="400" fill="#23352f" />
          {([[1180, 400, ['#f7d9a6', '#f09a5b', '#dd5b3c', '#8e3341', '#23352f']], [620, 0, ['#cfe3c8', '#86b89a', '#3f7f6d', '#23352f']], [1600, 0, ['#f09a5b', '#dd5b3c', '#23352f']], [80, 400, ['#dd5b3c', '#8e3341', '#23352f']]] as [number, number, string[]][])
            .flatMap(([x, y, list]) => list.map((c, k) => <circle key={`${x}-${k}`} cx={x} cy={y} r={(list.length - k) * 58} fill={c} />))}
        </>
      );
    case 'code': {
      const c = ['#ff8f66', '#7fd1b9', '#f7c873', '#b79cff', '#6f7a99'];
      return (
        <>
          <rect width="1600" height="400" fill="#171a2b" />
          {times(3, (col) => times(11, (row) => {
            let x = 90 + col * 530 + [0, 1, 2, 2, 3, 2, 1, 0, 1, 1, 0][(row + col * 3) % 11] * 36;
            const y = 26 + row * 34;
            if (r() < .12) return null;
            return <g key={`${col}-${row}`} opacity={.95 - col * .12}>{times(2 + Math.floor(r() * 3), (k) => {
              const w = 34 + r() * 96;
              const el = <rect key={k} x={x} y={y} width={w} height="13" rx="6.5" fill={c[Math.floor(r() * 5)]} />;
              x += w + 14;
              return el;
            })}</g>;
          }))}
          <rect x="1306" y="224" width="5" height="26" fill="#fff" />
        </>
      );
    }
    case 'network': {
      // Layers of a small neural network.
      const layers = [3, 5, 7, 7, 5, 3];
      const at = (l: number, i: number) => ({ x: 180 + l * 250, y: 200 + (i - (layers[l] - 1) / 2) * 52 });
      return (
        <>
          <rect width="1600" height="400" fill="#fff0e2" />
          {layers.slice(0, -1).flatMap((n, l) => times(n, (i) => times(layers[l + 1], (j) => { const a = at(l, i); const b = at(l + 1, j); const hot = r() > .82; return <line key={`${l}-${i}-${j}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={hot ? '#fa5f31' : '#c9a78e'} strokeWidth={hot ? 3 : 1.2} opacity={hot ? .85 : .5} />; })))}
          {layers.flatMap((n, l) => times(n, (i) => { const p = at(l, i); return <circle key={`${l}.${i}`} cx={p.x} cy={p.y} r="15" fill={['#1d1210', '#fa5f31', '#de3762', '#ffb880'][Math.floor(r() * 4)]} stroke="#fff0e2" strokeWidth="5" />; }))}
        </>
      );
    }
    case 'leaves':
      return (
        <>
          <rect width="1600" height="400" fill="#123c32" />
          {times(22, (i) => {
            const x = i * 76 + r() * 30;
            const low = i % 2 === 0;
            const s = 1.2 + r() * 1.1;
            return (
              <g key={i} transform={`translate(${x} ${low ? 410 : -10}) rotate(${(low ? 0 : 180) + (r() - .5) * 70}) scale(${s})`}>
                <path d="M0 0 C-46 -44 -40 -112 0 -152 C40 -112 46 -44 0 0Z" fill={['#1f6b52', '#3c9a6b', '#8cc474', '#f2a65a', '#0d5a4a'][Math.floor(r() * 5)]} />
                <path d="M0 0 V-128 M0 -36 l-20 -20 M0 -36 l20 -20 M0 -70 l-18 -18 M0 -70 l18 -18" stroke="#123c32" strokeWidth="2.6" fill="none" opacity=".6" />
              </g>
            );
          })}
        </>
      );
    case 'notes':
      return (
        <>
          <rect width="1600" height="400" fill="#efe7dc" />
          {times(23, (x) => times(6, (y) => <circle key={`${x}-${y}`} cx={x * 72 + 20} cy={y * 72 + 20} r="2.6" fill="#1d1210" opacity=".16" />))}
          <path d="M610 200 C740 90 800 300 930 190 S1190 120 1270 220" fill="none" stroke="#1d1210" strokeWidth="4" strokeDasharray="2 14" strokeLinecap="round" />
          {([[470, 90, '#fff0a1', -5], [845, 118, '#ffc8e3', 4], [1080, 60, '#bfd8ff', -3], [1240, 150, '#c6ecc3', 6], [180, 40, '#ffd3ab', 5], [1450, 50, '#dccbff', -6]] as [number, number, string, number][]).map(([x, y, c, turn]) => (
            <g key={x} transform={`rotate(${turn} ${x + 80} ${y + 80})`}>
              <rect x={x + 5} y={y + 9} width="168" height="168" rx="5" fill="#1d1210" opacity=".12" />
              <rect x={x} y={y} width="168" height="168" rx="5" fill={c} />
              <path d={`M${x + 24} ${y + 40} h${70 + r() * 50} M${x + 24} ${y + 68} h${50 + r() * 60} M${x + 24} ${y + 96} h${30 + r() * 50}`} stroke="#1d1210" strokeWidth="7" strokeLinecap="round" opacity=".55" />
            </g>
          ))}
        </>
      );
    case 'desert':
      return (
        <>
          <defs><linearGradient id={g} x2="0" y2="1"><stop stopColor="#2b5d73" /><stop offset=".6" stopColor="#e9a178" /><stop offset="1" stopColor="#ffd9a0" /></linearGradient></defs>
          <rect width="1600" height="400" fill={`url(#${g})`} />
          <circle cx="1080" cy="206" r="70" fill="#fff0cf" />
          <path d="M0 250 h170 l24 -86 h120 l30 86 h250 l16 -40 h76 l20 40 h410 l28 -112 h150 l26 112 h280 V400 H0Z" fill="#a8483a" />
          <path d="M0 300 Q360 232 760 296 T1600 272 V400 H0Z" fill="#d97a4a" />
          <path d="M0 354 Q420 292 900 352 T1600 330 V400 H0Z" fill="#f2b06a" />
          {([[720, 356, 1.15], [1330, 348, 1.5], [1490, 362, .9]] as const).map(([x, y, s]) => <path key={x} transform={`translate(${x} ${y}) scale(${s})`} d="M0 0 V-96 M0 -34 h-24 v-30 M0 -48 h26 v-34" fill="none" stroke="#1f4a3e" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" />)}
        </>
      );
    case 'metro': {
      const lines: [string, string, [number, number][]][] = [
        ['#e4472e', 'M-20 90 H420 L560 230 H1010 L1130 110 H1620', [[240, 90], [420, 90], [560, 230], [800, 230], [1010, 230], [1290, 110], [1470, 110]]],
        ['#1f6fb2', 'M-20 310 H300 L460 150 H880 L1080 350 H1620', [[140, 310], [460, 150], [680, 150], [1080, 350], [1300, 350], [1500, 350]]],
        ['#2b8a5f', 'M640 -20 V130 L740 230 V420', [[640, 60], [740, 330]]],
        ['#f2a71b', 'M1220 -20 V210 L1120 310 H860 L770 400', [[1220, 40], [960, 310]]],
        ['#7b4fb0', 'M1400 420 V220 L1500 120 V-20', [[1400, 280]]],
      ];
      return (
        <>
          <rect width="1600" height="400" fill="#f7f3ea" />
          {lines.map(([c, d]) => <path key={c} d={d} fill="none" stroke={c} strokeWidth="17" strokeLinejoin="round" />)}
          {lines.flatMap(([c, , stops]) => stops.map(([x, y]) => <circle key={`${c}${x}`} cx={x} cy={y} r="13" fill="#fff" stroke="#1d1210" strokeWidth="6" />))}
        </>
      );
    }
    case 'arcade': {
      // A small game, in 20-unit pixels.
      const px = (rows: string[], x: number, y: number, c: string) => rows.flatMap((row, j) => [...row].map((v, i) => v === '#' && <rect key={`${x}-${i}-${j}`} x={x + i * 12} y={y + j * 12} width="12.5" height="12.5" fill={c} />));
      const bug = ['..#.....#..', '...#...#...', '..#######..', '.##.###.##.', '###########', '#.#######.#', '#.#.....#.#', '...##.##...'];
      const squid = ['...##...', '..####..', '.######.', '##.##.##', '########', '..#..#..', '.#.##.#.', '#.#..#.#'];
      return (
        <>
          <rect width="1600" height="400" fill="#15112e" />
          {times(60, (i) => <rect key={i} x={Math.floor(r() * 160) * 10} y={Math.floor(r() * 34) * 10} width="5" height="5" fill="#fff" opacity={.25 + r() * .6} />)}
          {times(6, (i) => px(bug, 470 + i * 180, 48, ['#ff5d73', '#ffc145', '#5ee6a8'][i % 3]))}
          {times(6, (i) => px(squid, 490 + i * 180, 176, ['#6fc3ff', '#c792ff'][i % 2]))}
          {px(['.....#.....', '....###....', '.#########.', '###########', '###########'], 890, 322, '#5ee6a8')}
          <rect x="950" y="278" width="10" height="30" fill="#fff" />
          <rect y="388" width="1600" height="12" fill="#5ee6a8" />
        </>
      );
    }
    case 'books': {
      let x = 0;
      const c = ['#c8452f', '#1f5c7a', '#e9b44c', '#3b7d5e', '#7a3b56', '#efe3cf', '#d97b4a', '#2c2a4a'];
      return (
        <>
          <rect width="1600" height="400" fill="#3a2119" />
          {times(46, (i) => {
            const w = 24 + r() * 34;
            const h = 210 + r() * 130;
            const left = x;
            const lean = r() > .92;
            x += w + (lean ? 26 : 1.5);
            const f = c[Math.floor(r() * 8)];
            const ink = f === '#efe3cf' || f === '#e9b44c' ? '#3a2119' : '#f7e7c8';
            return (
              <g key={i} transform={lean ? `rotate(7 ${left} 376)` : undefined}>
                <rect x={left} y={376 - h} width={w} height={h} rx="3" fill={f} />
                <rect x={left} y={376 - h + 22} width={w} height="7" fill={ink} opacity=".7" />
                <rect x={left} y={376 - 40} width={w} height="7" fill={ink} opacity=".7" />
                {w > 38 && <rect x={left + w / 2 - 4} y={376 - h + 54} width="8" height={h * .35} rx="4" fill={ink} opacity=".55" />}
              </g>
            );
          })}
          <rect y="376" width="1600" height="24" fill="#6b4030" />
        </>
      );
    }
    case 'citrus':
      return (
        <>
          <rect width="1600" height="400" fill="#ffe08a" />
          {([[150, 60, 92, 0], [420, 300, 120, 1], [690, 90, 84, 2], [930, 290, 104, 0], [1190, 96, 124, 1], [1450, 300, 110, 2]] as const).map(([x, y, s, k]) => {
            const [rind, flesh, pith] = ([['#f28c28', '#ffb347', '#fff1d6'], ['#e4573d', '#ff8b72', '#ffeadf'], ['#7fae3a', '#b9d96a', '#f4fbdc']] as const)[k];
            return (
              <g key={x} transform={`translate(${x} ${y}) rotate(${x % 70})`}>
                <circle r={s} fill={rind} /><circle r={s * .9} fill={pith} />
                {times(9, (i) => <path key={i} transform={`rotate(${i * 40})`} d={`M0 ${-s * .1} L${s * .24} ${-s * .72} Q0 ${-s * .92} ${-s * .24} ${-s * .72}Z`} fill={flesh} stroke={flesh} strokeWidth={s * .06} strokeLinejoin="round" />)}
              </g>
            );
          })}
        </>
      );
    case 'confetti':
      return (
        <>
          <rect width="1600" height="400" fill="#fff6ec" />
          {times(170, (i) => {
            const x = r() * 1600;
            const y = r() * 400;
            const f = ['#fa5f31', '#de3762', '#ffb880', '#3e7bfa', '#2b8a5f', '#7b4fb0', '#f2b134'][Math.floor(r() * 7)];
            const turn = `rotate(${Math.floor(r() * 180)} ${x} ${y})`;
            const k = Math.floor(r() * 4);
            return k === 0 ? <circle key={i} cx={x} cy={y} r="8" fill={f} /> : k === 1 ? <rect key={i} x={x} y={y} width="30" height="10" rx="3" fill={f} transform={turn} /> : k === 2 ? <path key={i} d={`M${x} ${y} q9 -16 18 0 t18 0 t18 0`} fill="none" stroke={f} strokeWidth="6" strokeLinecap="round" transform={turn} /> : <rect key={i} x={x} y={y} width="15" height="15" rx="4" fill={f} transform={turn} />;
          })}
        </>
      );
    default:
      // Their own colour, with the same pixels as the mark.
      return (
        <>
          <rect width="1600" height="400" fill={color} />
          {times(90, (i) => <rect key={i} x={Math.floor((1 - r() ** 1.5 * .8) * 20) * 80 + 5} y={Math.floor(r() * 5) * 80 + 5} width="70" height="70" rx="21" fill="#fff" opacity={.05 + r() * .2} />)}
        </>
      );
  }
}

export const Banner = memo(function Banner({ cover, color, className = '' }: { cover?: string; color: string; className?: string }) {
  const g = `bn${useId().replace(/\W/g, '')}`;
  const preset = cover?.startsWith('preset:') ? BANNERS.find((b) => b.id === cover.slice(7)) : undefined;
  const own = preset && preset.kind !== 'drawn' ? `/banners/${preset.id}.jpg` : cover && !preset ? pictures.src(cover) : undefined;
  if (own) return <div className={`pf-banner ${className}`}><img src={own} alt="" draggable={false} decoding="async" loading="lazy" /></div>;
  return (
    <div className={`pf-banner ${className}`}>
      <svg viewBox="0 0 1600 400" preserveAspectRatio="xMidYMid slice" aria-hidden>{scene(preset?.id ?? '', g, color)}</svg>
    </div>
  );
});
