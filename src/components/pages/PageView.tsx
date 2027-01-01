// One open page: cover, icon, title, and the block editor. All edits go through usePageDoc.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as RKE, type ReactNode } from 'react';
import { useRelayCtx } from '../../ctx.ts';
import { cloneBlocks } from '../../../server/pages.ts';
import {
  BLOCK_CHOICES, LISTY, TEXTY, counts, dateChoices, draftsToBlocks, dropAfter, emptyBlock, filterChoices, formatDateId, headings, joinRich, lineShortcut, plain,
  replaceRange, richLength, splitRich, toMarkdown, type BlockChoice, type Draft,
} from '../../editor.ts';
import { findBlock, locateBlock, usePageDoc, type PageDocApi } from '../../pages-store.ts';
import type { Block, BlockOp, BlockType, PageNode, Rich } from '../../types.ts';
import { useDatabase } from '../../db-store.ts';
import { pictures } from '../../pictures.ts';
import { Icon } from '../Icon.tsx';
import { Glyph } from '../db/Cell.tsx';
import { DatabaseView } from '../db/DatabaseView.tsx';
import { RowProps } from '../db/RowProps.tsx';
import { usePopover } from '../ui/Popover.tsx';
import { ShareMenu } from './ShareMenu.tsx';
import { AssistantPanel, CommentsPanel, HistoryPanel, ago } from './SidePanels.tsx';
import { Editable, caretLine, formatSelection, selectionFlags, selectionIn, setSelection, type CaretInfo, type MentionLabel } from './Editable.tsx';
import { confirmDialog, promptDialog, toast, UNDO_SHOWN_MS } from '../../dialogs.ts';

const COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];
const COVERS = ['sunrise', 'ocean', 'forest', 'dusk', 'slate', 'rose', 'sand', 'mint'];
const EMOJI = ['📄', '📝', '📚', '📌', '📅', '✅', '🎯', '🚀', '💡', '🔥', '⭐', '🧠', '🛠️', '📊', '📈', '🗂️', '🧪', '🎨', '🎵', '🏠', '🌱', '🌍', '☕', '🍀', '🧩', '🔒', '❤️', '🎉', '📦', '🧭', '🪄', '🐛'];
const CALLOUT_ICONS = ['💡', '⚠️', '✅', '❗', 'ℹ️', '🔥', '📌', '🚧'];
const LINK = 'M9.5 14.5l5-5M11 6.5 12.5 5a4.2 4.2 0 0 1 6 6L17 12.5M13 17.5 11.5 19a4.2 4.2 0 0 1-6-6L7 11.5';
const NUMBER_MARK = (n: number) => `${n}.`;

type Popup =
  | { kind: 'slash' | 'mention' | 'link'; blockId: string; from: number; query: string; rect: DOMRect }
  | { kind: 'pages' | 'turn' | 'handle' | 'color' | 'callout'; blockId: string; rect: DOMRect; dbOnly?: boolean }
  | { kind: 'icon' | 'cover' | 'pageMenu'; rect: DOMRect };

interface Item { key: string; label: string; hint?: string; icon?: string; run: () => void; danger?: boolean; swatch?: string; wide?: boolean }

const copyText = (text: string, done: string) => {
  navigator.clipboard.writeText(text).then(() => toast(done), () => toast('The browser blocked copying.', 'error'));
};
const rectOf = (el: Element | null): DOMRect => (el ?? document.body).getBoundingClientRect();
function caretRect(el: HTMLElement): DOMRect {
  const sel = window.getSelection();
  const r = sel && sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null;
  return r && (r.width || r.height) ? r : el.getBoundingClientRect();
}

