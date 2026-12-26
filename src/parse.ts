// Pure parsing logic. No imports, so it runs in Obsidian, in Node tests and in a browser harness alike.

export interface Step {
  level: number;
  text: string;
  blank: boolean;
}

export interface Field {
  label: string;
  value: string;
}

export interface Model {
  title: string;
  fields: Field[];
  steps: Step[];
}

// The kinds of keyword a step can show. Each has its own class, so each can have its own colour.
export type KeywordKind = "control" | "statement" | "operator" | "constant";

// The word lists a user can edit. `loop` words are shown as `control`, but only on `for` lines.
export type KeywordGroup = KeywordKind | "loop";
export type KeywordLists = Record<KeywordGroup, string>;
export type Keywords = Record<KeywordGroup, ReadonlySet<string>>;

export type Token =
  | { t: "text" | "fn" | "sym" | "math" | "str" | "num" | "code"; v: string }
  | { t: "kw"; v: string; k: KeywordKind }
  | { t: "comment"; c: Token[] };

export interface TokenizeOptions {
  // Header values and comments: math, symbols and code only.
  plain?: boolean;
  // Defaults to `DEFAULT_KEYWORDS`.
  keywords?: Keywords;
  // Names from `declaredFunctions`, styled where they are called.
  functions?: ReadonlySet<string>;
}

const TAB = 4;

// Close to the LaTeX `algorithmic` / `algpseudocode` / `algorithm2e` vocabulary.
export const DEFAULT_KEYWORDS: KeywordLists = {
  // Bold anywhere in a step.
  control:
    "if then else elif elsif elseif for foreach forall while do repeat until loop " +
    "switch case default otherwise try catch finally begin end " +
    "endif endfor endwhile endloop endswitch endfunction endprocedure " +
    "function procedure return break continue",
  // Only on a line that starts with for / foreach / forall, so "add x to S" stays plain.
  loop: "to downto from in each all by step parallel",
  // Only as the first word of a step, so "the error is small" stays plain.
  statement: "print read write input output call swap assert error throw raise yield goto exit halt",
  operator: "and or not xor mod",
  constant: "true false nil null",
};

export function compileKeywords(lists: KeywordLists): Keywords {
  const set = (s: string) => new Set(s.toLowerCase().split(/[\s,]+/).filter(Boolean));
  return {
    control: set(lists.control),
    loop: set(lists.loop),
    statement: set(lists.statement),
    operator: set(lists.operator),
    constant: set(lists.constant),
  };
}

const BUILT_IN = compileKeywords(DEFAULT_KEYWORDS);

const FIRST_WORD = /^\s*(?:parallel\s+)?([\p{L}\p{M}\p{N}_-]+)/iu;

const SYMBOLS: Record<string, string> = {
  "<-": "←",
  "->": "→",
  "<->": "↔",
  "=>": "⇒",
  "<=>": "⇔",
  "<=": "≤",
  ">=": "≥",
  "!=": "≠",
  "...": "…",
};

// Labelled header rows. Line 2 and line 3 may leave the label out.
const FIELD =
  /^\s*(inputs?|outputs?|require|ensure|data|result|param(?:eter)?s|returns|precondition|postcondition|globals?)\s*:(.*)$/i;

const expandTabs = (s: string) => s.replace(/\t/g, " ".repeat(TAB));

export function fieldOf(line: string): Field | null {
  const m = FIELD.exec(line);
  return m ? { label: m[1][0].toUpperCase() + m[1].slice(1), value: m[2].trim() } : null;
}

/** Shared with smart Enter so the editor and the renderer agree on the first step. */
export function readHeader(lines: string[]): { title: string; fields: Field[]; at: number } {
  const start = lines.findIndex((line) => line.trim());
  if (start < 0) return { title: "", fields: [], at: lines.length };
  const untitled = fieldOf(lines[start]) !== null;
  const first = untitled ? start : start + 1;
  const fields: Field[] = [];
  let at = first;
  for (; at < lines.length; at++) {
    const labelled = fieldOf(lines[at]);
    const value = lines[at].trim();
    // Only a titled block has two positional header slots.
    if (!labelled && (at > first + 1 || (untitled && value && value !== "-"))) break;
    const field = labelled ?? { label: at === first ? "Input" : "Output", value };
    if (field.value && field.value !== "-") fields.push(field);
  }
  return { title: untitled ? "" : lines[start].trim(), fields, at };
}

