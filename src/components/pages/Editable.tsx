// One editable run of rich text. The DOM is the source of truth while someone types (so the caret never
// jumps); it is only rewritten when the text changed from outside, e.g. a teammate's edit.
import { useLayoutEffect, useRef, type ClipboardEvent as ReactClipboardEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { TEXTY, formatDateId, formatRange, hasFlag, inlineMarkdown, parseMarkdown, plain, replaceRange, richLength, sameRich, setColor, setLink, tableDraft, tidy, trigger, type Draft } from '../../editor.ts';
import type { Rich } from '../../types.ts';
import { promptDialog } from '../../dialogs.ts';

const linkProblem = (url: string) => (/^(https?:\/\/|mailto:)\S+/i.test(url.trim()) ? '' : 'Start the link with https://, http:// or mailto:');

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export type MentionLabel = (m: NonNullable<Rich['mention']>, fallback: string) => string;

function toHtml(spans: Rich[], label?: MentionLabel): string {
  let html = '';
  for (const s of spans) {
    if (s.mention) {
      const text = label ? label(s.mention, s.t) : s.t;
      html += `<span class="pg-mention ${s.mention.kind}" data-m="${esc(`${s.mention.kind}:${s.mention.id}`)}" contenteditable="false">${esc(text)}</span>`;
      continue;
    }
    let part = esc(s.t).replace(/\n/g, '<br>');
    if (s.c) part = `<code>${part}</code>`;
    if (s.s) part = `<s>${part}</s>`;
    if (s.u) part = `<u>${part}</u>`;
    if (s.i) part = `<i>${part}</i>`;
    if (s.b) part = `<b>${part}</b>`;
    if (s.color) part = `<span class="tc-${esc(s.color)}" data-c="${esc(s.color)}">${part}</span>`;
    if (s.link) part = `<a href="${esc(s.link)}" target="_blank" rel="noopener noreferrer">${part}</a>`;
    html += part;
  }
  // A trailing line break needs a second one to show.
  return plain(spans).endsWith('\n') ? `${html}<br>` : html;
}

function walk(node: Node, ctx: Partial<Rich>, out: Rich[]): void {
  if (node.nodeType === 3) {
    out.push({ ...ctx, t: node.nodeValue ?? '' });
    return;
  }
  if (!(node instanceof HTMLElement)) return;
  if (node.tagName === 'BR') {
    out.push({ ...ctx, t: '\n' });
    return;
  }
  if (node.dataset.m) {
    const [kind, ...rest] = node.dataset.m.split(':');
    if (kind === 'user' || kind === 'page' || kind === 'date') out.push({ t: node.textContent ?? '', mention: { kind, id: rest.join(':') } });
    return;
  }
  const next: Partial<Rich> = { ...ctx };
  switch (node.tagName) {
    case 'B': case 'STRONG': next.b = 1; break;
    case 'I': case 'EM': next.i = 1; break;
    case 'U': next.u = 1; break;
    case 'S': case 'STRIKE': case 'DEL': next.s = 1; break;
    case 'CODE': next.c = 1; break;
    case 'A': {
      const href = node.getAttribute('href');
      if (href) next.link = href;
      break;
    }
  }
  if (node.dataset.c) next.color = node.dataset.c;
  // Browsers wrap a new line in a div or p; that is a line break for us.
  if ((node.tagName === 'DIV' || node.tagName === 'P') && out.length) out.push({ t: '\n' });
  node.childNodes.forEach((c) => walk(c, next, out));
}

const SKIP = new Set(['SCRIPT', 'STYLE', 'META', 'TITLE', 'LINK', 'NOSCRIPT', 'TEMPLATE', 'BUTTON', 'SVG', 'svg', 'HEAD']);
const BREAKS = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'ASIDE', 'NAV', 'FIGURE', 'FIGCAPTION', 'DL', 'DT', 'DD', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'TABLE', 'ADDRESS', 'DETAILS', 'SUMMARY']);