export function PageView({ pageId, onOpen, onGone }: { pageId: string; onOpen: (id: string) => void; onGone: () => void }) {
  const { snap, send, listen } = useRelayCtx();
  const doc = usePageDoc(pageId);
  const { blocks, meta, canEdit } = doc;
  const root = useRef<HTMLDivElement | null>(null);
  const els = useRef(new Map<string, HTMLElement>());
  const want = useRef<{ id: string; at: number | 'end' } | null>(null);
  const pendingSub = useRef<string | null>(null);
  const pendingDb = useRef<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  // A page id with a dot is a row of a database: `<database>.<row>`.
  const rowRef = pageId.includes('.') ? { dbId: pageId.split('.')[0], rowId: pageId.split('.')[1] } : null;
  const rowDb = useDatabase(rowRef?.dbId ?? null);
  // A row's title and icon live in the database, not on a page of their own.
  const patchMeta = (patch: Parameters<typeof doc.patchMeta>[0]): void => {
    if (!rowRef) return doc.patchMeta(patch);
    const tp = rowDb.db?.props.find((p) => p.type === 'title');
    if (patch.title !== undefined && tp) rowDb.updateRow(rowRef.rowId, { [tp.id]: patch.title });
    if (patch.icon !== undefined) rowDb.setIcon(rowRef.rowId, patch.icon);
  };
  const [popup, setPopup] = useState<Popup | null>(null);
  const [sel, setSel] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ from: string; over: string; below: boolean } | null>(null);
  const [bar, setBar] = useState<{ rect: DOMRect; el: HTMLElement } | null>(null);
  const [title, setTitle] = useState('');
  const [panel, setPanel] = useState<'comments' | 'history' | 'assistant' | null>(null);
  const [aboutBlock, setAboutBlock] = useState<string | null>(null);
  const share = usePopover();
  const titleFocus = useRef(false);

  const nodes = snap.pages;
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const me = snap.me;
  const label: MentionLabel = (m, fallback) => {
    if (m.kind === 'user') return `@${snap.users[m.id]?.name ?? fallback.replace(/^@/, '')}`;
    if (m.kind === 'page') return nodeById.get(m.id)?.title || fallback || 'Untitled';
    return `@${formatDateId(m.id)}`;
  };

  // Keep the title box in step with the server unless it is being typed in.
  useEffect(() => {
    if (!titleFocus.current) setTitle(meta?.title ?? '');
  }, [meta?.title]);
  // An untitled page opens with the caret in its title, so it gets a name right away (UI audit D6).
  const titleBox = useRef<HTMLHeadingElement | null>(null);
  const askedForTitle = useRef(false);
  useEffect(() => {
    if (askedForTitle.current || !meta || !canEdit || meta.title.trim()) return;
    askedForTitle.current = true;
    titleBox.current?.focus();
  }, [meta, canEdit]);
  // The first line of the page, for Enter and the arrow keys in the title, and the way back up.
  const enterBody = (tail = '') => {
    const first = blocks[0];
    if (!tail && first && els.current.has(first.id)) return focus(first.id, 0), doc.update(first.id, {});
    const nb = emptyBlock('text', { text: tail ? [{ t: tail }] : [] });
    insertAfter(null, null, nb);
    focus(nb.id, 0);
  };
  const enterTitle = () => {
    const el = titleBox.current;
    if (!el) return;
    el.focus();
    setSelection(el, Infinity);
  };

  // Access taken away while the page was open: leave it.
  useEffect(() => {
    if (doc.state === 'denied' && meta) onGone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.state]);

  // Shared with me while I was looking at "You don't have access": open it.
  const [asked, setAsked] = useState('');
  const shared = nodeById.has(pageId);
  useEffect(() => {
    if (shared && doc.state === 'denied' && !meta) send({ t: 'pageGet', id: pageId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared]);

  // Page created for a sub-page block I asked for.
  useEffect(
    () =>
      listen((ev) => {
        // A refused upload is not still on its way.
        if (ev.t === 'error') setUploading(null);
        else if (ev.t === 'pageUploaded' && ev.id === pageId) {
          setUploading(null);
          doc.update(ev.blockId, { url: ev.url, name: ev.name });
        } else if (ev.t === 'pageCreated' && pendingDb.current) {
          const id = pendingDb.current;
          pendingDb.current = null;
          doc.update(id, { type: 'database', pageId: ev.id, name: '' });
        } else if (ev.t === 'pageCreated' && pendingSub.current) {
          const id = pendingSub.current;
          pendingSub.current = null;
          doc.update(id, { type: 'subpage', pageId: ev.id });
        }
      }),
    [listen, doc.update],
  );

  // Move the caret where a change asked for it, once the new blocks are in the DOM.
  useEffect(() => {
    const w = want.current;
    if (!w) return;
    const el = els.current.get(w.id);
    if (!el) return;
    want.current = null;
    el.focus();
    setSelection(el, w.at === 'end' ? Infinity : w.at);
  });

  // Floating toolbar over a text selection.
  useEffect(() => {
    const onSel = () => {
      const s = window.getSelection();
      const el = s?.anchorNode instanceof Node ? (s.anchorNode.parentElement?.closest('.pg-edit[data-bid]') as HTMLElement | null) : null;
      if (!s || s.isCollapsed || !el || !root.current?.contains(el) || el.getAttribute('contenteditable') !== 'true') {
        setBar(null);
        return;
      }
      setBar({ rect: s.getRangeAt(0).getBoundingClientRect(), el });
    };
    document.addEventListener('selectionchange', onSel);
    // The bar is placed on the screen, so it follows the text when the page scrolls.
    const box = root.current;
    box?.addEventListener('scroll', onSel, { passive: true });
    return () => {
      document.removeEventListener('selectionchange', onSel);
      box?.removeEventListener('scroll', onSel);
    };
  }, [doc.state]);

  const register = (id: string, el: HTMLElement | null) => {
    if (el) els.current.set(id, el);
    else els.current.delete(id);
  };
  const focus = (id: string, at: number | 'end' = 'end') => {
    want.current = { id, at };
  };
  const order = () => [...(root.current?.querySelectorAll<HTMLElement>('.pg-edit[data-bid][contenteditable="true"]') ?? [])].map((e) => e.dataset.bid!);

  // ---- Block operations ----
  const insertAfter = (afterId: string | null, parentId: string | null, block: Block) => {
    doc.edit([{ op: 'insert', parent: parentId, after: afterId, block }]);
  };
  const parentOf = (id: string) => locateBlock(blocks, id);

  const setText = (id: string, text: Rich[]) => {
    const b = findBlock(blocks, id);
    if (b && JSON.stringify(b.text) !== JSON.stringify(text)) doc.update(id, { text });
  };

  const convert = (id: string, type: BlockType, extra: Partial<Block> = {}, text?: Rich[]) => {
    const patch: Partial<Block> = { type, ...extra };
    if (text) patch.text = text;
    if (type === 'todo' && extra.checked === undefined) patch.checked = false;
    doc.update(id, patch);
    // A block of another type is drawn anew: put the caret back in it, where it was.
    const el = els.current.get(id);
    if (el && document.activeElement === el) focus(id, selectionIn(el)?.start ?? 'end');
  };

  const remove = (id: string) => {
    const at = parentOf(id);
    const ids = order();
    const i = ids.indexOf(id);
    doc.edit([{ op: 'remove', id }]);
    const prev = ids[i - 1] ?? ids[i + 1];
    if (prev && prev !== id) focus(prev, 'end');
    void at;
  };

  const indent = (id: string) => {
    const at = parentOf(id);
    if (!at || at.index === 0) return;
    const prev = at.list[at.index - 1];
    doc.edit([{ op: 'move', id, parent: prev.id, after: prev.children.length ? prev.children[prev.children.length - 1].id : null }]);
    if (prev.type === 'toggle' && !prev.open) doc.update(prev.id, { open: true });
    focus(id);
  };
  const outdent = (id: string) => {
    const at = parentOf(id);
    if (!at?.parent) return;
    const up = parentOf(at.parent.id);
    doc.edit([{ op: 'move', id, parent: up?.parent?.id ?? null, after: at.parent.id }]);
    focus(id);
  };

  const duplicate = (id: string) => {
    const at = parentOf(id);
    if (!at) return;
    const [copy] = cloneBlocks([at.list[at.index]], doc.newId);
    insertAfter(id, at.parent?.id ?? null, copy);
  };

  const moveBy = (id: string, dir: -1 | 1) => {
    const at = parentOf(id);
    if (!at) return;
    const j = at.index + dir;
    if (j < 0 || j >= at.list.length) return;
    const after = dir === -1 ? (j > 0 ? at.list[j - 1].id : null) : at.list[j].id;
    doc.edit([{ op: 'move', id, parent: at.parent?.id ?? null, after }]);
    focus(id);
  };

  const pasteBlocks = (id: string, drafts: Draft[], info: CaretInfo) => {
    const b = findBlock(blocks, id);
    const at = parentOf(id);
    if (!b || !at) return;
    const parent = at.parent?.id ?? null;
    const head = splitRich(info.spans, info.start)[0];
    const tail = splitRich(info.spans, info.end)[1];
    const fresh = draftsToBlocks(drafts);
    const ops: BlockOp[] = [];
    // The first pasted line joins the text before the caret (and gives an empty line its type); the rest follow as blocks.
    const lead = fresh[0];
    const joins = TEXTY.has(lead.type);
    if (joins) {
      fresh.shift();
      const takes = !richLength(head) && (b.type === 'text' || !richLength(tail));
      ops.push({ op: 'update', id, baseRev: b.rev, patch: { text: joinRich(head, lead.text), ...(takes && lead.type !== 'text' ? { type: lead.type, ...(lead.type === 'todo' ? { checked: !!lead.checked } : {}) } : {}) } });
      let under = b.children.at(-1)?.id ?? null;
      for (const kid of lead.children) {
        ops.push({ op: 'insert', parent: id, after: under, block: kid });
        under = kid.id;
      }
    } else if (richLength(head) || b.children.length) ops.push({ op: 'update', id, baseRev: b.rev, patch: { text: head } });
    // The text after the caret goes on the end of the last pasted line.
    const last = fresh.at(-1);
    const lands = last && TEXTY.has(last.type) && !last.children.length ? last : null;
    let caret: [string, number] = joins ? [id, richLength(head) + richLength(lead.text)] : [id, richLength(head)];
    if (lands) {
      caret = [lands.id, richLength(lands.text)];
      lands.text = joinRich(lands.text, tail);
    } else if (!last && joins) {
      const own = ops[0];
      if (own.op === 'update') own.patch.text = joinRich(own.patch.text ?? [], tail);
    } else if (richLength(tail) || last) {
      const rest = emptyBlock('text', { text: tail });
      fresh.push(rest);
      caret = [rest.id, 0];
    }
    let after = id;
    for (const block of fresh) {
      ops.push({ op: 'insert', parent, after, block });
      after = block.id;
    }
    if (!joins && !richLength(head) && !b.children.length) ops.push({ op: 'remove', id });
    doc.edit(ops);
    focus(caret[0], caret[1]);
  };

  // ---- Keyboard ----
  // Out of a code block, where Enter only adds a line.
  const leaveDown = (b: Block) => {
    const nb = emptyBlock('text');
    insertAfter(b.id, parentOf(b.id)?.parent?.id ?? null, nb);
    focus(nb.id, 0);
  };
  const onKey = (b: Block) => (e: RKE<HTMLElement>, info: CaretInfo): boolean => {
    // Menu first.
    if (popup && (popup.kind === 'slash' || popup.kind === 'mention' || popup.kind === 'link') && popup.blockId === b.id) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setSel((s) => (items.length ? (s + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length : 0));
        return true;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && items[sel]) {
        e.preventDefault();
        items[sel].run();
        return true;
      }
      if (e.key === 'Escape') {
        setPopup(null);
        return true;
      }
    }
    const mod = e.ctrlKey || e.metaKey;
    const at = parentOf(b.id);
    if (mod && e.key === 'Enter') {
      e.preventDefault();
      if (b.type === 'todo') doc.update(b.id, { checked: !b.checked });
      else if (b.type === 'toggle') doc.update(b.id, { open: !b.open });
      else if (b.type === 'code' || b.type === 'equation') leaveDown(b);
      return true;
    }
    if (mod && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      duplicate(b.id);
      return true;
    }
    if (mod && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      moveBy(b.id, e.key === 'ArrowUp' ? -1 : 1);
      return true;
    }
    if (mod && e.shiftKey && /^Digit[0-9]$/.test(e.code)) {
      const types: BlockType[] = ['text', 'h1', 'h2', 'h3', 'todo', 'bullet', 'number', 'toggle', 'code', 'subpage'];
      const t = types[Number(e.code.slice(5))];
      if (t && t !== 'subpage') {
        e.preventDefault();
        convert(b.id, t, t === 'code' ? { language: 'plain' } : {});
        return true;
      }
    }
    if (e.key === 'Escape') {
      setPicked(b.id);
      (document.activeElement as HTMLElement | null)?.blur();
      root.current?.focus();
      return true;
    }
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      document.execCommand('insertLineBreak');
      return true;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const empty = richLength(b.text) === 0;
      if (empty && b.type !== 'text' && TEXTY.has(b.type)) {
        if (at?.parent) outdent(b.id);
        else convert(b.id, 'text');
        return true;
      }
      // Selected text is replaced by the break, as in any editor.
      const head = splitRich(b.text, info.start)[0];
      const tail = splitRich(b.text, info.end)[1];
      const keep = LISTY.has(b.type) ? b.type : 'text';
      const next = emptyBlock(keep as BlockType, { text: tail, ...(keep === 'todo' ? { checked: false } : {}) });
      const intoToggle = b.type === 'toggle' && b.open;
      doc.edit([
        ...(richLength(head) !== richLength(b.text) ? [{ op: 'update' as const, id: b.id, patch: { text: head }, baseRev: b.rev }] : []),
        { op: 'insert', parent: intoToggle ? b.id : (at?.parent?.id ?? null), after: intoToggle ? null : b.id, block: next },
      ]);
      focus(next.id, 0);
      return true;
    }
    if (e.key === 'Backspace' && info.start === 0 && info.end === 0) {
      if (b.type !== 'text') {
        e.preventDefault();
        convert(b.id, 'text');
        return true;
      }
      const ids = order();
      const prevId = ids[ids.indexOf(b.id) - 1];
      const prev = prevId ? findBlock(blocks, prevId) : null;
      if (at?.parent && at.index === 0) {
        e.preventDefault();
        outdent(b.id);
        return true;
      }
      // A block with no text of its own right above (a divider, an image, a table): the first Backspace picks it, the next removes it.
      const above = at && at.index > 0 ? at.list[at.index - 1] : null;
      if (above && !TEXTY.has(above.type)) {
        e.preventDefault();
        if (above.type === 'divider') doc.edit([{ op: 'remove', id: above.id }]);
        else {
          setPicked(above.id);
          root.current?.focus();
        }
        return true;
      }
      if (!prev && !rowRef) {
        e.preventDefault();
        if (richLength(b.text) === 0 && !b.children.length && blocks.length > 1) doc.edit([{ op: 'remove', id: b.id }]);
        enterTitle();
        return true;
      }
      if (prev && TEXTY.has(prev.type) && b.children.length === 0) {
        e.preventDefault();
        const at0 = richLength(prev.text);
        doc.edit([
          { op: 'update', id: prev.id, patch: { text: joinRich(prev.text, b.text) }, baseRev: prev.rev },
          { op: 'remove', id: b.id },
        ]);
        focus(prev.id, at0);
        return true;
      }
      if (prev && richLength(b.text) === 0) {
        e.preventDefault();
        remove(b.id);
        return true;
      }
      return false;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) outdent(b.id);
      else indent(b.id);
      return true;
    }
    if (e.key === 'ArrowUp' && !e.shiftKey && caretLine(info.el).first) {
      const ids = order();
      const prev = ids[ids.indexOf(b.id) - 1];
      if (prev) {
        e.preventDefault();
        focus(prev, 'end');
        doc.update(b.id, {}); // re-render to apply the focus request
        els.current.get(prev)?.focus();
        const pe = els.current.get(prev);
        if (pe) setSelection(pe, Infinity);
        want.current = null;
        return true;
      }
      e.preventDefault();
      enterTitle();
      return true;
    }
    if (e.key === 'ArrowDown' && !e.shiftKey && caretLine(info.el).last) {
      const ids = order();
      const next = ids[ids.indexOf(b.id) + 1];
      if (next) {
        e.preventDefault();
        const ne = els.current.get(next);
        ne?.focus();
        if (ne) setSelection(ne, 0);
        return true;
      }
      if (b.type === 'code' || b.type === 'equation') {
        e.preventDefault();
        leaveDown(b);
        return true;
      }
    }
    return false;
  };

  // ---- Typing: block shortcuts, and the / and @ menus ----
  const onChange = (b: Block) => (spans: Rich[]) => {
    const text = plain(spans);
    const sc = b.type === 'text' ? lineShortcut(text) : null;
    if (sc && (sc.type !== 'code' || text.startsWith('```'))) {
      convert(b.id, sc.type, { ...(sc.checked !== undefined ? { checked: sc.checked } : {}), ...(sc.language ? { language: sc.language } : sc.type === 'code' ? { language: 'plain' } : {}) }, sc.rest ? [{ t: sc.rest }] : []);
      setPopup(null);
      focus(b.id, sc.rest.length);
      return;
    }
    setText(b.id, spans);
    doc.presence(b.id);
  };

  const onTrigger = (b: Block) => (t: ReturnType<typeof import('../../editor.ts').trigger>, el: HTMLElement) => {
    if (!t) {
      if (popup && 'blockId' in popup && popup.blockId === b.id && (popup.kind === 'slash' || popup.kind === 'mention' || popup.kind === 'link')) setPopup(null);
      return;
    }
    setSel(0);
    setPopup({ kind: t.kind === '/' ? 'slash' : t.kind === '@' ? 'mention' : 'link', blockId: b.id, from: t.from, query: t.query, rect: caretRect(el) });
  };

  const items: Item[] = useMemo(() => {
    if (!popup) return [];
    const close = () => setPopup(null);
    const withBlock = <T,>(fn: (b: Block) => T): T | undefined => {
      if (!('blockId' in popup)) return undefined;
      const b = findBlock(blocks, popup.blockId);
      return b ? fn(b) : undefined;
    };
    if (popup.kind === 'slash') {
      return filterChoices(BLOCK_CHOICES, popup.query).map((c) => ({
        key: c.label, label: c.label, hint: c.hint, // Closed first: some choices open a menu of their own (which page, which database).
        run: () => { close(); withBlock((b) => runChoice(b, c, popup.from, popup.query)); },
      }));
    }
    if (popup.kind === 'mention' || popup.kind === 'link') {
      const q = popup.query.toLowerCase();
      const list: Item[] = [];
      const put = (kind: 'user' | 'page' | 'date', id: string, text: string, labelText: string, hint: string) => {
        list.push({ key: `${kind}:${id}`, label: labelText, hint, run: () => { withBlock((b) => insertMention(b, popup.from, popup.query, { t: text, mention: { kind, id } })); close(); } });
      };
      if (popup.kind === 'mention') {
        for (const u of Object.values(snap.users)) if (!u.bot && !u.inactive && u.name.toLowerCase().includes(q)) put('user', u.id, `@${u.name}`, u.name, 'Person');
        for (const d of dateChoices()) if (d.label.toLowerCase().includes(q)) put('date', d.id, `@${formatDateId(d.id)}`, d.label, formatDateId(d.id));
      }
      for (const n of nodes) if (!n.trashed && (n.title || 'Untitled').toLowerCase().includes(q)) put('page', n.id, n.title || 'Untitled', `${n.icon || '📄'} ${n.title || 'Untitled'}`, 'Page');
      return list.slice(0, 12);
    }
    if (popup.kind === 'pages') {
      return nodes.filter((n) => !n.trashed && n.id !== pageId && (!popup.dbOnly || n.kind === 'database')).map((n) => ({
        key: n.id, label: `${n.icon || (n.kind === 'database' ? '🗂️' : '📄')} ${n.title || 'Untitled'}`, run: () => { doc.update(popup.blockId, popup.dbOnly ? { type: 'database', pageId: n.id, name: '' } : { type: 'pageLink', pageId: n.id }); close(); },
      }));
    }
    if (popup.kind === 'turn') {
      return BLOCK_CHOICES.filter((c) => TEXTY.has(c.type) || c.type === 'code').map((c) => ({
        key: c.type, label: c.label, hint: c.hint, run: () => { convert(popup.blockId, c.type, c.extra ?? {}); close(); },
      }));
    }
    if (popup.kind === 'color') {
      return [
        { key: 'default', label: 'Default', run: () => { doc.update(popup.blockId, { color: '', bg: '' }); close(); } },
        ...COLORS.map((c) => ({ key: `t-${c}`, label: `${c[0].toUpperCase()}${c.slice(1)} text`, swatch: `tc-${c}`, run: () => { doc.update(popup.blockId, { color: c }); close(); } })),
        ...COLORS.map((c) => ({ key: `b-${c}`, label: `${c[0].toUpperCase()}${c.slice(1)} background`, swatch: `bg-${c}`, run: () => { doc.update(popup.blockId, { bg: c }); close(); } })),
      ];
    }
    if (popup.kind === 'callout') return CALLOUT_ICONS.map((i) => ({ key: i, label: i, run: () => { doc.update(popup.blockId, { icon: i }); close(); } }));
    if (popup.kind === 'handle') {
      const b = findBlock(blocks, popup.blockId);
      const out: Item[] = [];
      if (b && (TEXTY.has(b.type) || b.type === 'code')) out.push({ key: 'turn', label: 'Turn into…', run: () => setPopup({ kind: 'turn', blockId: b.id, rect: popup.rect }) });
      out.push({ key: 'color', label: 'Color…', run: () => setPopup({ kind: 'color', blockId: popup.blockId, rect: popup.rect }) });
      out.push({ key: 'comment', label: 'Comment', run: () => { setAboutBlock(popup.blockId); setPanel('comments'); close(); } });
      const at = parentOf(popup.blockId);
      if (at && at.index > 0) out.push({ key: 'up', label: 'Move up', hint: 'Ctrl+Shift+↑', run: () => { moveBy(popup.blockId, -1); close(); } });
      if (at && at.index < at.list.length - 1) out.push({ key: 'down', label: 'Move down', hint: 'Ctrl+Shift+↓', run: () => { moveBy(popup.blockId, 1); close(); } });
      out.push({ key: 'dup', label: 'Duplicate', run: () => { duplicate(popup.blockId); close(); } });
      out.push({ key: 'link', label: 'Copy link to block', run: () => { copyText(`${location.origin}/?p=${pageId}#${popup.blockId}`, 'Link to block copied.'); close(); } });
      out.push({ key: 'del', label: 'Delete', danger: true, run: () => { remove(popup.blockId); close(); } });
      return out;
    }
    if (popup.kind === 'icon') {
      return [
        ...EMOJI.map((e) => ({ key: e, label: e, run: () => { patchMeta({ icon: e }); close(); } })),
        { key: 'none', label: 'Remove icon', wide: true, run: () => { patchMeta({ icon: '' }); close(); } },
      ];
    }
    if (popup.kind === 'cover') {
      return [
        ...COVERS.map((c) => ({ key: c, label: c[0].toUpperCase() + c.slice(1), run: () => { patchMeta({ cover: `preset:${c}` }); close(); } })),
        { key: 'url', label: 'Image link…', run: async () => { close(); const u = await promptDialog({ title: 'Cover image', label: 'Image link', defaultValue: 'https://', confirmLabel: 'Use image', validate: (v) => (/^https?:\/\/\S+/i.test(v.trim()) ? '' : 'Use a link that starts with https://') }); if (u) patchMeta({ cover: u.trim() }); } },
        { key: 'none', label: 'Remove cover', run: () => { patchMeta({ cover: '' }); close(); } },
      ];
    }
    return [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [popup, blocks, nodes, snap.users, doc.meta]);

  function runChoice(b: Block, c: BlockChoice, from: number, query: string) {
    const text = replaceRange(b.text, from, from + 1 + query.length, []);
    const emptyAfter = richLength(text) === 0;
    const at = parentOf(b.id);
    const make = (type: BlockType, extra: Partial<Block> = {}) => emptyBlock(type, extra);
    if (c.type === 'columns') {
      const cols = make('columns', { children: [make('column', { children: [make('text')] }), make('column', { children: [make('text')] })] });
      doc.edit([{ op: 'insert', parent: at?.parent?.id ?? null, after: b.id, block: cols }, ...(emptyAfter ? [{ op: 'remove' as const, id: b.id }] : [{ op: 'update' as const, id: b.id, patch: { text }, baseRev: b.rev }])]);
      focus(cols.children[0].children[0].id, 0);
      return;
    }
    const extra = { ...(c.extra ?? {}) };
    const dbMode = c.type === 'database' ? extra.name : undefined;
    if (c.type === 'database') delete extra.name;
    const startDb = (id: string) => {
      if (dbMode === 'new') {
        pendingDb.current = id;
        send({ t: 'dbCreate', parentId: pageId, title: '', layout: 'table' });
      } else setPopup({ kind: 'pages', blockId: id, rect: popup?.rect ?? new DOMRect(), dbOnly: true });
    };
    // Where writing goes on: in the block itself, in its first field (a table's cell, a link box), or below a divider.
    const goOn = (id: string) => {
      if (TEXTY.has(c.type) || c.type === 'code' || c.type === 'equation') return focus(id, 0);
      if (c.type === 'divider') {
        const nb = make('text');
        insertAfter(id, at?.parent?.id ?? null, nb);
        return focus(nb.id, 0);
      }
      setTimeout(() => root.current?.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"] input:not([type="file"])`)?.focus(), 30);
    };
    if (emptyAfter) {
      doc.update(b.id, { type: c.type, text, ...extra });
      if (c.type === 'database') startDb(b.id);
      else if (c.type === 'subpage') {
        pendingSub.current = b.id;
        send({ t: 'pageCreate', parentId: pageId, title: '' });
      } else if (c.type === 'pageLink') setPopup({ kind: 'pages', blockId: b.id, rect: popup?.rect ?? new DOMRect() });
      else goOn(b.id);
    } else {
      const nb = make(c.type, extra);
      doc.edit([{ op: 'update', id: b.id, patch: { text }, baseRev: b.rev }, { op: 'insert', parent: at?.parent?.id ?? null, after: b.id, block: nb }]);
      if (c.type === 'database') startDb(nb.id);
      else if (c.type === 'subpage') {
        pendingSub.current = nb.id;
        send({ t: 'pageCreate', parentId: pageId, title: '' });
      } else if (c.type === 'pageLink') setPopup({ kind: 'pages', blockId: nb.id, rect: popup?.rect ?? new DOMRect() });
      else goOn(nb.id);
    }
  }

  function insertMention(b: Block, from: number, query: string, span: Rich) {
    const next = replaceRange(b.text, from, from + 1 + query.length + (popup?.kind === 'link' ? 1 : 0), [span, { t: ' ' }]);
    doc.update(b.id, { text: next });
    focus(b.id, from + span.t.length + 1);
  }

  // ---- Drag and drop ----
  const dropOn = () => {
    if (!drag || drag.from === drag.over) return setDrag(null);
    const target = parentOf(drag.over);
    if (!target) return setDrag(null);
    const after = dropAfter(target.list.map((x) => x.id), drag.from, drag.over, drag.below);
    if (after !== 'stay') doc.edit([{ op: 'move', id: drag.from, parent: target.parent?.id ?? null, after }]);
    setDrag(null);
  };

  // ---- Rendering ----
  if (doc.state === 'denied' && !meta) {
    return (
      <div className="pg-page"><div className="empty-card pg-denied"><p><b>You don’t have access to this page.</b></p><p className="muted" role="status">{asked === pageId ? 'If this page exists, its owners have been asked. It opens here as soon as they share it.' : 'Ask the people who own it to share it with you.'}</p><button className="primary" disabled={asked === pageId} onClick={() => { send({ t: 'pageRequestAccess', id: pageId }); setAsked(pageId); }}>{asked === pageId ? 'Request sent' : 'Request access'}</button> <button className="ghost-btn" onClick={onGone}>Go back</button></div></div>
    );
  }
  if (doc.state === 'denied') return null;
  if (doc.state === 'loading' || !meta) return <div className="pg-page" aria-busy="true"><div className="pg-head pg-ghost" aria-hidden><i /><i /><i /><i /></div><p className="sr-only" role="status">Opening page…</p></div>;

  const editable = canEdit;
  const isDb = meta.kind === 'database' && !rowRef;
  const node = nodeById.get(pageId);
  const trail = (() => {
    const out: PageNode[] = [];
    let cur = node;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      out.unshift(cur);
      cur = cur.parentId ? nodeById.get(cur.parentId) : undefined;
    }
    return out;
  })();
  const isFav = snap.pageFavorites.includes(pageId);
  const stats = counts(blocks);
  const openComments = doc.comments.filter((c) => !c.parent && !c.resolved).length;

  const textEditor = (b: Block, cls = '', ph = '', multiline = false): ReactNode => (
    <Editable
      key={b.id}
      blockId={b.id}
      text={b.text}
      editable={editable}
      className={cls}
      placeholder={ph}
      name={b.type === 'image' ? 'Caption' : BLOCK_CHOICES.find((c) => c.type === b.type)?.label ?? 'Text'}
      multiline={multiline}
      label={label}
      register={register}
      onChange={onChange(b)}
      onKey={onKey(b)}
      onTrigger={onTrigger(b)}
      onPasteBlocks={(d, i) => pasteBlocks(b.id, d, i)}
      onFocus={() => setPicked(null)}
    />
  );

  const renderList = (list: Block[], depth: number): ReactNode => {
    let n = 0;
    return list.map((b, i) => {
      n = b.type === 'number' ? n + 1 : 0;
      // An empty line under a heading is where that section starts: it says so, instead of looking like a gap.
      const lead = b.type === 'text' && i > 0 && /^h[123]$/.test(list[i - 1].type);
      return renderBlock(b, n, depth, lead);
    });
  };

  const body = (b: Block, n: number, depth: number, lead?: boolean): ReactNode => {
    switch (b.type) {
      case 'h1': case 'h2': case 'h3':
        return textEditor(b, `pg-${b.type}`, b.type === 'h1' ? 'Heading 1' : b.type === 'h2' ? 'Heading 2' : 'Heading 3');
      case 'bullet':
        return <div className="pg-row"><span className="pg-mark" aria-hidden>{['•', '◦', '▪'][depth % 3]}</span>{textEditor(b, 'pg-t', 'List')}</div>;
      case 'number':
        return <div className="pg-row"><span className="pg-mark num" aria-hidden>{NUMBER_MARK(n)}</span>{textEditor(b, 'pg-t', 'List')}</div>;
      case 'todo':
        return (
          <div className="pg-row">
            <input type="checkbox" className="pg-check" aria-label="Done" checked={!!b.checked} disabled={!editable} onChange={() => doc.update(b.id, { checked: !b.checked })} />
            {textEditor(b, `pg-t ${b.checked ? 'done' : ''}`, 'To-do')}
          </div>
        );
      case 'toggle':
        return (
          <div className="pg-row">
            <button className={`pg-arrow ${b.open ? 'open' : ''}`} aria-label={b.open ? 'Collapse' : 'Expand'} aria-expanded={!!b.open} onClick={() => doc.update(b.id, { open: !b.open })}><Icon n="chevron" size={14} /></button>
            {textEditor(b, 'pg-t', 'Toggle')}
          </div>
        );
      case 'quote':
        return <div className="pg-quote">{textEditor(b, 'pg-t', 'Quote')}</div>;
      case 'callout':
        return (
          <div className="pg-callout">
            <button className="pg-callout-icon" aria-label="Change icon" disabled={!editable} onClick={(e) => setPopup({ kind: 'callout', blockId: b.id, rect: rectOf(e.currentTarget) })}>{b.icon || '💡'}</button>
            {textEditor(b, 'pg-t', 'Callout')}
          </div>
        );
      case 'divider':
        return <hr className="pg-divider" />;
      case 'code':
        return (
          <div className="pg-code">
            <div className="pg-code-bar">
              <select value={b.language ?? 'plain'} disabled={!editable} aria-label="Language" onChange={(e) => doc.update(b.id, { language: e.target.value })}>
                {['plain', 'javascript', 'typescript', 'python', 'java', 'c', 'cpp', 'go', 'rust', 'html', 'css', 'json', 'sql', 'bash', 'markdown'].map((l) => <option key={l}>{l}</option>)}
              </select>
              <button className="ghost-btn" onClick={() => copyText(plain(b.text), 'Code copied.')}>Copy</button>
            </div>
            {textEditor(b, 'pg-code-body', 'Code', true)}
          </div>
        );
      case 'equation':
        return <div className="pg-equation"><span className="muted">Equation</span>{textEditor(b, 'pg-code-body', 'E = mc^2', true)}</div>;
      case 'image':
        return b.url ? (
          <figure className="pg-image"><img src={pictures.src(b.url)} alt={b.name || ''} loading="lazy" decoding="async" />{textEditor(b, 'pg-caption', editable ? 'Write a caption' : '')}</figure>
        ) : <UrlInput label="Embed an image" placeholder="Paste an image link…" disabled={!editable} onSubmit={(u) => doc.update(b.id, { url: u })} onFile={(f) => upload(b.id, f)} accept="image/*" busy={uploading === b.id} />;
      case 'file':
      case 'bookmark':
        return b.url ? (
          <BookmarkCard b={b} onTitle={(name) => { if (editable && name && name !== b.name) doc.update(b.id, { name }); }} />
        ) : <UrlInput label={b.type === 'file' ? 'Upload or link a file' : 'Add a web bookmark'} placeholder="Paste a link…" disabled={!editable} onSubmit={(u) => doc.update(b.id, { url: u, name: hostOf(u) })} onFile={b.type === 'file' ? (f) => upload(b.id, f) : undefined} busy={uploading === b.id} />;
      case 'table':
        return <TableBlock b={b} disabled={!editable} onChange={(rows) => doc.update(b.id, { rows })} onHeader={(h) => doc.update(b.id, { header: h })} />;
      case 'columns':
        return <div className="pg-columns">{b.children.map((col) => <div key={col.id} className="pg-col">{renderList(col.children, depth)}</div>)}</div>;
      case 'toc': {
        const hs = headings(blocks);
        return (
          <nav className="pg-toc" aria-label="Table of contents">
            {hs.length === 0 && <span className="muted">Add headings and they show up here.</span>}
            {hs.map((h) => <button key={h.id} style={{ paddingLeft: (h.level - 1) * 16 }} onClick={() => els.current.get(h.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>{h.text || 'Untitled'}</button>)}
          </nav>
        );
      }
      case 'breadcrumb':
        return <div className="pg-trail">{trail.map((t, i) => <span key={t.id}>{i > 0 && ' / '}<button onClick={() => onOpen(t.id)}>{t.icon} {t.title || 'Untitled'}</button></span>)}</div>;
      case 'pageLink':
      case 'subpage': {
        const target = b.pageId ? nodeById.get(b.pageId) : undefined;
        if (!b.pageId && b.type === 'subpage') return <span className="muted">Creating page…</span>;
        if (!b.pageId) return <button className="pg-card" disabled={!editable} onClick={(e) => setPopup({ kind: 'pages', blockId: b.id, rect: rectOf(e.currentTarget) })}><Icon n="file" />Choose a page…</button>;
        return target
          ? <button className="pg-pagelink" onClick={() => onOpen(target.id)}><span>{target.icon || '📄'}</span><span>{target.title || 'Untitled'}</span></button>
          : <span className="pg-pagelink muted">No access to this page</span>;
      }
      case 'database':
        if (!b.pageId) return pendingDb.current === b.id ? <span className="muted">Creating database…</span> : <button className="pg-card" disabled={!editable} onClick={(e) => setPopup({ kind: 'pages', blockId: b.id, rect: rectOf(e.currentTarget), dbOnly: true })}><Icon n="database" />Choose a database…</button>;
        return nodeById.get(b.pageId) ? <DatabaseView dbId={b.pageId} inline onOpenRow={(d, r) => onOpen(r ? `${d}.${r}` : d)} /> : <span className="pg-pagelink muted">No access to this database</span>;
      case 'column':
        return renderList(b.children, depth);
      default:
        return textEditor(b, `pg-t ${lead ? 'lead' : ''}`, lead ? 'Write something, or press / for commands' : 'Type / for commands');
    }
  };

  const renderBlock = (b: Block, n: number, depth: number, lead?: boolean): ReactNode => {
    const showKids = b.type !== 'columns' && b.type !== 'column' && b.children.length > 0 && (b.type !== 'toggle' || b.open);
    return (
      <div
        key={b.id}
        id={b.id}
        data-block={b.id}
        className={`pg-block ${picked === b.id ? 'picked' : ''} ${b.bg ? `bg-${b.bg}` : ''} ${b.color ? `tc-${b.color}` : ''} ${drag?.over === b.id && drag.from !== b.id ? (drag.below ? 'drop-below' : 'drop-above') : ''}`}
        onDragOver={(e) => {
          if (!drag) return;
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          setDrag({ from: drag.from, over: b.id, below: e.clientY > r.top + r.height / 2 });
          e.stopPropagation();
        }}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); dropOn(); }}
      >
        {editable && (
          <div className="pg-handles" contentEditable={false}>
            <button className="pg-h" aria-label="Add a block below" title="Add a block below" onClick={() => { const at = parentOf(b.id); const nb = emptyBlock('text'); insertAfter(b.id, at?.parent?.id ?? null, nb); focus(nb.id, 0); }}><Icon n="plus" size={14} /></button>
            <button
              className="pg-h grab"
              aria-label="Drag to move, click for options"
              title="Drag to move, click for options"
              draggable
              onDragStart={(e) => { e.dataTransfer.setData('text/plain', b.id); e.dataTransfer.effectAllowed = 'move'; setDrag({ from: b.id, over: b.id, below: true }); }}
              onDragEnd={() => setDrag(null)}
              onClick={(e) => setPopup({ kind: 'handle', blockId: b.id, rect: rectOf(e.currentTarget) })}
            ><svg viewBox="0 0 10 16" width="10" height="16" fill="currentColor" aria-hidden>{[3, 8, 13].flatMap((y) => [2, 8].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.4" />))}</svg></button>
          </div>
        )}
        {body(b, n, depth, lead)}
        {showKids && <div className="pg-kids">{renderList(b.children, depth + 1)}</div>}
        {b.type === 'toggle' && b.open && b.children.length === 0 && <div className="pg-kids muted pg-empty-toggle">Empty toggle. Press Enter inside it to add a line.</div>}
      </div>
    );
  };

  const onContainerKey = (e: RKE<HTMLDivElement>) => {
    if (!picked || (e.target as HTMLElement).closest('[contenteditable="true"], input, select, textarea, button')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      remove(picked);
      setPicked(null);
    } else if (mod && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      duplicate(picked);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      els.current.get(picked)?.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const ids = [...(root.current?.querySelectorAll<HTMLElement>('[data-block]') ?? [])].map((x) => x.dataset.block!);
      const j = ids.indexOf(picked) + (e.key === 'ArrowDown' ? 1 : -1);
      if (ids[j]) setPicked(ids[j]);
    }
  };

  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y step through my edits across blocks, instead of the browser's per-line undo.
  const onUndoKey = (e: RKE<HTMLDivElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey || !editable) return;
    const k = e.key.toLowerCase();
    if (k !== 'z' && k !== 'y') return;
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select, .pg-title') || (t.isContentEditable && !t.closest('.pg-edit'))) return;
    e.preventDefault();
    doc.flush();
    if (k === 'y' || e.shiftKey) doc.redo();
    else doc.undo();
  };

  // Sends a chosen file to the server, which stores it and answers with its link.
  const upload = (blockId: string, file: File) => {
    if (file.size > 10 * 1024 * 1024) return toast('That file is too large (limit 10 MB).', 'error');
    setUploading(blockId);
    const reader = new FileReader();
    reader.onload = () => send({ t: 'pageUpload', id: pageId, blockId, file: { name: file.name, type: file.type, size: file.size, dataUrl: String(reader.result) } });
    reader.onerror = () => {
      setUploading(null);
      toast('That file could not be read.', 'error');
    };
    reader.readAsDataURL(file);
    // Give up waiting after a minute.
    setTimeout(() => setUploading((u) => (u === blockId ? null : u)), 60_000);
  };

  const exportMd = () => {
    const md = toMarkdown(meta.title, blocks, (id) => nodeById.get(id)?.title || 'Untitled');
    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(meta.title || 'Untitled').replace(/[^\w -]+/g, '').trim() || 'page'}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const trashed = !!meta.trashedAt;
  const font = meta.font === 'serif' ? 'serif' : meta.font === 'mono' ? 'mono' : 'default';

  const scrollToBlock = (id: string) => els.current.get(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });

  return (
    <div className="pg-wrap">
    <div className={`pg-page font-${font} ${meta.smallText ? 'small' : ''} ${meta.fullWidth ? 'wide' : ''} ${isDb ? 'is-db' : ''}`} ref={root} tabIndex={-1} onKeyDown={onContainerKey} onKeyDownCapture={onUndoKey}>
      <div className="pg-actions">
        {meta.verified && meta.verified.until > Date.now() && <span className="pg-verified" title={`Verified by ${snap.users[meta.verified.by]?.name ?? 'someone'} until ${new Date(meta.verified.until).toLocaleDateString()}`}><Icon n="check" size={14} /> Verified</span>}
        {meta.verified && meta.verified.until <= Date.now() && <span className="pg-verified expired">Verification expired</span>}
        <time className="muted pg-edited" dateTime={new Date(meta.editedAt).toISOString()} title={new Date(meta.editedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}>Edited {ago(meta.editedAt)}</time>
        {!rowRef && !trashed && <button className="ghost-btn pg-share" aria-haspopup="dialog" aria-expanded={share.isOpen} onClick={share.toggle}>Share</button>}
        <button className={`icon-btn ${panel === 'comments' ? 'lit' : ''}`} aria-label={openComments ? `Comments, ${openComments} open` : 'Comments'} title="Comments" aria-pressed={panel === 'comments'} onClick={() => setPanel(panel === 'comments' ? null : 'comments')}><Icon n="message" />{openComments > 0 && <span className="pg-count" aria-hidden>{openComments}</span>}</button>
        <button className={`icon-btn ${panel === 'assistant' ? 'lit' : ''}`} aria-label="Assistant" title="Assistant" aria-pressed={panel === 'assistant'} onClick={() => setPanel(panel === 'assistant' ? null : 'assistant')}><Icon n="bot" /></button>
        {!rowRef && <button className={`icon-btn ${isFav ? 'lit' : ''}`} aria-label="Favorite" title={isFav ? 'Remove from favorites' : 'Add to favorites'} aria-pressed={isFav} onClick={() => send({ t: 'pageFavorite', id: pageId, on: !isFav })}><Icon n="star" fill={isFav} /></button>}
        <button className={`icon-btn ${popup?.kind === 'pageMenu' ? 'lit' : ''}`} aria-label="Page options" title="Page options" aria-haspopup="menu" aria-expanded={popup?.kind === 'pageMenu'} data-opens onClick={(e) => { const rect = rectOf(e.currentTarget); setPopup((p) => (p?.kind === 'pageMenu' ? null : { kind: 'pageMenu', rect })); }}><Icon n="more" /></button>
      </div>
      {trashed && (
        <div className="pg-banner">
          <span>This page is in the trash.</span>
          <button className="ghost-btn" onClick={() => send({ t: 'pageRestore', id: pageId })}>Restore</button>
          <button className="ghost-btn danger" onClick={async () => { if (await confirmDialog({ title: 'Delete this page for good?', message: 'The page and everything inside it are removed. This cannot be undone.', confirmLabel: 'Delete permanently', danger: true })) send({ t: 'pageDelete', id: pageId }); }}>Delete permanently</button>
        </div>
      )}
      {meta.locked && !trashed && <div className="pg-banner"><Icon n="lock" size={14} /> <span>This page is locked. {doc.level === 'full' ? 'Unlock it under Page options to edit.' : 'Ask someone with full access to unlock it.'}</span></div>}
      {doc.notice && <div className="pg-banner warn" role="status"><span>{doc.notice}</span><button className="icon-btn" aria-label="Dismiss" title="Dismiss" onClick={doc.dismissNotice}>✕</button></div>}

      {meta.cover && <div className={`pg-cover ${meta.cover.startsWith('preset:') ? `cv-${meta.cover.slice(7)}` : ''}`} style={meta.cover.startsWith('preset:') ? undefined : { backgroundImage: `url("${(pictures.src(meta.cover) ?? '').replace(/"/g, '%22')}")` }} />}
      <div className="pg-head">
        {meta.icon && <button className="pg-icon" aria-label="Change icon" disabled={!editable} onClick={(e) => setPopup({ kind: 'icon', rect: rectOf(e.currentTarget) })}>{meta.icon}</button>}
        {editable && (!meta.icon || (!meta.cover && !rowRef)) && (
          <div className="pg-add">
            {!meta.icon && <button className="ghost-btn" onClick={(e) => setPopup({ kind: 'icon', rect: rectOf(e.currentTarget) })}><Icon n="smile" /> Add icon</button>}
            {!meta.cover && !rowRef && <button className="ghost-btn" onClick={(e) => setPopup({ kind: 'cover', rect: rectOf(e.currentTarget) })}><Icon n="template" /> Add cover</button>}
          </div>
        )}
        <h1
          className="pg-title"
          contentEditable={editable}
          suppressContentEditableWarning
          data-ph="Untitled"
          role="textbox"
          aria-label="Page title"
          ref={(el) => { titleBox.current = el; if (el && !titleFocus.current && el.textContent !== title) el.textContent = title; }}
          onFocus={() => { titleFocus.current = true; }}
          onBlur={() => { titleFocus.current = false; }}
          onInput={(e) => {
            const t = e.currentTarget.textContent ?? '';
            if (!t && e.currentTarget.firstChild) e.currentTarget.innerHTML = '';
            setTitle(t);
            patchMeta({ title: t });
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            const el = e.currentTarget;
            const at = selectionIn(el) ?? { start: 0, end: 0 };
            if (e.key === 'Enter') {
              e.preventDefault();
              // On a database or a row the title is a name, not the first line of a text.
              if (isDb || rowRef) return isDb ? el.blur() : enterBody();
              const tail = title.slice(at.end);
              if (tail.trim() || at.start !== at.end) {
                const head = title.slice(0, at.start);
                el.textContent = head;
                setTitle(head);
                patchMeta({ title: head });
              }
              enterBody(tail.trimStart());
            } else if (e.key === 'ArrowDown' && !e.shiftKey && !isDb && caretLine(el).last) {
              e.preventDefault();
              enterBody();
            }
          }}
          onPaste={(e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s+/g, ' ')); }}
        />
      </div>

      {isDb && <DatabaseView dbId={pageId} onOpenRow={(d, r) => onOpen(r ? `${d}.${r}` : d)} />}
      {rowRef && <RowProps dbId={rowRef.dbId} rowId={rowRef.rowId} onBack={() => onOpen(rowRef.dbId)} />}

      <div className="pg-body">
        {renderList(blocks, 0)}
        {editable && (
          <button className="pg-tail" aria-label={blocks.length ? 'Add a line at the end' : undefined} onClick={() => {
            const last = blocks[blocks.length - 1];
            if (last && last.type === 'text' && richLength(last.text) === 0) { focus(last.id, 0); doc.update(last.id, {}); return; }
            const nb = emptyBlock('text');
            insertAfter(last?.id ?? null, null, nb);
            focus(nb.id, 0);
          }}>{blocks.length > 0 ? '' : isDb ? 'Add notes under this database' : 'Click here to start writing, or press / for commands'}</button>
        )}
      </div>

      {bar && editable && <SelectionBar rect={bar.rect} el={bar.el} onTurn={(r) => setPopup({ kind: 'turn', blockId: bar.el.dataset.bid!, rect: r })} />}

      {popup && popup.kind !== 'pageMenu' && (items.length > 0 || popup.kind === 'pages') && <Menu key={popup.kind} kind={popup.kind} rect={popup.rect} items={items} sel={sel} onClose={() => setPopup(null)} />}
      {popup?.kind === 'pageMenu' && (
        <FloatMenu rect={popup.rect} width={250} own role="menu" label="Page options" onClose={() => setPopup(null)}>
          <p className="menu-title">Style</p>
          <div className="pg-fonts">{(['default', 'serif', 'mono'] as const).map((f) => <button key={f} role="menuitemradio" aria-checked={font === f} className={`pg-font-${f} ${font === f ? 'on' : ''}`} disabled={!editable} onClick={() => patchMeta({ font: f })}><b>Ag</b><small>{f[0].toUpperCase() + f.slice(1)}</small></button>)}</div>
          <label className="pg-switch"><span>Small text</span><input type="checkbox" checked={meta.smallText} disabled={!editable} onChange={(e) => patchMeta({ smallText: e.target.checked })} /></label>
          <label className="pg-switch"><span>Full width</span><input type="checkbox" checked={meta.fullWidth} disabled={!editable} onChange={(e) => patchMeta({ fullWidth: e.target.checked })} /></label>
          <label className="pg-switch"><span>Lock page</span><input type="checkbox" checked={meta.locked} disabled={doc.level !== 'full'} onChange={(e) => patchMeta({ locked: e.target.checked })} /></label>
          <hr />
          {!rowRef && <button role="menuitem" onClick={() => { send({ t: 'pageDuplicate', id: pageId }); setPopup(null); }}>Duplicate</button>}
          <button role="menuitem" onClick={() => { copyText(`${location.origin}/?p=${pageId}`, 'Link copied.'); setPopup(null); }}>Copy link</button>
          <button role="menuitem" onClick={() => { exportMd(); setPopup(null); }}>Export as Markdown</button>
          {editable && <button role="menuitem" onClick={() => { setPanel('history'); setPopup(null); }}>Page history</button>}
          {doc.level === 'full' && !rowRef && <button role="menuitem" onClick={() => { send({ t: 'pageVerify', id: pageId, days: meta.verified && meta.verified.until > Date.now() ? 0 : 90 }); setPopup(null); }}>{meta.verified && meta.verified.until > Date.now() ? 'Remove verification' : 'Verify page (90 days)'}</button>}
          {(canEdit || doc.level === 'full') && !trashed && !rowRef && <button role="menuitem" className="danger" onClick={() => { send({ t: 'pageTrash', id: pageId }); setPopup(null); }}>Move to trash</button>}
          {rowRef && editable && <button role="menuitem" className="danger" onClick={() => { rowDb.removeRow(rowRef.rowId); setPopup(null); onOpen(rowRef.dbId); toast('Row deleted.', 'info', UNDO_SHOWN_MS, { label: 'Undo', onClick: () => rowDb.removeRow(rowRef.rowId, true) }); }}>Delete row</button>}
          <hr />
          <p className="menu-note">{stats.words} words · {stats.chars} characters</p>
        </FloatMenu>
      )}
      {Object.entries(doc.peers).filter(([u, c]) => u !== me && c).length > 0 && (
        <div className="pg-peers" aria-live="polite">{Object.entries(doc.peers).filter(([u, c]) => u !== me && c).map(([u]) => snap.users[u]?.name).filter(Boolean).join(', ')} editing</div>
      )}
      {share.isOpen && <ShareMenu pageId={pageId} meta={meta} level={doc.level} anchor={share.anchor} onClose={share.close} />}
    </div>
    {panel === 'comments' && <CommentsPanel pageId={pageId} comments={doc.comments} suggestions={doc.suggestions} blocks={blocks} level={doc.level} aboutBlock={aboutBlock} onClearBlock={() => setAboutBlock(null)} onGoTo={scrollToBlock} onClose={() => setPanel(null)} />}
    {panel === 'history' && <HistoryPanel pageId={pageId} canRestore={editable} onClose={() => setPanel(null)} />}
    {panel === 'assistant' && <AssistantPanel doc={doc} onClose={() => setPanel(null)} onOpen={onOpen} />}
    </div>
  );
}