export function parse(source: string): Model {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const { title, fields, at } = readHeader(lines);
  const rest = lines.slice(at).map((l) => expandTabs(l.trimEnd()));
  const indentOf = (l: string) => l.length - l.trimStart().length;
  const indents = rest.filter((l) => l.trim()).map(indentOf);
  const base = indents.length ? indents.reduce((a, b) => Math.min(a, b)) : 0;
  const offsets = indents.map((n) => n - base).filter((n) => n > 0);
  // One stray space should not turn every four-space indent into four guides.
  const regular = offsets.filter((n) => n > 1);
  const unit = regular.length && offsets.filter((n) => n === 1).length === 1 && !regular.includes(2)
    ? regular.reduce((a, b) => Math.min(a, b))
    : offsets.length ? offsets.reduce((a, b) => Math.min(a, b)) : TAB;

  return {
    title,
    fields,
    steps: rest.map((l) =>
      l.trim()
        ? { level: Math.round((indentOf(l) - base) / unit), text: l.trim(), blank: false }
        : { level: 0, text: "", blank: true },
    ),
  };
}

// A line of dashes on its own splits a class block into its algorithms. It may be indented.
const SEPARATOR = /^\s*-{3,}\s*$/;

export const isSeparator = (line: string): boolean => SEPARATOR.test(line);

// A class block: a head of its own, then one model for every algorithm.
export interface Group {
  title: string;
  fields: Field[];
  // Lines of the head that are neither the title nor a labelled row.
  notes: string[];
  members: Model[];
}

// Reads a block that is split by separator lines, or returns null for an ordinary block.
export function parseGroup(source: string): Group | null {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  if (!lines.some(isSeparator)) return null;

  const parts: string[][] = [[]];
  for (const line of lines) {
    if (isSeparator(line)) parts.push([]);
    else parts[parts.length - 1].push(line);
  }
  const [head, ...rest] = parts;

  while (head.length && !head[0].trim()) head.shift();
  const untitled = head.length > 0 && fieldOf(head[0]) !== null;
  const group: Group = { title: untitled ? "" : (head.shift() ?? "").trim(), fields: [], notes: [], members: [] };
  for (const line of head) {
    const field = fieldOf(line);
    if (field) {
      if (field.value && field.value !== "-") group.fields.push(field);
    } else if (line.trim()) group.notes.push(line.trim());
  }

  for (const part of rest) {
    if (part.some((l) => l.trim())) group.members.push(parse(part.join("\n")));
  }
  return group;
}

const DECLARATION = /^(?:function|procedure)\s+([A-Za-z_][\w-]*)/i;

// Names introduced by `function foo(...)` / `procedure foo(...)`, so calls to them are styled too.
export function declaredFunctions(steps: Step[]): Set<string> {
  const names = new Set<string>();
  for (const step of steps) {
    const m = DECLARATION.exec(step.text);
    if (m) names.add(m[1]);
  }
  return names;
}

