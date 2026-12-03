// A small regular expression matcher that cannot hang. The built-in engine backtracks, so a pattern
// such as ^(a+)+$ takes exponential time on the wrong text. People write patterns in formulas that run
// in everyone's browser and on the server, so those go through this one instead. It follows every
// possible match at once, one character at a time: the work is at most pattern size x text length.
//
// It answers yes or no only. It knows literals, ".", classes, \d \w \s \b, anchors, groups, "|" and the
// usual repeats. Look-around and back-references cannot be matched this way and are refused.

type Test = (c: number) => boolean;
type Node =
  | { n: 'char'; test: Test }
  | { n: 'assert'; kind: '^' | '$' | 'b' | 'B' }
  | { n: 'seq'; items: Node[] }
  | { n: 'alt'; items: Node[] }
  | { n: 'rep'; item: Node; min: number; max: number };
type Inst =
  | { op: 'char'; test: Test }
  | { op: 'assert'; kind: '^' | '$' | 'b' | 'B' }
  | { op: 'split'; a: number; b: number }
  | { op: 'jump'; a: number }
  | { op: 'match' };

const MAX_PATTERN = 200;
const MAX_PROGRAM = 2000;
const MAX_REPEAT = 1000;
const MAX_NEST = 40;

const bad = (): never => {
  throw new Error('Unsupported pattern');
};

const isDigit: Test = (c) => c >= 48 && c <= 57;
const isWord: Test = (c) => isDigit(c) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const isSpace: Test = (c) =>
  (c >= 9 && c <= 13) || c === 32 || c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
const isNewline: Test = (c) => c === 10 || c === 13 || c === 0x2028 || c === 0x2029;
const not = (t: Test): Test => (c) => !t(c);
const CLASSES: Record<string, Test> = { d: isDigit, D: not(isDigit), w: isWord, W: not(isWord), s: isSpace, S: not(isSpace) };
const CONTROLS: Record<string, number> = { n: 10, r: 13, t: 9, f: 12, v: 11, 0: 0 };

function parse(src: string): Node {
  let i = 0;
  let nest = 0;

  // After a backslash: a class such as \d, or the one character it stands for.
  function escape(): Test | number {
    const c = src[i++];
    if (c === undefined) return bad();
    if (Object.hasOwn(CLASSES, c)) return CLASSES[c];
    if (Object.hasOwn(CONTROLS, c)) return CONTROLS[c];
    if (c === 'x' || c === 'u') {
      const len = c === 'x' ? 2 : 4;
      const hex = src.slice(i, i + len);
      if (!new RegExp(`^[0-9a-fA-F]{${len}}$`).test(hex)) return c.charCodeAt(0);
      i += len;
      return parseInt(hex, 16);
    }
    // \1 (back-reference), \k, \p, \c: not supported.
    if (/[1-9kpPc]/.test(c)) return bad();
    return c.charCodeAt(0);
  }

  function charClass(): Test {
    const negate = src[i] === '^';
    if (negate) i += 1;
    const tests: Test[] = [];
    for (;;) {
      if (i >= src.length) return bad();
      if (src[i] === ']') {
        i += 1;
        break;
      }
      const one = (): Test | number => {
        const c = src[i++];
        if (c !== '\\') return c.charCodeAt(0);
        if (src[i] === 'b') {
          i += 1;
          return 8;
        }
        return escape();
      };
      const from = one();
      if (src[i] === '-' && src[i + 1] !== undefined && src[i + 1] !== ']') {
        i += 1;
        const to = one();
        if (typeof from !== 'number' || typeof to !== 'number' || to < from) return bad();
        tests.push((c) => c >= from && c <= to);
      } else {
        tests.push(typeof from === 'number' ? (c) => c === from : from);
      }
    }
    return negate ? (c) => !tests.some((t) => t(c)) : (c) => tests.some((t) => t(c));
  }

  function atom(): Node {
    const c = src[i++];
    switch (c) {
      case '.': return { n: 'char', test: not(isNewline) };
      case '^':
      case '$': return { n: 'assert', kind: c };
      case '[': return { n: 'char', test: charClass() };
      case '(': {
        if (src[i] === '?') {
          if (src[i + 1] !== ':') return bad();
          i += 2;
        }
        if (++nest > MAX_NEST) return bad();
        const inner = alternatives();
        nest -= 1;
        if (src[i] !== ')') return bad();
        i += 1;
        return inner;
      }
      case '\\': {
        if (src[i] === 'b' || src[i] === 'B') return { n: 'assert', kind: src[i++] as 'b' | 'B' };
        const e = escape();
        return { n: 'char', test: typeof e === 'number' ? (x) => x === e : e };
      }
      case '*':
      case '+':
      case '?': return bad();
      case '{':
        if (/^\d+(,\d*)?\}/.test(src.slice(i, i + 20))) return bad();
        return { n: 'char', test: (x) => x === 123 };
      default: {
        const code = c.charCodeAt(0);
        return { n: 'char', test: (x) => x === code };
      }
    }
  }

  function sequence(): Node {
    const items: Node[] = [];
    while (i < src.length && src[i] !== '|' && src[i] !== ')') {
      let node = atom();
      const c = src[i];
      let range: [number, number] | null = null;
      if (c === '*') range = [0, Infinity];
      else if (c === '+') range = [1, Infinity];
      else if (c === '?') range = [0, 1];
      if (range) i += 1;
      else if (c === '{') {
        const m = /^\{(\d{1,6})(,(\d{0,6}))?\}/.exec(src.slice(i, i + 20));
        if (m) {
          range = [Number(m[1]), m[2] === undefined ? Number(m[1]) : m[3] ? Number(m[3]) : Infinity];
          i += m[0].length;
        }
      }
      if (range) {
        const [min, max] = range;
        if (node.n === 'assert' || max < min || min > MAX_REPEAT || (max !== Infinity && max > MAX_REPEAT)) return bad();
        // A lazy repeat matches the same texts, so its "?" changes nothing here.
        if (src[i] === '?') i += 1;
        if (src[i] === '*' || src[i] === '+' || src[i] === '?') return bad();
        node = { n: 'rep', item: node, min, max };
      }
      items.push(node);
    }
    return { n: 'seq', items };
  }

  function alternatives(): Node {
    const items = [sequence()];
    while (src[i] === '|') {
      i += 1;
      items.push(sequence());
    }
    return items.length === 1 ? items[0] : { n: 'alt', items };
  }

  const root = alternatives();
  return i < src.length ? bad() : root;
}