// Formatted text from another app or web page, as blocks. The HTML is parsed into a document that is never shown
// (nothing in it loads or runs), and only text, styles and safe links are read from it.
function draftsFromHtml(html: string): Draft[] {
  const out: Draft[] = [];
  let line: Rich[] = [];
  type At = Pick<Draft, 'type' | 'depth' | 'checked'>;
  const flush = (at: At) => {
    const spans = tidy(line);
    line = [];
    if (spans.length) spans[0].t = spans[0].t.trimStart();
    if (spans.length) spans[spans.length - 1].t = spans[spans.length - 1].t.trimEnd();
    const text = tidy(spans);
    if (text.length) out.push({ ...at, text });
  };
  const visit = (node: Node, ctx: Partial<Rich>, at: At) => {
    if (node.nodeType === 3) {
      const t = (node.nodeValue ?? '').replace(/[\s\u00a0]+/g, ' ');
      if (t !== ' ' || line.length) line.push({ ...ctx, t });
      return;
    }
    if (node.nodeType !== 1 || SKIP.has(node.nodeName)) return;
    const el = node as HTMLElement;
    const tag = el.tagName;
    if (el.dataset.m && el.classList.contains('pg-mention')) return walk(el, {}, line);
    const kids = (c: Partial<Rich>, a: At) => el.childNodes.forEach((n) => visit(n, c, a));
    if (tag === 'BR') return at.type === 'text' ? flush(at) : void line.push({ ...ctx, t: '\n' });
    if (tag === 'HR') { flush(at); out.push({ type: 'divider', text: [], depth: 0 }); return; }
    if (tag === 'PRE') { flush(at); out.push({ type: 'code', text: [{ t: (el.textContent ?? '').replace(/\n$/, '') }], language: 'plain', depth: 0 }); return; }
    if (tag === 'TABLE') {
      flush(at);
      const rows = [...el.querySelectorAll('tr')].filter((r) => r.closest('table') === el).map((r) => [...r.children].map((c) => (c.textContent ?? '').replace(/\s+/g, ' ').trim()));
      // A one-cell table is a page's layout, not a table.
      if (rows.length && rows.some((r) => r.length > 1)) out.push(tableDraft(rows));
      else { kids(ctx, at); flush(at); }
      return;
    }
    const h = /^H([1-6])$/.exec(tag);
    if (h) { const a: At = { type: (['h1', 'h2', 'h3'] as const)[Math.min(3, Number(h[1])) - 1], depth: 0 }; flush(at); kids({}, a); flush(a); return; }
    if (tag === 'LI') {
      flush(at);
      const box = el.querySelector<HTMLInputElement>('input[type="checkbox"]');
      const mine = box?.closest('li') === el ? box : null;
      const a: At = mine ? { type: 'todo', checked: mine.hasAttribute('checked'), depth: at.depth } : { type: el.parentElement?.tagName === 'OL' ? 'number' : 'bullet', depth: at.depth };
      kids(ctx, a);
      flush(a);
      return;
    }
    if (BREAKS.has(tag)) {
      flush(at);
      const list = tag === 'UL' || tag === 'OL';
      const a: At = tag === 'BLOCKQUOTE' ? { type: 'quote', depth: 0 } : list ? { ...at, depth: el.parentElement?.closest('ul, ol') ? at.depth + 1 : 0 } : at;
      kids(ctx, a);
      flush(a);
      return;
    }
    const next: Partial<Rich> = { ...ctx };
    const on = (k: 'b' | 'i' | 'u' | 's' | 'c', yes: boolean) => { if (yes) next[k] = 1; else delete next[k]; };
    if (tag === 'B' || tag === 'STRONG') on('b', true);
    if (tag === 'I' || tag === 'EM') on('i', true);
    if (tag === 'U') on('u', true);
    if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') on('s', true);
    if (tag === 'CODE' || tag === 'KBD') on('c', true);
    // Google Docs and Word write bold as a style, and wrap everything in a <b> that is not bold.
    const { fontWeight: w, fontStyle } = el.style;
    if (w) on('b', w === 'bold' || Number(w) >= 600);
    if (fontStyle) on('i', fontStyle === 'italic');
    if (/line-through/.test(el.style.textDecoration)) on('s', true);
    const href = tag === 'A' ? el.getAttribute('href') ?? '' : '';
    if (/^(https?:\/\/|mailto:)/i.test(href)) next.link = href;
    kids(next, at);
  };
  new DOMParser().parseFromString(html, 'text/html').body.childNodes.forEach((n) => visit(n, {}, { type: 'text', depth: 0 }));
  flush({ type: 'text', depth: 0 });
  return out;
}

