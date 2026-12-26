import test from "node:test";
import assert from "node:assert/strict";
import { blockLink, findFences, idFromTitle, insertAlgoBlock } from "../src/link.ts";

const lines = (text: string) => text.split("\n");

test("fences: algo or not, closed or not", () => {
  const found = findFences(lines("a\n```algo\nT\n```\nb\n```python\nx\n```\n```algo\nT"));
  assert.deepEqual(found, [
    { algo: true, open: 1, close: 3 },
    { algo: false, open: 5, close: 7 },
    { algo: true, open: 8, close: null },
  ]);
});

test("fences: a longer fence wraps shorter ones, tildes are closed by tildes", () => {
  assert.deepEqual(findFences(lines("````\n```algo\nT\n```\n````")), [{ algo: false, open: 0, close: 4 }]);
  assert.deepEqual(findFences(lines("~~~algo\n```\nx\n~~~")), [{ algo: true, open: 0, close: 3 }]);
});

test("fences: a line of inline code opens nothing, whatever its length", () => {
  const algo = "```algo\nT\n```";
  for (const line of ["```code```", "  ````a``` b````", "``` a ` b"]) {
    assert.deepEqual(findFences(lines(`${line}\n${algo}`)), [{ algo: true, open: 1, close: 3 }], line);
  }
  // Only a backtick fence has this rule: a tilde fence may have backticks after its marks.
  assert.deepEqual(findFences(lines("~~~algo `x`\nT\n~~~")), [{ algo: true, open: 0, close: 2 }]);
  // Inside a fence such a line is text.
  assert.deepEqual(findFences(lines("````\n```code```\n````")), [{ algo: false, open: 0, close: 2 }]);
  assert.deepEqual(findFences(lines("```\n```code```\n```")), [{ algo: false, open: 0, close: 2 }]);
});

test("ids come from the name before the argument list", () => {
  assert.equal(idFromTitle("SiftUp(i)"), "SiftUp");
  assert.equal(idFromTitle("Priority Queue"), "PriorityQueue");
  assert.equal(idFromTitle("binary search"), "BinarySearch");
  assert.equal(idFromTitle("Merge-Sort(A)"), "Merge-Sort");
  assert.equal(idFromTitle("HeapSort(A[1,...,n])"), "HeapSort");
  assert.equal(idFromTitle("Mönch's sort"), "MnchsSort");
  for (const t of ["", "(x)", "排序", "  "]) assert.equal(idFromTitle(t), "Algo", t);
});

test("a link to a block without an id adds one right after the fence", () => {
  const note = "text\n```algo\nSiftUp(i)\nInput: i\nOutput: -\nx <- 1\n```\n\nmore";
  assert.deepEqual(blockLink(lines(note), 4), {
    id: "SiftUp",
    alias: "SiftUp",
    insert: { line: 6, text: "\n^SiftUp" },
  });
  // Any line of the block works, the fences included, and nothing outside it.
  for (const at of [1, 2, 5, 6]) assert.equal(blockLink(lines(note), at)?.id, "SiftUp");
  for (const at of [0, 7, 8]) assert.equal(blockLink(lines(note), at), null);
});

test("a block below a line of inline code can be linked", () => {
  const link = blockLink(lines("```code```\n\n```algo\nSiftUp(i)\nI\nO\nx\n```"), 3);
  assert.deepEqual(link, { id: "SiftUp", alias: "SiftUp", insert: { line: 7, text: "\n^SiftUp" } });
});

test("an id that is already there is reused", () => {
  const note = "```algo\nSiftUp(i)\nI\nO\nx\n```\n^heap-up\n\ntext";
  assert.deepEqual(blockLink(lines(note), 2), { id: "heap-up", alias: "SiftUp", insert: null });
});

test("an existing id without a blank line after it gets one", () => {
  // `^id` straight above another fence or text is a paragraph, not an id of the block.
  const note = "```algo\nA\nI\nO\nx\n```\n^A\n```algo\nB";
  assert.deepEqual(blockLink(lines(note), 1), { id: "A", alias: "A", insert: { line: 6, text: "\n" } });
  assert.deepEqual(blockLink(lines("```algo\nA\nI\nO\nx\n```\n^A\ntext"), 1)!.insert, { line: 6, text: "\n" });
  // At the end of the note, or with the blank line there, nothing is added.
  assert.equal(blockLink(lines("```algo\nA\nI\nO\nx\n```\n^A"), 1)!.insert, null);
  assert.equal(blockLink(lines("```algo\nA\nI\nO\nx\n```\n^A\n\n```algo\nB"), 1)!.insert, null);
});

test("text or a fence right after the fence is kept apart from the id", () => {
  const next = blockLink(lines("```algo\nA\nI\nO\nx\n```\nlooks like text"), 1)!;
  assert.equal(next.insert!.text, "\n^A\n");
  // A following fence needs one too: without it the id line is a paragraph, and not an id of the block.
  assert.equal(blockLink(lines("```algo\nA\nI\nO\nx\n```\n```algo\nB"), 1)!.insert!.text, "\n^A\n");
  // A blank line or the end of the note already is the gap.
  assert.equal(blockLink(lines("```algo\nA\nI\nO\nx\n```\n\nB"), 1)!.insert!.text, "\n^A");
  assert.equal(blockLink(lines("```algo\nA\nI\nO\nx\n```"), 1)!.insert!.text, "\n^A");
});