const hostOf = (u: string): string => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
};

const enabled = (el: HTMLElement | null) => [...(el?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)') ?? [])];

// A menu at a spot on the screen: under it, or above when there is no room below. Closes on Escape and on a press
// outside. With `own` it takes the focus and is worked with the arrow keys; without, the text being typed keeps it.
function FloatMenu({ rect, width, own, onClose, className = '', role, label, size, children }: { rect: DOMRect; width: number; own: boolean; onClose: () => void; className?: string; role: 'menu' | 'listbox'; label: string; size?: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<CSSProperties>({ opacity: 0, top: 0, left: 0 });
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The visible part of the window: an on-screen keyboard covers the rest.
    const h = window.visualViewport?.height ?? window.innerHeight;
    const tall = el.offsetHeight;
    const below = rect.bottom + 6;
    const above = rect.top - 6 - tall;
    setPos({ top: below + tall <= h - 8 ? below : above >= 8 ? above : Math.max(8, h - tall - 8), left: Math.max(8, Math.min(rect.left, window.innerWidth - el.offsetWidth - 8)) });
  }, [rect, size]);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    if (own) (ref.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? enabled(ref.current)[0])?.focus({ preventScroll: true });
    const off = (e: MouseEvent) => {
      const t = e.target as Element;
      // The button that opened it closes it itself.
      if (!ref.current?.contains(t) && !t.closest?.('[data-opens][aria-expanded="true"]')) close.current();
    };
    document.addEventListener('mousedown', off);
    return () => {
      document.removeEventListener('mousedown', off);
      if (own && prev?.isConnected && (document.activeElement === document.body || !document.activeElement)) prev.focus({ preventScroll: true });
    };
  }, [own]);
  const onKeyDown = (e: RKE<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      return close.current();
    }
    const list = enabled(ref.current);
    const at = list.indexOf(document.activeElement as HTMLElement);
    const cols = className.includes('grid') ? 8 : 1;
    const typing = (e.target as HTMLElement).matches('input:not([type="checkbox"])');
    const step = { ArrowDown: cols, ArrowUp: -cols, ...(typing ? {} : { ArrowRight: 1, ArrowLeft: -1 }) }[e.key];
    if (!step || at < 0) return;
    e.preventDefault();
    e.stopPropagation();
    list[Math.max(0, Math.min(list.length - 1, at + step))].focus();
  };
  return <div className={`pg-menu menu ${className}`} role={role} aria-label={label} ref={ref} style={{ width, ...pos }} onKeyDown={onKeyDown}>{children}</div>;
}

