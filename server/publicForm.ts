// A database form anyone with the link can answer, without an account (Page.formLink). The page is plain HTML
// with no script: the browser posts the answers back to the same address. Only fields a stranger can fill in
// are shown (text, numbers, choices, dates, a checkbox, links and contact details); people, relations, files
// and computed properties never are. A hidden field catches bots that fill in everything. Pure; tests in
// server/publicForm.test.ts.
import type { DbData, Page, Property, PropValue } from '../src/types.ts';
import { formValues } from './databases.ts';

const PUBLIC_TYPES = new Set(['title', 'text', 'number', 'select', 'status', 'multi', 'date', 'checkbox', 'url', 'email', 'phone', 'place']);
// The trap: a field people never see. Anything typed into it means the answer is thrown away.
export const TRAP = 'website';
export const MAX_FORM_BODY = 32_000;

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function publicFields(db: DbData): Property[] {
  return db.form.fields.map((id) => db.props.find((p) => p.id === id)).filter((p): p is Property => !!p && PUBLIC_TYPES.has(p.type));
}

// The answers a posted form carries, checked the way an in-app answer is. `trap` is true when the hidden field
// was filled in: the caller then says thanks and saves nothing.
export function parseAnswers(db: DbData, body: URLSearchParams): { values?: Record<string, PropValue>; error?: string; trap: boolean } {
  if ((body.get(TRAP) ?? '').trim()) return { trap: true };
  const raw: Record<string, unknown> = {};
  for (const p of publicFields(db)) {
    const all = body.getAll(`f-${p.id}`).map((v) => v.trim()).filter(Boolean);
    const one = all[0] ?? '';
    if (p.type === 'checkbox') raw[p.id] = all.length > 0;
    else if (!one && p.type !== 'multi') raw[p.id] = null;
    else if (p.type === 'multi') raw[p.id] = all;
    else if (p.type === 'date') raw[p.id] = { start: one };
    else raw[p.id] = one;
  }
  // Fields that can't be shown publicly can't be required of a stranger either.
  const shown = new Set(publicFields(db).map((p) => p.id));
  const asked: DbData = { ...db, form: { ...db.form, fields: [...shown], required: db.form.required.filter((id) => shown.has(id)) } };
  const values = formValues(asked, raw);
  return typeof values === 'string' ? { error: values, trap: false } : { values, trap: false };
}

function input(p: Property, value: string[], required: boolean): string {
  const name = `f-${p.id}`;
  const req = required ? ' required' : '';
  const v = esc(value[0] ?? '');
  switch (p.type) {
    case 'text': return `<textarea id="${name}" name="${name}" rows="4" maxlength="2000"${req}>${v}</textarea>`;
    case 'number': return `<input id="${name}" name="${name}" type="number" step="any" value="${v}"${req}>`;
    case 'date': return `<input id="${name}" name="${name}" type="date" value="${v}"${req}>`;
    case 'email': return `<input id="${name}" name="${name}" type="email" maxlength="320" value="${v}"${req}>`;
    case 'url': return `<input id="${name}" name="${name}" type="url" maxlength="2000" value="${v}"${req}>`;
    case 'phone': return `<input id="${name}" name="${name}" type="tel" maxlength="60" value="${v}"${req}>`;
    case 'checkbox': return `<input id="${name}" name="${name}" type="checkbox" value="yes"${value.length ? ' checked' : ''}>`;
    case 'select':
    case 'status':
      return `<select id="${name}" name="${name}"${req}><option value="">Choose…</option>${(p.options ?? []).map((o) => `<option value="${esc(o.id)}"${value[0] === o.id ? ' selected' : ''}>${esc(o.name)}</option>`).join('')}</select>`;
    case 'multi':
      return `<span class="choices">${(p.options ?? []).map((o) => `<label class="choice"><input type="checkbox" name="${name}" value="${esc(o.id)}"${value.includes(o.id) ? ' checked' : ''}> ${esc(o.name)}</label>`).join('')}</span>`;
    default: return `<input id="${name}" name="${name}" type="text" maxlength="${p.type === 'title' ? 200 : 2000}" value="${v}"${req}>`;
  }
}

const STYLE = `body{margin:0;background:#fbf9f4;color:#1f1f1e;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Inter,sans-serif}main{max-width:560px;margin:0 auto;padding:48px 20px 80px}h1{font-size:1.8rem;line-height:1.2;margin:0 0 .4em}p.lede{color:#55524f;margin:0 0 1.6em;white-space:pre-wrap}form{display:grid;gap:18px;background:#fff;border:1px solid #e3e0dc;border-radius:12px;padding:24px}label.f{display:grid;gap:6px;font-weight:600}label.f small{font-weight:400;color:#78736f}input,select,textarea{font:inherit;padding:9px 11px;border:1px solid #cfcac4;border-radius:8px;background:#fff;color:inherit}input[type=checkbox]{width:auto;padding:0}.choices{display:flex;flex-wrap:wrap;gap:10px;font-weight:400}.choice{display:flex;gap:6px;align-items:center}button{font:inherit;font-weight:600;padding:11px 18px;border:0;border-radius:8px;background:#1f1f1e;color:#fff;cursor:pointer;justify-self:start}.err{background:#fde8e6;color:#8a1f12;border-radius:8px;padding:10px 12px;margin:0}.trap{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}footer{margin-top:40px;color:#78736f;font-size:.85rem}@media (prefers-color-scheme:dark){body{background:#191919;color:#e6e6e4}form{background:#232322;border-color:#3a3a38}input,select,textarea{background:#191919;border-color:#4a4a48}p.lede,label.f small,footer{color:#a39e98}button{background:#e6e6e4;color:#191919}}`;

const shell = (title: string, siteName: string, inner: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · ${esc(siteName)}</title><style>${STYLE}</style></head><body><main>${inner}<footer>A form in ${esc(siteName)}. Your answer goes to the people who made it.</footer></main></body></html>`;

export function renderForm(page: Page, db: DbData, o: { siteName: string; error?: string; body?: URLSearchParams }): string {
  const title = db.form.title || page.title || 'Form';
  const fields = publicFields(db).map((p) => {
    const required = db.form.required.includes(p.id);
    const value = o.body?.getAll(`f-${p.id}`) ?? [];
    return `<label class="f" for="f-${esc(p.id)}">${esc(p.name)}${required ? ' <small>(required)</small>' : ''}${input(p, value, required)}</label>`;
  }).join('');
  return shell(title, o.siteName, `<h1>${esc(title)}</h1>${db.form.description ? `<p class="lede">${esc(db.form.description)}</p>` : ''}<form method="post">${o.error ? `<p class="err" role="alert">${esc(o.error)}</p>` : ''}${fields}<label class="trap" aria-hidden="true">Leave this empty<input name="${TRAP}" tabindex="-1" autocomplete="off"></label><button type="submit">${esc(db.form.submitLabel || 'Submit')}</button></form>`);
}

export const renderThanks = (page: Page, db: DbData, siteName: string) =>
  shell(db.form.title || page.title || 'Form', siteName, `<h1>Thanks, your answer is in.</h1><p class="lede">You can close this page.</p>`);

export const formBusyHtml = (siteName: string) => shell('Try again soon', siteName, `<h1>Too many answers right now</h1><p class="lede">Wait a few minutes and send it again.</p>`);

export const formClosedHtml = (siteName: string) => shell('Form closed', siteName, `<h1>This form isn’t open</h1><p class="lede">The link is wrong, or the people who made the form have closed it.</p>`);

// Headers for the form page: no script, and the form may only post back here.
export const formHeaders: Record<string, string> = {
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};