// One pass, earliest match wins:
// \$ | $math$ | //comment | `code` | "string" | symbol | Function( | function( | word | number
const INLINE =
  /\\\$|([$]{1,2})((?:\\.|[^$\\\n])+)\1|(\/\/)|`([^`\n]+)`|"(?:\\.|[^"\\\n])*"|<=>|<->|<-|->|<=|>=|=>|!=|\.{3}|\d+(?:\.\d+)?(?![\p{L}\p{M}\p{N}_])|[\p{L}\p{M}\p{N}_]+(?:-[\p{L}_][\p{L}\p{M}\p{N}_]*)*/gu;

// A name right after `function` / `procedure`.
const DECLARED_NAME = /\s+([A-Za-z_][\w-]*)/y;

// `end <- n`: a word that is assigned to is a variable, never a keyword.
const ASSIGNED = /^\s*(<-|:=|=(?![=>]))/;

export function tokenize(text: string, options: TokenizeOptions = {}): Token[] {
  const { plain = false, keywords = BUILT_IN, functions } = options;
  const first = text.search(/\S/);
  const firstWord = FIRST_WORD.exec(text)?.[1].toLowerCase() ?? "";
  // A custom control word can be the user's translation of a loop opener.
  const forLine = ["for", "foreach", "forall"].includes(firstWord) ||
    (keywords.control.has(firstWord) && !BUILT_IN.control.has(firstWord));
  const out: Token[] = [];
  let last = 0;
  const push = (t: Token) => {
    const prev = out[out.length - 1];
    if (t.t === "text" && prev && prev.t === "text") prev.v += t.v;
    else out.push(t);
  };
  const kindOf = (w: string, first: boolean): KeywordKind | null => {
    if (keywords.control.has(w)) return "control";
    if (keywords.operator.has(w)) return "operator";
    if (keywords.constant.has(w)) return "constant";
    if (forLine && keywords.loop.has(w)) return "control";
    return first && keywords.statement.has(w) ? "statement" : null;
  };

  const re = new RegExp(INLINE);
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const s = m[0];
    if (m.index > last) push({ t: "text", v: text.slice(last, m.index) });
    last = m.index + s.length;

    if (s === "\\$") push({ t: "text", v: "$" });
    else if (m[1] !== undefined) push({ t: "math", v: m[2] });
    else if (m[3] !== undefined && !plain) {
      const prev = out[out.length - 1];
      if (prev && prev.t === "text" && !(prev.v = prev.v.trimEnd())) out.pop();
      push({ t: "comment", c: tokenize(text.slice(last).trim(), { plain: true }) });
      last = text.length;
      break;
    }
    else if (m[4] !== undefined) push({ t: "code", v: m[4] });
    else if (s[0] === '"') push({ t: plain ? "text" : "str", v: s });
    else if (Object.prototype.hasOwnProperty.call(SYMBOLS, s)) push({ t: "sym", v: SYMBOLS[s] });
    else if (plain) push({ t: "text", v: s });
    else if (/^\d+(?:\.\d+)?$/.test(s)) push({ t: "num", v: s });
    else {
      const w = s.toLowerCase();
      const kind = ASSIGNED.test(text.slice(last)) ? null : kindOf(w, m.index === first);
      if (kind) {
        push({ t: "kw", v: s, k: kind });
        if (w === "function" || w === "procedure") {
          DECLARED_NAME.lastIndex = last;
          const name = DECLARED_NAME.exec(text);
          if (name) {
            push({ t: "text", v: text.slice(last, DECLARED_NAME.lastIndex - name[1].length) });
            push({ t: "fn", v: name[1] });
            last = re.lastIndex = DECLARED_NAME.lastIndex;
          }
        }
      }
      else if ((/^[A-Z]/.test(s) || functions?.has(s)) && text[last] === "(") push({ t: "fn", v: s });
      else {
        // In n-Max(x), the minus is subtraction, not part of the function name.
        const suffix = text[last] === "(" ? /-([A-Z][\w-]*)$/.exec(s) : null;
        if (suffix) {
          push({ t: "text", v: s.slice(0, -suffix[1].length) });
          push({ t: "fn", v: suffix[1] });
        } else push({ t: "text", v: s });
      }
    }
  }
  if (last < text.length) push({ t: "text", v: text.slice(last) });
  return out;
}

const ENDS_OPEN = /(\bdo|\bthen|\belse|\brepeat|\bloop|\bbegin|\botherwise|\btry|\bfinally|:)$/;
const STARTS_OPEN = /^(parallel\s+)?(for|foreach|forall|while|if|elif|elsif|elseif|else\s+if|switch|catch)\b/;

// Should pressing Enter after this line indent the next one?
// `strict` wants the closing `do` / `then` / `:`; otherwise a bare `for i from 1 to n` opens a block too.
export function opensBlock(line: string, strict = false): boolean {
  const s = line.replace(INLINE, (match, math, _tex, _comment, code) => {
    if (math || code !== undefined || match.startsWith('"')) return "value";
    return match;
  }).split("//", 1)[0].trim().toLowerCase();
  if (ENDS_OPEN.test(s) || /^(function|procedure)\b/.test(s)) return true;
  return !strict && STARTS_OPEN.test(s) && !/\b(do|then)\b/.test(s);
}