const MENU_NAME: Partial<Record<Popup['kind'], string>> = { slash: 'Blocks', mention: 'Mention', link: 'Link to a page', pages: 'Pages', turn: 'Turn into', handle: 'Block options', color: 'Color', callout: 'Callout icon', icon: 'Page icon', cover: 'Page cover' };

function Menu({ kind, rect, items, sel, onClose }: { kind: Popup['kind']; rect: DOMRect; items: Item[]; sel: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [find, setFind] = useState('');
  // Opened by typing / or @: the caret stays in the text and `sel` follows its arrow keys.
  const typed = kind === 'slash' || kind === 'mention' || kind === 'link';
  const grid = kind === 'icon' || kind === 'callout';
  const shown = kind === 'pages' && find.trim() ? items.filter((i) => i.label.toLowerCase().includes(find.trim().toLowerCase())) : items;
  useEffect(() => {
    if (typed) ref.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }, [sel, typed]);
  return (
    <FloatMenu rect={rect} width={grid ? 312 : 280} own={!typed} onClose={onClose} role={typed ? 'listbox' : 'menu'} label={MENU_NAME[kind] ?? 'Menu'} className={grid ? 'grid' : ''} size={shown.length}>
      <div className="pg-menu-list" ref={ref} role="presentation">
        {kind === 'pages' && <input className="db-search" aria-label="Find by name" placeholder="Find by name" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && shown[0]) { e.preventDefault(); shown[0].run(); } }} />}
        {shown.map((it, i) => (
          <button key={it.key} role={typed ? 'option' : 'menuitem'} aria-selected={typed ? i === sel : undefined} className={`${typed && i === sel ? 'on' : ''} ${it.danger ? 'danger' : ''} ${it.wide ? 'wide' : ''}`} onMouseDown={(e) => { if (typed) e.preventDefault(); }} onClick={it.run}>
            {it.swatch && <i className={`pg-swatch ${it.swatch}`} aria-hidden>A</i>}<span>{it.label}</span>{it.hint && <small>{it.hint}</small>}
          </button>
        ))}
        {shown.length === 0 && <p className="muted db-empty">{find ? 'Nothing by that name.' : 'There are none yet.'}</p>}
      </div>
    </FloatMenu>
  );
}