function compile(root: Node): Inst[] {
  const out: Inst[] = [];
  const add = (inst: Inst): number => {
    if (out.length >= MAX_PROGRAM) return bad();
    return out.push(inst) - 1;
  };
  const emit = (node: Node): void => {
    switch (node.n) {
      case 'char':
        add({ op: 'char', test: node.test });
        return;
      case 'assert':
        add({ op: 'assert', kind: node.kind });
        return;
      case 'seq':
        for (const x of node.items) emit(x);
        return;
      case 'alt': {
        const ends: number[] = [];
        node.items.forEach((x, k) => {
          if (k === node.items.length - 1) return emit(x);
          const at = add({ op: 'split', a: out.length + 1, b: 0 });
          emit(x);
          ends.push(add({ op: 'jump', a: 0 }));
          (out[at] as { b: number }).b = out.length;
        });
        for (const e of ends) (out[e] as { a: number }).a = out.length;
        return;
      }
      case 'rep': {
        for (let k = 0; k < node.min; k++) emit(node.item);
        if (node.max === Infinity) {
          const at = add({ op: 'split', a: out.length + 1, b: 0 });
          emit(node.item);
          add({ op: 'jump', a: at });
          (out[at] as { b: number }).b = out.length;
        } else {
          const splits: number[] = [];
          for (let k = node.min; k < node.max; k++) {
            splits.push(add({ op: 'split', a: out.length + 1, b: 0 }));
            emit(node.item);
          }
          for (const s of splits) (out[s] as { b: number }).b = out.length;
        }
      }
    }
  };
  emit(root);
  add({ op: 'match' });
  return out;
}

// Whether `pattern` matches anywhere in `text`. Throws on a pattern it does not support.
// `spend` hears how many steps each character took, so a caller can stop an expensive run by throwing.
export function safeTest(pattern: string, text: string, spend: (steps: number) => void = () => undefined): boolean {
  if (pattern.length > MAX_PATTERN) return bad();
  const prog = compile(parse(pattern));
  const seen = new Int32Array(prog.length).fill(-1);
  let now: number[] = [];
  for (let pos = 0; pos <= text.length; pos++) {
    const c = pos < text.length ? text.charCodeAt(pos) : -1;
    const before = pos > 0 && isWord(text.charCodeAt(pos - 1));
    const boundary = before !== (c >= 0 && isWord(c));
    // Everything reachable here without reading a character. A match may also start here.
    const stack = [...now, 0];
    const ready: number[] = [];
    let steps = 1;
    while (stack.length) {
      const at = stack.pop()!;
      if (seen[at] === pos) continue;
      seen[at] = pos;
      steps += 1;
      const inst = prog[at];
      if (inst.op === 'match') {
        spend(steps);
        return true;
      }
      if (inst.op === 'char') ready.push(at);
      else if (inst.op === 'jump') stack.push(inst.a);
      else if (inst.op === 'split') stack.push(inst.b, inst.a);
      else {
        const ok = inst.kind === '^' ? pos === 0 : inst.kind === '$' ? c < 0 : inst.kind === 'b' ? boundary : !boundary;
        if (ok) stack.push(at + 1);
      }
    }
    spend(steps);
    if (c < 0) break;
    now = [];
    for (const at of ready) if ((prog[at] as { test: Test }).test(c)) now.push(at + 1);
  }
  return false;
}