function fromDom(el: HTMLElement): Rich[] {
  const out: Rich[] = [];
  el.childNodes.forEach((c) => walk(c, {}, out));
  // One trailing <br> is the browser's caret placeholder, not a typed line break.
  const last = el.lastChild;
  if (last && last.nodeName === 'BR' && out.length && out[out.length - 1].t === '\n') {
    const prev = last.previousSibling;
    if (!prev || prev.nodeName !== 'BR') out.pop();
  }
  return tidy(out);
}

const textLen = (n: Node): number => (n.nodeType === 3 ? (n.nodeValue ?? '').length : n.nodeName === 'BR' ? 1 : n.childNodes.length && !(n as HTMLElement).dataset?.m ? [...n.childNodes].reduce((t, c) => t + textLen(c), 0) : (n.textContent ?? '').length);

function lengthBefore(root: HTMLElement, node: Node, off: number): number {
  let total = 0;
  let done = false;
  const visit = (n: Node) => {
    if (done) return;
    if (n === node) {
      if (n.nodeType === 3) total += off;
      else for (let i = 0; i < off; i++) total += textLen(n.childNodes[i]);
      done = true;
      return;
    }
    if (n.nodeType === 3) total += (n.nodeValue ?? '').length;
    else if (n.nodeName === 'BR') total += 1;
    else if ((n as HTMLElement).dataset?.m) total += (n.textContent ?? '').length;
    else n.childNodes.forEach(visit);
  };
  root.childNodes.forEach(visit);
  return total;
}

export function selectionIn(el: HTMLElement): { start: number; end: number } | null {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!el.contains(r.startContainer) || !el.contains(r.endContainer)) return null;
  return { start: lengthBefore(el, r.startContainer, r.startOffset), end: lengthBefore(el, r.endContainer, r.endOffset) };
}

function pointAt(el: HTMLElement, offset: number): { node: Node; off: number } {
  let acc = 0;
  let found: { node: Node; off: number } | null = null;
  const visit = (n: Node, parent: Node, index: number) => {
    if (found) return;
    if (n.nodeType === 3) {
      const len = (n.nodeValue ?? '').length;
      if (offset <= acc + len) found = { node: n, off: offset - acc };
      acc += len;
    } else if (n.nodeName === 'BR') {
      if (offset <= acc) found = { node: parent, off: index };
      acc += 1;
    } else if ((n as HTMLElement).dataset?.m) {
      const len = (n.textContent ?? '').length;
      if (offset <= acc) found = { node: parent, off: index };
      else if (offset <= acc + len) found = { node: parent, off: index + 1 };
      acc += len;
    } else {
      n.childNodes.forEach((c, i) => visit(c, n, i));
    }
  };
  el.childNodes.forEach((c, i) => visit(c, el, i));
  return found ?? { node: el, off: el.childNodes.length };
}

export function setSelection(el: HTMLElement, start: number, end = start): void {
  const sel = window.getSelection();
  if (!sel) return;
  const a = pointAt(el, start);
  const b = start === end ? a : pointAt(el, end);
  const r = document.createRange();
  r.setStart(a.node, a.off);
  r.setEnd(b.node, b.off);
  sel.removeAllRanges();
  sel.addRange(r);
}

