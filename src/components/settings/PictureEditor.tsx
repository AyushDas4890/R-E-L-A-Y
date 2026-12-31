// Cuts a picture to a banner or a photo before it is sent: drag to move, a slider or the wheel for size. What leaves
// the browser is a small new picture, without the place and camera details a phone writes into the original.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { PICTURES, type PictureKind } from '../../profile.ts';
import { trapTab } from '../../trapTab.ts';

export interface Cut { name: string; type: string; size: number; dataUrl: string }

const sizeOfUrl = (u: string) => Math.floor((u.length - u.indexOf(',') - 1) * 0.75);

export function PictureEditor({ kind, file, onDone, onClose }: { kind: PictureKind; file: File; onDone: (cut: Cut) => void; onClose: () => void }) {
  const { w: W, h: H } = PICTURES[kind];
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(1);
  // The middle of the frame, as a share of the picture.
  const [mid, setMid] = useState({ x: 0.5, y: 0.5 });
  const frame = useRef<HTMLDivElement>(null);
  const from = useRef<{ x: number; y: number; mid: { x: number; y: number } } | null>(null);
  useEffect(() => {
    let live = true;
    const el = new Image();
    el.onload = () => live && (el.naturalWidth && el.naturalHeight ? setImg(el) : setFailed(true));
    el.onerror = () => live && setFailed(true);
    el.src = url;
    return () => { live = false; };
  }, [url]);
  // Not freed in the effect above: development runs effects twice, and the address has to last.
  useEffect(() => { frame.current?.focus(); }, [img]);

  const scale = img ? Math.max(W / img.naturalWidth, H / img.naturalHeight) * zoom : 1;
  const w = img ? img.naturalWidth * scale : W;
  const h = img ? img.naturalHeight * scale : H;
  // The picture always covers the frame.
  const hold = (m: { x: number; y: number }, ww = w, hh = h) => ({ x: Math.min(1 - W / 2 / ww, Math.max(W / 2 / ww, m.x)), y: Math.min(1 - H / 2 / hh, Math.max(H / 2 / hh, m.y)) });
  const at = hold(mid);
  const left = W / 2 - at.x * w;
  const top = H / 2 - at.y * h;
  const move = (dx: number, dy: number, start = at) => setMid(hold({ x: start.x - dx / w, y: start.y - dy / h }));
  const size = (z: number) => setZoom(Math.min(4, Math.max(1, z)));

  const down = (e: PointerEvent) => { e.currentTarget.setPointerCapture(e.pointerId); from.current = { x: e.clientX, y: e.clientY, mid: at }; };
  const drag = (e: PointerEvent) => {
    if (!from.current || !frame.current) return;
    const k = W / frame.current.clientWidth;
    move((e.clientX - from.current.x) * k, (e.clientY - from.current.y) * k, from.current.mid);
  };
  const keys = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 80 : 20;
    const by = ({ ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] } as Record<string, [number, number]>)[e.key];
    if (by) move(...by);
    else if (e.key === '+' || e.key === '=') size(zoom * 1.1);
    else if (e.key === '-') size(zoom / 1.1);
    else return;
    e.preventDefault();
  };
  // React's own wheel listener can't stop the page from scrolling.
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); sizeRef.current(zoomRef.current * Math.exp(-e.deltaY * 0.0015)); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [img]);

  const save = () => {
    if (!img) return;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const c = canvas.getContext('2d');
    if (!c) return setFailed(true);
    c.imageSmoothingQuality = 'high';
    // JPEG has no see-through parts.
    c.fillStyle = '#fff';
    c.fillRect(0, 0, W, H);
    c.drawImage(img, left, top, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    onDone({ name: `${kind}.jpg`, type: 'image/jpeg', size: sizeOfUrl(dataUrl), dataUrl });
  };
  const what = kind === 'cover' ? 'banner' : 'photo';
  return (
    <div className="st-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`st-editor ${kind}`} role="dialog" aria-modal="true" aria-label={`Place your ${what}`}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); onClose(); } else trapTab(e); }}>
        <h2>Place your {what}</h2>
        {failed ? <p className="field-error" role="alert">This picture can’t be opened here. Try a JPG, PNG or WebP.</p> : (
          <>
            <div ref={frame} className="st-crop" tabIndex={0} role="group" aria-label={`Your ${what}. Arrow keys move the picture, plus and minus change its size.`}
              style={{ aspectRatio: `${W} / ${H}` }} onPointerDown={down} onPointerMove={drag} onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }} onKeyDown={keys}>
              {img && <img src={url} alt="" draggable={false} style={{ width: `${(w / W) * 100}%`, height: `${(h / H) * 100}%`, left: `${(left / W) * 100}%`, top: `${(top / H) * 100}%` }} />}
              {kind === 'cover' && <i className="st-crop-photo" aria-hidden />}
            </div>
            <label className="st-zoom"><span>Size</span><input type="range" min={1} max={4} step={0.01} value={zoom} onChange={(e) => size(Number(e.target.value))} /></label>
            <p className="st-hint">{kind === 'cover' ? 'Drag to move it. Your photo covers the marked corner.' : 'Drag to move it.'}</p>
          </>
        )}
        <div className="st-editor-actions">
          <button type="button" className="ghost-btn" onClick={onClose}>Cancel</button>
          {!failed && <button type="button" className="send-btn" disabled={!img} onClick={save}>Use this {what}</button>}
        </div>
      </div>
    </div>
  );
}
