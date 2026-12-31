// A whiteboard page, or part of it, as a PNG. Drawn from the shapes themselves on a canvas in the light colours, so it
// looks the same whoever saves it and needs nothing from the screen.
import { pictures } from '../../pictures.ts';
import { mindLines } from '../../mindmap.ts';
import { around } from '../../boardArrange.ts';
import { arrowRoute, bounds, isContainer, routeMiddle, type Shape } from '../../whiteboard.ts';
import { corners, FILL, FONT_SIZE, KIND_LABEL, LINE, MARK, smooth, textColor } from './boardLook.tsx';

const INK = '#1f1f1f';
const PAPER = '#f6f6f4';
const PAD = 40;
const MAX_SIDE = 8000;
const MAX_AREA = 40_000_000;
const real = (c: string) => (c.startsWith('var(') ? INK : c);

const load = (src: string) => new Promise<HTMLImageElement | null>((done) => {
  const img = new Image();
  // Without the other site's leave a picture would lock the canvas, so then its name is drawn instead.
  img.crossOrigin = 'anonymous';
  const late = window.setTimeout(() => done(null), 8000);
  img.onload = () => { window.clearTimeout(late); done(img); };
  img.onerror = () => { window.clearTimeout(late); done(null); };
  img.src = src;
});

function linesOf(c: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/(?<=\s)/)) {
      if (!line || c.measureText((line + word).trimEnd()).width <= width) line += word;
      else { out.push(line.trimEnd()); line = word; }
      // A word wider than the box is cut where it no longer fits.
      while (line.length > 1 && c.measureText(line.trimEnd()).width > width) {
        let n = line.length - 1;
        while (n > 1 && c.measureText(line.slice(0, n)).width > width) n -= 1;
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

export async function boardPicture(list: Shape[], shapes: Record<string, Shape>, family: string): Promise<Blob | null> {
  if (!list.length) return null;
  const area = around(list.map((s) => { const b = bounds(s, shapes); return isContainer(s.kind) ? { ...b, y: b.y - 28, h: b.h + 28 } : b; }));
  const w = area.w + PAD * 2;
  const h = area.h + PAD * 2;
  const scale = Math.min(2, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_AREA / (w * h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const c = canvas.getContext('2d');
  if (!c) return null;
  const images = new Map(await Promise.all(list.filter((s) => s.kind === 'image' || s.kind === 'embed').map(async (s) => {
    const src = pictures.src(s.url);
    return [s.id, src ? await load(src) : null] as const;
  })));
  c.fillStyle = PAPER;
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.scale(scale, scale);
  c.translate(PAD - area.x, PAD - area.y);
  c.lineJoin = 'round';
  c.lineCap = 'round';

  const box = (s: Shape, r: number) => { const p = new Path2D(); p.roundRect(s.x, s.y, s.w, s.h, Math.min(r, s.w / 2, s.h / 2)); return p; };
  const paint = (p: Path2D, fill: string, line: string, width: number) => {
    if (fill !== 'transparent') { c.fillStyle = real(fill); c.fill(p); }
    if (line !== 'transparent' && width) { c.strokeStyle = real(line); c.lineWidth = width; c.stroke(p); }
  };
  const words = (text: string, at: { x: number; y: number; w: number; h: number }, o: { size: number; color: string; weight?: number; italic?: boolean; font?: string; align?: Shape['align']; middle?: boolean; pad?: number }) => {
    const pad = o.pad ?? 0;
    c.save();
    c.beginPath();
    c.rect(at.x, at.y, at.w, at.h);
    c.clip();
    c.font = `${o.italic ? 'italic ' : ''}${o.weight ?? 400} ${o.size}px ${o.font ?? family}`;
    c.fillStyle = real(o.color);
    c.textBaseline = 'middle';
    const align = o.align ?? 'left';
    c.textAlign = align;
    const rows = linesOf(c, text, Math.max(1, at.w - pad * 2));
    const step = o.size * 1.3;
    const x = align === 'left' ? at.x + pad : align === 'right' ? at.x + at.w - pad : at.x + at.w / 2;
    const top = o.middle ? Math.max(at.y + pad, at.y + (at.h - rows.length * step) / 2) : at.y + pad;
    rows.forEach((row, i) => c.fillText(row, x, top + step * (i + 0.5)));
    c.restore();
  };

  const drawn = new Set(list.map((s) => s.id));
  for (const l of mindLines(shapes)) if (drawn.has(l.id)) paint(new Path2D(l.d), 'transparent', LINE[l.color === 'none' || l.color === 'white' ? 'gray' : l.color], 3);
  for (const s of [...list].sort((a, b) => a.z - b.z)) {
    const line = LINE[s.stroke];
    c.save();
    c.setLineDash(s.dashed ? [8, 6] : []);
    const edge = s.stroke === 'none' ? 0 : 2;
    if (s.kind === 'rect') paint(box(s, 12), FILL[s.fill], line, edge);
    else if (s.kind === 'mind') paint(box(s, 24), FILL[s.fill], line, edge);
    else if (s.kind === 'ellipse') { const p = new Path2D(); p.ellipse(s.x + s.w / 2, s.y + s.h / 2, s.w / 2, s.h / 2, 0, 0, Math.PI * 2); paint(p, FILL[s.fill], line, edge); }
    else if (s.kind === 'diamond' || s.kind === 'triangle') paint(new Path2D(`M${corners(s).split(' ').join('L')}Z`), FILL[s.fill], line, edge);
    else if (s.kind === 'sticky') { c.shadowColor = 'rgba(0,0,0,.18)'; c.shadowBlur = 8 * scale; c.shadowOffsetY = 3 * scale; paint(box(s, 4), s.fill === 'none' ? '#ffffff' : FILL[s.fill], 'transparent', 0); }
    else if (s.kind === 'frame') paint(box(s, 6), s.fill === 'none' ? 'rgba(255,255,255,.55)' : FILL[s.fill], line, 1.5);
    else if (s.kind === 'section') {
      if (s.fill !== 'none') { c.globalAlpha = 0.38; paint(box(s, 14), FILL[s.fill], 'transparent', 0); }
      c.globalAlpha = 0.55;
      paint(box(s, 14), 'transparent', LINE[s.stroke === 'none' ? s.fill : s.stroke], 1.5);
    } else if (s.kind === 'draw') {
      if (s.marker) c.globalAlpha = 0.45;
      paint(new Path2D(smooth((s.points ?? []).map(([x, y]) => [x + s.x, y + s.y]))), 'transparent', s.marker ? MARK[s.stroke] : s.stroke === 'none' ? INK : line, s.marker ? 20 : 3);
    } else if (s.kind === 'arrow') {
      const route = arrowRoute(s, shapes);
      const color = s.stroke === 'none' ? INK : line;
      paint(new Path2D(`M${route.map((p) => p.join(' ')).join('L')}`), 'transparent', color, 3);
      if (s.head) {
        const [bx, by] = route[route.length - 1];
        const [ax, ay] = route[route.length - 2];
        c.setLineDash([]);
        c.save();
        c.translate(bx, by);
        c.rotate(Math.atan2(by - ay, bx - ax));
        paint(new Path2D('M3 0L-12 -7.5L-12 7.5Z'), color, 'transparent', 0);
        c.restore();
      }
    } else if (s.kind === 'image' && images.get(s.id)) {
      // It fills its box, as on the board; what sticks out is cut off.
      const img = images.get(s.id)!;
      const k = Math.max(s.w / img.naturalWidth, s.h / img.naturalHeight);
      c.clip(box(s, 6));
      c.drawImage(img, s.x + (s.w - img.naturalWidth * k) / 2, s.y + (s.h - img.naturalHeight * k) / 2, img.naturalWidth * k, img.naturalHeight * k);
    } else if (s.kind === 'image' || s.kind === 'file' || s.kind === 'embed' || s.kind === 'data') {
      paint(box(s, 12), '#ffffff', 'rgba(0,0,0,.14)', 1);
      const cover = images.get(s.id);
      const foot = cover ? { x: s.x, y: s.y + s.h - 60, w: s.w, h: 60 } : s;
      if (cover && s.h > 80) {
        const room = s.h - 60;
        const k = Math.max(s.w / cover.naturalWidth, room / cover.naturalHeight);
        c.save();
        c.clip(box(s, 12));
        c.beginPath();
        c.rect(s.x, s.y, s.w, room);
        c.clip();
        c.drawImage(cover, s.x + (s.w - cover.naturalWidth * k) / 2, s.y + (room - cover.naturalHeight * k) / 2, cover.naturalWidth * k, cover.naturalHeight * k);
        c.restore();
      }
      words([s.text || KIND_LABEL[s.kind], s.note].filter(Boolean).join('\n'), foot, { size: 14, color: INK, weight: 600, middle: true, pad: 12, align: 'center' });
    }
    c.restore();

    if (!s.text) continue;
    if (s.kind === 'section') words(s.text, { x: s.x + 16, y: s.y + 12, w: Math.max(1, s.w - 32), h: 30 }, { size: 20, weight: 700, color: INK });
    else if (s.kind === 'frame') words(s.text, { x: s.x + 2, y: s.y - 24, w: Math.max(200, s.w), h: 20 }, { size: 13, weight: 600, color: '#5f5f5f' });
    else if (s.kind === 'stamp') words(s.text, { x: s.x - s.w, y: s.y - s.h / 2, w: s.w * 3, h: s.h * 2 }, { size: s.h * 0.82, color: INK, align: 'center', middle: true });
    else if (s.kind === 'arrow') {
      const m = routeMiddle(arrowRoute(s, shapes));
      c.font = `600 14px ${family}`;
      const wide = Math.min(180, c.measureText(s.text).width + 18);
      const p = new Path2D();
      p.roundRect(m.x - wide / 2, m.y - 12, wide, 24, 8);
      paint(p, PAPER, 'transparent', 0);
      words(s.text, { x: m.x - wide / 2, y: m.y - 12, w: wide, h: 24 }, { size: 14, weight: 600, color: INK, align: 'center', middle: true });
    } else if (s.kind === 'rect' || s.kind === 'ellipse' || s.kind === 'diamond' || s.kind === 'triangle' || s.kind === 'mind' || s.kind === 'sticky' || s.kind === 'text') {
      const at = s.kind === 'triangle' ? { x: s.x + s.w * 0.18, y: s.y + s.h * 0.4, w: s.w * 0.64, h: s.h * 0.6 } : s;
      words(s.text, at, {
        size: FONT_SIZE[s.size] * (s.font === 'heading' ? 1.25 : 1), weight: s.bold || s.font === 'heading' ? 700 : 400, italic: s.italic, color: textColor(s), align: s.align,
        font: s.font === 'mono' ? 'ui-monospace, Menlo, Consolas, monospace' : s.font === 'hand' ? '"Segoe Print", "Bradley Hand", "Comic Sans MS", cursive' : family,
        middle: s.kind !== 'sticky' && s.kind !== 'text', pad: s.kind === 'sticky' ? 16 : s.kind === 'text' ? 2 : 10,
      });
    }
  }
  return new Promise((done) => canvas.toBlob(done, 'image/png'));
}