// Whether the caret is on the first or last visual line, for arrow keys that cross into the next block.
export function caretLine(el: HTMLElement): { first: boolean; last: boolean } {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return { first: true, last: true };
  const rects = sel.getRangeAt(0).getClientRects();
  const box = el.getBoundingClientRect();
  const caret = rects.length ? rects[rects.length - 1] : (sel.anchorNode instanceof Element ? sel.anchorNode.getBoundingClientRect() : box);
  const style = getComputedStyle(el);
  const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5;
  // Headings have their space above inside the box.
  return { first: caret.top - box.top - (parseFloat(style.paddingTop) || 0) < line * 0.9, last: box.bottom - caret.bottom - (parseFloat(style.paddingBottom) || 0) < line * 0.9 };
}

export interface CaretInfo { spans: Rich[]; start: number; end: number; el: HTMLElement }

export interface EditableProps {
  text: Rich[];
  editable: boolean;
  placeholder?: string;
  className?: string;
  // What the box is, for a screen reader.
  name?: string;
  multiline?: boolean;
  label: MentionLabel;
  blockId: string;
  onChange: (spans: Rich[], caret: number) => void;
  // Return true when the key was handled and the editor should do nothing more.
  onKey?: (e: ReactKeyboardEvent<HTMLElement>, info: CaretInfo) => boolean | void;
  onTrigger?: (t: ReturnType<typeof trigger>, el: HTMLElement) => void;
  onPasteBlocks?: (drafts: Draft[], info: CaretInfo) => void;
  onFocus?: () => void;
  register: (id: string, el: HTMLElement | null) => void;
}

export function Editable(p: EditableProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  // An input method (Japanese, Chinese, accents) is mid-word: rewriting the text now would break the word being formed.
  const composing = useRef(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || composing.current) return;
    const dom = fromDom(el);
    if (sameRich(dom, p.text) && el.dataset.ready) return;
    const focused = document.activeElement === el;
    const sel = focused ? selectionIn(el) : null;
    el.innerHTML = toHtml(p.text, p.label);
    el.dataset.ready = '1';
    if (focused && sel) setSelection(el, Math.min(sel.start, richLength(p.text)), Math.min(sel.end, richLength(p.text)));
  });

  const info = (): CaretInfo | null => {
    const el = ref.current;
    if (!el) return null;
    const s = selectionIn(el) ?? { start: 0, end: 0 };
    return { spans: fromDom(el), start: s.start, end: s.end, el };
  };

  // Re-draws the DOM from a model change and puts the selection back.
  const commit = (spans: Rich[], start: number, end = start) => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = toHtml(spans, p.label);
    setSelection(el, start, end);
    p.onChange(spans, end);
  };

  const onInput = () => {
    if (composing.current) return;
    const i = info();
    if (!i) return;
    // Browsers leave a <br> behind in an emptied line, which would hide the placeholder.
    if (!i.spans.length && i.el.firstChild) {
      i.el.innerHTML = '';
      setSelection(i.el, 0);
    }
    const md = inlineMarkdown(i.spans, i.end);
    if (md) {
      commit(md.spans, md.caret);
      return;
    }
    p.onChange(i.spans, i.end);
    p.onTrigger?.(trigger(plain(i.spans), i.end), i.el);
  };

  const format = (flag: 'b' | 'i' | 'u' | 's' | 'c') => {
    const i = info();
    if (!i || i.start === i.end) return;
    commit(formatRange(i.spans, i.start, i.end, flag, !hasFlag(i.spans, i.start, i.end, flag)), i.start, i.end);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const i = info();
    if (!i) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      const map: Record<string, 'b' | 'i' | 'u' | 'c'> = { b: 'b', i: 'i', u: 'u', e: 'c' };
      if (map[k] && !e.shiftKey) {
        e.preventDefault();
        format(map[k]);
        return;
      }
      if (k === 's' && e.shiftKey) {
        e.preventDefault();
        format('s');
        return;
      }
      if (k === 'k' && i.start !== i.end) {
        e.preventDefault();
        void promptDialog({ title: 'Add link', label: 'Link to', defaultValue: 'https://', confirmLabel: 'Add link', validate: linkProblem }).then((url) => {
          // The block may have changed while the dialog was open; only apply the link to the text it was meant for.
          if (url && ref.current && plain(fromDom(ref.current)) === plain(i.spans)) commit(setLink(i.spans, i.start, i.end, url.trim()), i.start, i.end);
        });
        return;
      }
    }
    if (p.multiline && e.key === 'Enter' && !mod) {
      e.preventDefault();
      document.execCommand('insertLineBreak');
      return;
    }
    if (e.key === 'Tab' && p.multiline && !e.shiftKey) {
      e.preventDefault();
      document.execCommand('insertText', false, '  ');
      return;
    }
    if (p.onKey?.(e, i)) return;
  };

  const onPaste = (e: ReactClipboardEvent<HTMLElement>) => {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    const i = info();
    if (!i) return;
    if (p.multiline) {
      document.execCommand('insertText', false, text);
      return;
    }
    // A link pasted over selected words links them.
    if (i.start !== i.end && /^(https?:\/\/|mailto:)\S+$/i.test(text.trim())) return commit(setLink(i.spans, i.start, i.end, text.trim()), i.start, i.end);
    const md = text ? parseMarkdown(text) : [];
    const html = e.clipboardData.getData('text/html');
    // Text written as Markdown, or copied out of a code editor, is read as text; its HTML is only colors.
    const asText = !html || e.clipboardData.types.includes('vscode-editor-data') || (md.length > 1 && md.some((d) => d.type !== 'text' && d.type !== 'number'));
    const drafts = asText ? md : draftsFromHtml(html);
    if (drafts.length > 1 || (drafts[0] && !TEXTY.has(drafts[0].type))) p.onPasteBlocks?.(drafts, i);
    else if (drafts[0] && !asText) {
      // The spaces around a copied word are part of what was copied.
      const spans = tidy([{ t: /^[ \t]/.test(text) ? ' ' : '' }, ...drafts[0].text, { t: /\S[ \t]+$/.test(text) ? ' ' : '' }]);
      commit(replaceRange(i.spans, i.start, i.end, spans), i.start + richLength(spans));
    }
    else if (text) document.execCommand('insertText', false, text.replace(/\s*\n\s*/g, ' '));
  };

  return (
    <div
      ref={(el) => {
        ref.current = el;
        p.register(p.blockId, el);
      }}
      className={`pg-edit ${p.className ?? ''}`}
      data-bid={p.blockId}
      data-ph={p.placeholder}
      contentEditable={p.editable}
      suppressContentEditableWarning
      spellCheck={!p.multiline}
      role="textbox"
      aria-label={p.name}
      aria-multiline={p.multiline ? true : undefined}
      onInput={onInput}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={() => { composing.current = false; onInput(); }}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onFocus={p.onFocus}
    />
  );
}

