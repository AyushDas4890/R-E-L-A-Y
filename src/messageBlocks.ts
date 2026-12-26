// A message's text as the blocks the reader sees: plain lines, fenced code and lists. Nothing here changes the
// stored text, so editing and quoting always start from exactly what was typed; format.tsx draws the result.

export interface ListLine {
  text: string;
  // How far in it sits, 0 to 3.
  depth: number;
  // The number as typed; a bullet has none.
  num?: number;
}

export type TextBlock =
  | { kind: 'lines'; lines: string[] }
  | { kind: 'quote'; lines: string[] }
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'list'; items: ListLine[] };

const ITEM = /^( {0,8}|\t{0,3})(?:[-*•]|(\d{1,3})\.) +(\S.*)$/;
// "```ts" on a line of its own names the language. Anything longer or with spaces in it is code.
const LANG = /^([a-z][\w+#.-]{0,19})[ \t]*\r?\n/i;

function listLine(line: string): ListLine | null {
  const m = ITEM.exec(line);
  if (!m) return null;
  const indent = m[1].startsWith('\t') ? m[1].length : Math.floor(m[1].length / 2);
  return { text: m[3], depth: Math.min(indent, 3), ...(m[2] ? { num: Number(m[2]) } : {}) };
}

function codeBlock(raw: string): TextBlock {
  const lang = LANG.exec(raw);
  const rest = lang ? raw.slice(lang[0].length) : '';
  // A word and nothing under it is the code itself, not a language with an empty block.
  if (lang && rest.trim()) return { kind: 'code', lang: lang[1], code: rest.replace(/\r?\n$/, '') };
  return { kind: 'code', lang: '', code: raw.replace(/^\r?\n/, '').replace(/\r?\n$/, '') };
}

export function messageBlocks(text: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  text.split('```').forEach((part, idx, parts) => {
    if (idx % 2 === 1) {
      blocks.push(codeBlock(part));
      return;
    }
    const lines = part.split('\n');
    // A code block has its own margins, so blank lines touching one would only add a second gap.
    if (idx > 0) while (lines.length && !lines[0].trim()) lines.shift();
    if (idx < parts.length - 1) while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    let run: string[] = [];
    const flush = () => {
      if (run.length) blocks.push({ kind: 'lines', lines: run });
      run = [];
    };
    for (const line of lines) {
      const item = listLine(line);
      const quoted = line.startsWith('> ') || line === '>';
      if (!item && !quoted) {
        // The same goes for a list or quote: the blank line that ends it is its margin.
        if (!run.length && !line.trim() && blocks.length && blocks[blocks.length - 1].kind !== 'lines') continue;
        run.push(line);
        continue;
      }
      while (run.length && !run[run.length - 1].trim()) run.pop();
      flush();
      const open = blocks[blocks.length - 1];
      if (item) {
        if (open?.kind === 'list') open.items.push(item);
        else blocks.push({ kind: 'list', items: [item] });
      } else if (open?.kind === 'quote') open.lines.push(line.slice(2));
      else blocks.push({ kind: 'quote', lines: [line.slice(2)] });
    }
    flush();
  });
  return blocks;
}