test("an id that is taken gets a number, wherever the other one is written", () => {
  const note = [
    "> [!definition]",
    ">^CompleteBinaryTree",
    "a paragraph ^Para",
    "```algo",
    "CompleteBinaryTree",
    "I",
    "O",
    "x",
    "```",
    "```algo",
    "Para(x)",
    "I",
    "O",
    "x",
    "```",
    "```algo",
    "HeapSort(A)",
    "I",
    "O",
    "x",
    "```",
    "^HeapSort",
    "```algo",
    "HeapSort(A)",
    "I",
    "O",
    "x",
    "```",
  ];
  assert.equal(blockLink(note, 4)!.id, "CompleteBinaryTree-2");
  assert.equal(blockLink(note, 10)!.id, "Para-2");
  assert.equal(blockLink(note, 23)!.id, "HeapSort-2");
  // The first one already has its id. It sits right above a fence, so the blank line it needs is added.
  assert.deepEqual(blockLink(note, 16), { id: "HeapSort", alias: "HeapSort", insert: { line: 21, text: "\n" } });
});

test("the title of a class block is its first line; untitled blocks fall back", () => {
  const cls = blockLink(lines("```algo\nPriority Queue\nData: H\n---\nA\nI\nO\nx\n```"), 4)!;
  assert.equal(cls.id, "PriorityQueue");
  assert.equal(cls.alias, "Priority Queue");

  const untitled = blockLink(lines("```algo\nInput: A\nOutput: B\nx\n```"), 1)!;
  assert.deepEqual([untitled.id, untitled.alias], ["Algo", "Algo"]);
  assert.equal(blockLink(lines("```algo\n---\nA\nI\nO\nx\n```"), 1)!.id, "Algo");
});

test("only closed algo blocks can be linked", () => {
  assert.equal(blockLink(lines("```python\nx\n```"), 1), null);
  assert.equal(blockLink(lines("```algo\nA\nI\nO\nx"), 1), null);
});

test("insertAlgoBlock surrounds blocks with blank lines and never splits a line mid-word", () => {
  const apply = (src: string, line: number, ch: number) => {
    const doc = src.split("\n");
    const ins = insertAlgoBlock(doc, { line, ch });
    const offset =
      doc
        .slice(0, ins.from.line)
        .map((l) => l.length + 1)
        .reduce((a, b) => a + b, 0) + ins.from.ch;
    const result = src.slice(0, offset) + ins.text + src.slice(offset);
    return { text: result, cursor: ins.cursor };
  };

  // Mid-word insertion moves below the current line with blank lines on both sides.
  const mid = apply("middle of a line.\nmore", 0, 8);
  assert.equal(mid.text, "middle of a line.\n\n```algo\n\nInput: \nOutput: \n\n```\n\nmore");
  assert.deepEqual(mid.cursor, { line: 3, ch: 0 });

  // Blank line between paragraphs adds padding before and after.
  const blank = apply("above\n\nbelow", 1, 0);
  assert.equal(blank.text, "above\n\n```algo\n\nInput: \nOutput: \n\n```\n\nbelow");
  assert.deepEqual(blank.cursor, { line: 3, ch: 0 });

  // Start of a non-empty line leaves a blank line before and after.
  const start = apply("above\nbelow", 1, 0);
  assert.equal(start.text, "above\n\n```algo\n\nInput: \nOutput: \n\n```\n\nbelow");
  assert.deepEqual(start.cursor, { line: 3, ch: 0 });
});

test("fences use the complete language name and skip indented code", () => {
  const note = "    ```\n```algo-draft\nT\n```\n```ALGO extra\nT\n```";
  assert.deepEqual(findFences(lines(note)), [
    { algo: false, open: 1, close: 3 }, { algo: true, open: 4, close: 6 },
  ]);
});

test("list and quote prefixes survive new block links", () => {
  const list = lines("- ```algo\n  Sort\n  ```\n\n```algo\nReal\n```");
  assert.equal(blockLink(list, 1)?.insert?.text, "\n  ^Sort");
  assert.equal(blockLink(list, 5)?.id, "Real");
  const callout = lines("> [!note]\n> > ~~~algo\n> >\n> > Binary Search\n> > ~~~\n> > next");
  assert.equal(blockLink(callout, 3)?.insert?.text, "\n> > ^BinarySearch\n> >");
});

test("the insert command replaces a whitespace-only line", () => {
  const insertion = insertAlgoBlock(["    "], { line: 0, ch: 2 });
  assert.equal(insertion.from.ch, 0);
  assert.equal(insertion.to?.ch, 4);
  assert.ok(insertion.text.startsWith("```algo"));
});

test("leaving an unclosed callout or list ends its editor scope", () => {
  assert.deepEqual(findFences(lines("> ```algo\n> Title\noutside")), []);
  assert.deepEqual(findFences(lines("- ~~~algo\n  Title\noutside")), []);
});
