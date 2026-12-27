// Pure snippet logic: reading the definitions, matching a trigger and filling in a replacement. No imports.

export interface Snippet {
  trigger: string;
  // Set for `r` snippets: the trigger as a pattern anchored at the cursor.
  pattern: RegExp | null;
  replacement: string;
  auto: boolean;
  lineStart: boolean;
  word: boolean;
  // "math": only between two dollars. "text": only outside them. null: anywhere.
  where: "math" | "text" | null;
  // Runs in the note text, outside every code block, instead of inside an algo block.
  note: boolean;
}

export interface Match {
  snippet: Snippet;
  // How many characters before the cursor the trigger covers.
  length: number;
  // Capture groups of a regex trigger, for `[[0]]`, `[[1]]`, ...
  groups: string[];
}

export interface Range {
  from: number;
  to: number;
}

export interface Expansion {
  text: string;
  // Tabstops in visiting order. Each entry holds every place that shares one number.
  stops: Range[][];
}

export const DEFAULT_SNIPPETS = `[
  // Type "for" and a space at the start of a line. Tab moves to the next value, then into the loop.
  { "trigger": "for ", "replacement": "for \${0:i} from \${1:1} to \${2:n}:\\n\\t$3", "options": "Ab" },

  // Type "mk" for inline math. Tab leaves the math.
  { "trigger": "mk", "replacement": "$\${0}$$1", "options": "Atw" },

  // In the note: type "algo" and a space at the start of a line for a new block.
  // Enter or Tab moves from the title to the input, the output and the first step.
  { "trigger": "algo ", "replacement": "\`\`\`algo\\n$0\\nInput: $1\\nOutput: $2\\n$3\\n\`\`\`", "options": "Abn" },

  // Inside a block: type "algo" and press Tab at the start of a line for the next algorithm.
  { "trigger": "algo", "replacement": "---\\n$0\\nInput: $1\\nOutput: $2\\n$3", "options": "bw" }
]
`;

// JSON, plus // and /* */ comments and trailing commas.
function relax(source: string): string {
  const dropCommas = (s: string) => s.replace(/,(\s*[\]}])/g, "$1");
  let out = "";
  let code = "";
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '"') {
      const start = i++;
      while (i < source.length && source[i] !== '"') i += source[i] === "\\" ? 2 : 1;
      out += dropCommas(code) + source.slice(start, ++i);
      code = "";
    } else if (c === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (c === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end < 0 ? source.length : end + 2;
      // Keep the line count, so JSON error positions still point at the right line.
      code += source.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
    } else {
      code += c;
      i++;
    }
  }
  return out + dropCommas(code);
}

function toSnippet(raw: unknown, n: number): Snippet {
  const fail = (why: string): never => {
    throw new Error(`Snippet ${n}: ${why}`);
  };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("expected { ... }");
  const { trigger, replacement, options = "" } = raw as Record<string, unknown>;
  if (typeof trigger !== "string" || !trigger) return fail('"trigger" must be a non-empty string');
  if (typeof replacement !== "string") return fail('"replacement" must be a string');
  if (typeof options !== "string") return fail('"options" must be a string');
  const unknown = /[^Abwrmtn]/.exec(options);
  if (unknown) fail(`unknown option "${unknown[0]}" (use A, b, w, r, m, t, n)`);
  if (options.includes("m") && options.includes("t")) fail('use "m" or "t", not both');

  let pattern: RegExp | null = null;
  if (options.includes("r")) {
    try {
      pattern = new RegExp(`(?:${trigger})$`);
    } catch (e) {
      fail(`bad regular expression (${e instanceof Error ? e.message : String(e)})`);
    }
  }
  return {
    trigger,
    pattern,
    replacement,
    auto: options.includes("A"),
    lineStart: options.includes("b"),
    word: options.includes("w"),
    where: options.includes("m") ? "math" : options.includes("t") ? "text" : null,
    note: options.includes("n"),
  };
}

// On any mistake the whole text is rejected, so a typo never half-applies.
export function parseSnippets(source: string): { snippets: Snippet[]; error: string | null } {
  let data: unknown;
  try {
    data = source.trim() ? JSON.parse(relax(source)) : [];
  } catch (error) {
    const where = error instanceof Error ? /line \d+ column \d+/i.exec(error.message)?.[0] : null;
    return { snippets: [], error: `Invalid JSON syntax${where ? " at " + where : ""}. Check commas, quotes and brackets.` };
  }
  try {
    if (!Array.isArray(data)) throw new Error("Expected a list of snippets inside [ ]");
    return { snippets: data.map((raw, i) => toSnippet(raw, i + 1)), error: null };
  } catch (e) {
    return { snippets: [], error: e instanceof Error ? e.message : String(e) };
  }
}