// The link dialog takes focus, which clears the text selection, so the range is remembered and put back
// before the link is applied.
async function addLink(el: HTMLElement) {
  const s = selectionIn(el);
  if (!s || s.start === s.end) return;
  const url = await promptDialog({ title: 'Add link', label: 'Link to', defaultValue: 'https://', confirmLabel: 'Add link', validate: (v) => (/^(https?:\/\/|mailto:)\S+/i.test(v.trim()) ? '' : 'Start the link with https://, http:// or mailto:') });
  if (!url || !el.isConnected) return;
  el.focus();
  setSelection(el, s.start, s.end);
  formatSelection(el, { kind: 'link', url: url.trim() });
}

const FLAGS = [['b', 'Bold', 'B', 'Ctrl+B'], ['i', 'Italic', 'I', 'Ctrl+I'], ['u', 'Underline', 'U', 'Ctrl+U'], ['s', 'Strikethrough', 'S', 'Ctrl+Shift+S'], ['c', 'Code', '</>', 'Ctrl+E']] as const;

function SelectionBar({ rect, el, onTurn }: { rect: DOMRect; el: HTMLElement; onTurn: (r: DOMRect) => void }) {
  const [colors, setColors] = useState(false);
  const act = (a: Parameters<typeof formatSelection>[1]) => formatSelection(el, a);
  const on = selectionFlags(el);
  // Above the words, or below them when the page's own bar is in the way.
  const roof = (el.closest('.pg-page')?.getBoundingClientRect().top ?? 0) + 44;
  const top = rect.top - 44 >= roof ? rect.top - 44 : rect.bottom + 8;
  const left = Math.max(8, Math.min(rect.left + rect.width / 2 - 150, window.innerWidth - 308));
  // Scrolled out of sight, along with the words.
  if (rect.bottom < roof || rect.top > window.innerHeight) return null;
  return (
    <div className="pg-bar" role="toolbar" aria-label="Format text" style={{ top, left }} onMouseDown={(e) => e.preventDefault()}>
      <button onClick={(e) => onTurn(e.currentTarget.getBoundingClientRect())} aria-label="Turn into" title="Turn into" aria-haspopup="menu">Aa <Icon n="chevronDown" size={10} /></button>
      {FLAGS.map(([f, name, mark, keys]) => <button key={f} className={`${f} ${on.includes(f) ? 'on' : ''}`} aria-label={name} aria-pressed={on.includes(f)} title={`${name} (${keys})`} onClick={() => act({ kind: 'flag', flag: f })}>{mark}</button>)}
      <button aria-label="Link" title="Link (Ctrl+K)" onClick={() => { void addLink(el); }}><Glyph d={LINK} /></button>
      <button aria-label="Text color" title="Text color" aria-expanded={colors} onClick={() => setColors((c) => !c)}>A <Icon n="chevronDown" size={10} /></button>
      {colors && (
        <div className="pg-colors">
          <button onClick={() => { act({ kind: 'color', color: '' }); setColors(false); }}>Default</button>
          {COLORS.map((c) => <button key={c} className={`tc-${c}`} onClick={() => { act({ kind: 'color', color: c }); setColors(false); }}>{c[0].toUpperCase() + c.slice(1)}</button>)}
        </div>
      )}
    </div>
  );
}