// The styles the whole selection already has, for the toolbar's pressed buttons.
export function selectionFlags(el: HTMLElement): string {
  const s = selectionIn(el);
  const spans = s && s.start !== s.end ? fromDom(el) : null;
  return spans ? (['b', 'i', 'u', 's', 'c'] as const).filter((f) => hasFlag(spans, s!.start, s!.end, f)).join('') : '';
}

// Used by the floating toolbar: applies one change to the selection of whatever block is being edited.
export function formatSelection(el: HTMLElement, action: { kind: 'flag'; flag: 'b' | 'i' | 'u' | 's' | 'c' } | { kind: 'link'; url: string | null } | { kind: 'color'; color: string }): void {
  const s = selectionIn(el);
  if (!s || s.start === s.end) return;
  const spans = fromDom(el);
  let next: Rich[];
  if (action.kind === 'flag') next = formatRange(spans, s.start, s.end, action.flag, !hasFlag(spans, s.start, s.end, action.flag));
  else if (action.kind === 'link') next = setLink(spans, s.start, s.end, action.url);
  else next = setColor(spans, s.start, s.end, action.color);
  el.innerHTML = toHtml(next);
  setSelection(el, s.start, s.end);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

export const dateLabel: MentionLabel = (m, fallback) => (m.kind === 'date' ? `@${formatDateId(m.id)}` : fallback);