// Is the end of `text` between an opening `$` and its closing one? `\$` does not count.
function insideMath(text: string): boolean {
  let quote = "";
  let math = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") i++;
    else if (quote) {
      if (c === quote) quote = "";
    } else if (!math && (c === '"' || c === "`")) quote = c;
    else if (c === "$") {
      const size = text[i + 1] === "$" ? 2 : 1;
      if (!math || math === size) math = math ? 0 : size;
      i += size - 1;
    }
  }
  return math > 0;
}

// First snippet whose trigger ends at the cursor. `before` and `after` are the line around the cursor.
// `allowed` is asked last, about a snippet that fits in every other way.
export function matchSnippet(
  snippets: Snippet[],
  before: string,
  after: string,
  autoOnly: boolean,
  allowed: (snippet: Snippet) => boolean = () => true,
): Match | null {
  for (const snippet of snippets) {
    if (autoOnly && !snippet.auto) continue;
    let length = 0;
    let groups: string[] = [];
    if (snippet.pattern) {
      const m = snippet.pattern.exec(before);
      if (!m) continue;
      length = m[0].length;
      groups = m.slice(1).map((g) => g ?? "");
    } else if (before.endsWith(snippet.trigger)) {
      length = snippet.trigger.length;
    } else if (!autoOnly && !/^[\p{L}\p{M}\p{N}_]/u.test(after) && before.endsWith(snippet.trigger.trimEnd())) {
      // On Tab, the closing space of a trigger such as "for " may be left out.
      length = snippet.trigger.trimEnd().length;
    }
    if (!length) continue;

    const head = before.slice(0, before.length - length);
    if (snippet.where && (snippet.where === "math") !== insideMath(head)) continue;
    if (snippet.lineStart && head.trim()) continue;
    if (snippet.note && snippet.replacement.includes("\n") && after.trim()) continue;
    if (snippet.word && (/[\p{L}\p{M}\p{N}_]$/u.test(head) || /^[\p{L}\p{M}\p{N}_]/u.test(after))) continue;
    if (!allowed(snippet)) continue;
    return { snippet, length, groups };
  }
  return null;
}

interface Placeholder {
  index: number;
  end: number;
  stop?: number;
  value?: string;
  capture?: number;
}

// Allow balanced TeX groups inside a default, e.g. ${0:\frac{1}{n}}.
function placeholders(replacement: string): Placeholder[] {
  const pattern = /\\\$|\$\{(\d+)([:}])|\$(\d+)|\[\[(\d+)\]\]|\n|\t/g;
  const result: Placeholder[] = [];
  for (let match = pattern.exec(replacement); match; match = pattern.exec(replacement)) {
    const part: Placeholder = { index: match.index, end: pattern.lastIndex };
    const number = match[1] ?? match[3];
    if (number !== undefined) part.stop = Number(number);
    if (match[4] !== undefined) part.capture = Number(match[4]);
    if (match[2] === ":") {
      let depth = 1;
      let i = part.end;
      for (; i < replacement.length; i++) {
        if (replacement[i] === "\\") i++;
        else if (replacement[i] === "{") depth++;
        else if (replacement[i] === "}" && --depth === 0) break;
      }
      if (depth) break; // Keep the unfinished placeholder literal.
      part.value = replacement.slice(part.end, i);
      part.end = pattern.lastIndex = i + 1;
    }
    result.push(part);
  }
  return result;
}

// `indent` is the current line's leading whitespace, `unit` one level of indentation.
export function expand(replacement: string, groups: string[], indent: string, unit: string): Expansion {
  // A bare `$1` repeats the default of `${1:x}`, wherever that one sits.
  const defaults = new Map<number, string>();
  const parts = placeholders(replacement);
  for (const { stop, value } of parts) {
    if (stop !== undefined && value !== undefined && !defaults.has(stop)) defaults.set(stop, value);
  }

  const stops = new Map<number, Range[]>();
  let text = "";
  let last = 0;
  for (const part of parts) {
    const { stop, capture, index, end } = part;
    text += replacement.slice(last, index);
    last = end;
    if (replacement[index] === "\\") text += "$";
    else if (replacement[index] === "\n") text += "\n" + indent;
    else if (replacement[index] === "\t") text += unit;
    else if (capture !== undefined) text += groups[capture] ?? "";
    else if (stop !== undefined) {
      const value = part.value ?? defaults.get(stop) ?? "";
      const ranges = stops.get(stop) ?? [];
      ranges.push({ from: text.length, to: text.length + value.length });
      stops.set(stop, ranges);
      text += value;
    }
  }
  text += replacement.slice(last);

  return { text, stops: [...stops.keys()].sort((a, b) => a - b).map((n) => stops.get(n)!) };
}