// A bookmark: the page's title, description and picture, fetched by the server once.
function BookmarkCard({ b, onTitle }: { b: Block; onTitle: (name: string) => void }) {
  const { send, listen } = useRelayCtx();
  const [pv, setPv] = useState<import('../../types.ts').LinkPreview | null>(null);
  const isFile = b.type === 'file';
  useEffect(() => {
    if (isFile || !b.url) return;
    const url = b.url;
    const off = listen((ev) => {
      if (ev.t === 'linkPreview' && ev.url === url) {
        setPv(ev.preview);
        if (ev.preview?.title) onTitle(ev.preview.title);
      }
    });
    send({ t: 'unfurl', url });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b.url, isFile]);
  const image = pictures.src(pv?.image);
  return (
    <a className="pg-card" href={b.url} target="_blank" rel="noopener noreferrer">
      <Icon n={isFile ? 'paperclip' : 'file'} />
      <span><strong>{pv?.title || b.name || hostOf(b.url!)}</strong>{pv?.description && <small className="pg-desc">{pv.description}</small>}<small>{pv?.site || (isFile ? hostOf(b.url!) : b.url)}</small></span>
      {image && <img className="pg-card-img" src={image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />}
    </a>
  );
}

function UrlInput({ label, placeholder, disabled, onSubmit, onFile, accept, busy }: { label: string; placeholder: string; disabled: boolean; onSubmit: (url: string) => void; onFile?: (f: File) => void; accept?: string; busy?: boolean }) {
  const [v, setV] = useState('');
  const ok = /^https?:\/\/\S+$/i.test(v.trim());
  return (
    <form className="pg-url" onSubmit={(e) => { e.preventDefault(); if (ok) onSubmit(v.trim()); }}>
      <span className="muted">{label}</span>
      <input value={v} disabled={disabled} placeholder={placeholder} aria-label={label} onChange={(e) => setV(e.target.value)} />
      <button className="send-btn" disabled={disabled || !ok}>Add</button>
      {onFile && !disabled && (
        <label className="ghost-btn pg-upload">{busy ? 'Uploading…' : 'Upload'}<input type="file" accept={accept} hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} /></label>
      )}
    </form>
  );
}

