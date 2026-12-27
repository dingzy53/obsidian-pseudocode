// Pure note logic: where fenced blocks start and end, and which `^id` line a block can be linked by.

import { fieldOf, isSeparator } from "./parse.ts";

// Quote markers belong to the note. Preserve them on newly inserted lines.
export function quotePrefix(line: string): string {
  return /^(?: {0,3}>[ \t]?)+/.exec(line)?.[0] ?? "";
}

const LIST = /^ {0,3}(?:[-+*]|\d{1,9}[.)])[ \t]+/;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

export interface Fence {
  algo: boolean;
  // Line numbers count from 0. `close` is null while the block is still open at the end of the text.
  open: number;
  close: number | null;
}

// Every fenced block in `lines`. A longer fence wraps shorter ones, and a tilde fence is not closed by backticks.
export function findFences(lines: Iterable<string>): Fence[] {
  const out: Fence[] = [];
  let mark = "";
  let depth = 0;
  let listIndent = 0;
  let current: Fence | null = null;
  let n = -1;
  for (const text of lines) {
    n++;
    const prefix = quotePrefix(text);
    const quotes = prefix.split(">").length - 1;
    let content = text.slice(prefix.length);
    if (current && (quotes < depth || (content.trim() && !content.startsWith(" ".repeat(listIndent))))) {
      // Leaving the container implicitly ends this unfinished block. A
      // subsequent cursor in plain text must not count as part of it.
      out.pop();
      current = null;
      listIndent = 0;
    }
    if (!current) {
      const list = LIST.exec(content);
      if (list) listIndent = list[0].length;
      else if (content.trim() && !content.startsWith(" ".repeat(listIndent))) listIndent = 0;
      content = content.slice(listIndent);
      const m = FENCE.exec(content);
      if (!m || (m[1][0] === "`" && m[2].includes("`"))) continue;
      mark = m[1];
      depth = quotes;
      current = { algo: /^\s*algo(?:\s|$)/i.test(m[2]), open: n, close: null };
      out.push(current);
    } else if (quotes === depth) {
      const m = FENCE.exec(content.startsWith(" ".repeat(listIndent)) ? content.slice(listIndent) : content);
      if (m && m[1][0] === mark[0] && m[1].length >= mark.length && !m[2].trim()) {
        current.close = n;
        current = null;
      }
    }
  }
  return out;
}

// Block identifiers hold Latin letters, digits and dashes.
const OWN_LINE = /^\s*(?:>\s*)*\^([A-Za-z0-9-]+)\s*$/;
const ANYWHERE = /(?:^|[\s>])\^([A-Za-z0-9-]+)\s*$/;

// `SiftUp(i)` becomes `SiftUp`, `Priority Queue` becomes `PriorityQueue`.
export function idFromTitle(title: string): string {
  const name = title.split("(")[0];
  const id = name
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z0-9-]/g, ""))
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("")
    .replace(/^-+|-+$/g, "");
  return id || "Algo";
}

// The name shown in a link: the title as written, up to its argument list.
function aliasFromTitle(title: string): string {
  return title.split("(")[0].replace(/[[\]|^#]/g, "").trim();
}

// Skip blank lines just as the renderer does.
function titleOf(lines: string[], fence: Fence): string {
  for (let i = fence.open + 1; i < (fence.close ?? lines.length); i++) {
    const first = lines[i].slice(quotePrefix(lines[i]).length).trim();
    if (first) return isSeparator(first) || fieldOf(first) ? "" : first;
  }
  return "";
}

export interface BlockLink {
  id: string;
  alias: string;
  // Set when the block has no id yet: the line to end the new text with, and the text.
  insert: { line: number; text: string } | null;
}

// What a link to the algo block around line `at` needs. Null outside a closed algo block.
export function blockLink(lines: string[], at: number): BlockLink | null {
  const fence = findFences(lines).find((f) => f.close !== null && f.open <= at && at <= f.close);
  if (!fence || !fence.algo || fence.close === null) return null;

  const title = titleOf(lines, fence);
  const alias = aliasFromTitle(title);
  const prefix = /^[\s>]*/.exec(lines[fence.close])![0];
  const gapText = "\n" + prefix.trimEnd();
  const own = OWN_LINE.exec(lines[fence.close + 1] ?? "");
  if (own) {
    // An id that sits right above more text is a paragraph of its own: give it the blank line it needs.
    const after = lines[fence.close + 2];
    const gap = after !== undefined && after.slice(quotePrefix(after).length).trim() !== "";
    const insert = gap ? { line: fence.close + 1, text: gapText } : null;
    return { id: own[1], alias: alias || own[1], insert };
  }

  const taken = new Set<string>();
  for (const line of lines) {
    const m = ANYWHERE.exec(line);
    if (m) taken.add(m[1].toLowerCase());
  }
  const base = idFromTitle(title);
  let id = base;
  for (let n = 2; taken.has(id.toLowerCase()); n++) id = `${base}-${n}`;

  // Obsidian attaches the id to the block above it only when a blank line follows. Text or another
  // fence right after it would make the id line a paragraph of its own, with no link target.
  const next = lines[fence.close + 1];
  const gap = next !== undefined && next.slice(quotePrefix(next).length).trim() !== "";
  return { id, alias: alias || id, insert: { line: fence.close, text: `\n${prefix}^${id}${gap ? gapText : ""}` } };
}

export interface BlockInsertion {
  from: { line: number; ch: number };
  to?: { line: number; ch: number };
  text: string;
  cursor: { line: number; ch: number };
}

const BLOCK_TEMPLATE = "```algo\n\nInput: \nOutput: \n\n```\n";

/** Places a blank-line-padded pseudocode block without splitting an active line mid-text. */
export function insertAlgoBlock(lines: string[], cursor: { line: number; ch: number }): BlockInsertion {
  const lineText = lines[cursor.line] ?? "";
  const nonEmpty = lineText.trim() !== "";

  if (!nonEmpty) {
    const prevNonEmpty = cursor.line > 0 && (lines[cursor.line - 1] ?? "").trim() !== "";
    const before = prevNonEmpty ? "\n" : "";
    return {
      from: { line: cursor.line, ch: 0 },
      to: { line: cursor.line, ch: lineText.length },
      text: before + BLOCK_TEMPLATE,
      cursor: { line: cursor.line + (before ? 1 : 0) + 1, ch: 0 },
    };
  }

  if (cursor.ch === 0) {
    const prevNonEmpty = cursor.line > 0 && (lines[cursor.line - 1] ?? "").trim() !== "";
    const before = prevNonEmpty ? "\n" : "";
    return {
      from: { line: cursor.line, ch: 0 },
      text: before + BLOCK_TEMPLATE + "\n",
      cursor: { line: cursor.line + (before ? 1 : 0) + 1, ch: 0 },
    };
  }

  return {
    from: { line: cursor.line, ch: lineText.length },
    text: "\n\n" + BLOCK_TEMPLATE,
    cursor: { line: cursor.line + 3, ch: 0 },
  };
}