function TableBlock({ b, disabled, onChange, onHeader }: { b: Block; disabled: boolean; onChange: (rows: string[][]) => void; onHeader: (h: boolean) => void }) {
  const rows = b.rows ?? [['', '']];
  const set = (r: number, c: number, v: string) => onChange(rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)));
  return (
    <div className="pg-table-wrap">
      <table className="pg-table">
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className={b.header && r === 0 ? 'head' : ''}>
              {row.map((cell, c) => <td key={c}><input value={cell} disabled={disabled} aria-label={`Row ${r + 1}, column ${c + 1}`} onChange={(e) => set(r, c, e.target.value)} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {!disabled && (
        <div className="pg-table-tools">
          <button className="ghost-btn" disabled={rows.length >= 30} onClick={() => onChange([...rows, rows[0].map(() => '')])}>+ Row</button>
          <button className="ghost-btn" disabled={rows[0].length >= 12} onClick={() => onChange(rows.map((r) => [...r, '']))}>+ Column</button>
          <button className="ghost-btn" disabled={rows.length <= 1} onClick={() => onChange(rows.slice(0, -1))}>− Row</button>
          <button className="ghost-btn" disabled={rows[0].length <= 1} onClick={() => onChange(rows.map((r) => r.slice(0, -1)))}>− Column</button>
          <label className="pg-switch"><span>Header row</span><input type="checkbox" checked={!!b.header} onChange={(e) => onHeader(e.target.checked)} /></label>
        </div>
      )}
    </div>
  );
}

export type { PageDocApi };
