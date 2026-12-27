import { declaredFunctions, tokenize, type Field, type Group, type Keywords, type Model, type Token, type TokenizeOptions } from "./parse.ts";

// Builds a DOM node for `$tex$`. Injected so rendering never touches MathJax directly.
export type MathFn = (tex: string) => Node;

export interface RenderOptions {
  align: "left" | "center" | "right";
  // Percent of the surrounding text size.
  fontSize: number;
  font: "text" | "mono";
  lineNumbers: boolean;
  indentGuides: boolean;
  commentAlign: "right" | "inline";
  commentMarker: string;
  // Colour each kind of token. Off gives the black-and-white LaTeX look.
  colors: boolean;
  keywords: Keywords;
}

function el<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  tag: K,
  cls: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  return parent.createEl(tag, { cls, text });
}

export function render(model: Model | Group, root: HTMLElement, math: MathFn, options: RenderOptions): void {
  const marker = options.commentMarker.trim();

  const appendComment = (parent: HTMLElement, tokens: Token[], cls: string) => {
    // A no-break space, so a wrapped comment never leaves its marker behind.
    appendTokens(el(parent, "span", cls, marker ? `${marker}\u00a0` : ""), tokens);
  };

  const appendTokens = (parent: HTMLElement, tokens: Token[]) => {
    for (const tok of tokens) {
      switch (tok.t) {
        case "kw":
          el(parent, "span", `algo-kw algo-kw-${tok.k}`, tok.v);
          break;
        case "fn":
        case "str":
        case "num":
        case "sym":
          el(parent, "span", `algo-${tok.t}`, tok.v);
          break;
        case "code":
          el(parent, "code", "algo-code", tok.v);
          break;
        case "math":
          parent.appendChild(math(tok.v));
          break;
        case "comment":
          appendComment(parent, tok.c, "algo-comment");
          break;
        default:
          parent.appendChild(parent.doc.createTextNode(tok.v));
      }
    }
  };

  const classes = ["algo", `algo-${options.align}`];
  if (options.font === "mono") classes.push("algo-mono");
  if (!options.indentGuides) classes.push("algo-no-guides");
  if (options.colors) classes.push("algo-colors");
  const outer = el(root, "div", classes.join(" "));
  if (options.fontSize !== 100) outer.style.setProperty("--algo-font-size", `${options.fontSize / 100}em`);

  const box = el(outer, "div", "algo-box");
  const group = "members" in model;
  const models = group ? model.members : [model];
  // Numbers restart in every member, but they share one column, so the steps of all members line up.
  const widest = Math.max(0, ...models.map((m) => m.steps.filter((s) => !s.blank).length));
  box.style.setProperty("--algo-ln-w", `${String(widest).length}ch`);

  // Names declared in one member are styled in every member that calls them.
  const tokenizeOptions: TokenizeOptions = {
    keywords: options.keywords,
    functions: declaredFunctions(models.flatMap((m) => m.steps)),
  };

  const drawFields = (parent: HTMLElement, fields: Field[]) => {
    if (!fields.length) return;
    const grid = el(parent, "div", "algo-io");
    for (const { label, value } of fields) {
      el(grid, "span", "algo-io-label", `${label}:`);
      appendTokens(el(grid, "span", "algo-io-value"), tokenize(value, { plain: true }));
    }
  };

  // One algorithm: title, header rows and numbered steps.
  const drawModel = (parent: HTMLElement, m: Model) => {
    if (m.title) appendTokens(el(parent, "div", "algo-title"), tokenize(m.title, { plain: true }));
    drawFields(parent, m.fields);

    const body = el(parent, "div", "algo-body");
    let n = 0;
    let level = 0;
    m.steps.forEach((step, i) => {
      if (!step.blank) level = step.level;
      else if (i === 0 || !m.steps[i - 1].blank) {
        // Compute the shared depth only once for a run of blank lines.
        let next = i + 1;
        while (m.steps[next]?.blank) next++;
        level = Math.min(level, m.steps[next]?.level ?? 0);
      }
      const row = el(body, "div", step.blank ? "algo-line algo-blank" : "algo-line");
      if (options.lineNumbers) el(row, "span", "algo-ln", step.blank ? "" : String(++n));
      for (let k = 0; k < level; k++) el(row, "span", "algo-indent");
      if (step.blank) return;

      const tokens = tokenize(step.text, tokenizeOptions);
      const last = tokens[tokens.length - 1];
      if (last.t === "comment" && tokens.length === 1) {
        // A comment on its own line stays where it is written.
        appendComment(el(row, "span", "algo-text"), last.c, "algo-comment algo-comment-alone");
      } else if (last.t === "comment" && options.commentAlign === "right") {
        // A comment after a step goes to the right edge, or below the step when both do not fit.
        const content = el(row, "span", "algo-content");
        appendTokens(el(content, "span", "algo-text"), tokens.slice(0, -1));
        appendComment(content, last.c, "algo-comment algo-comment-right");
      } else {
        appendTokens(el(row, "span", "algo-text"), tokens);
      }
    });
  };

  if (!group) {
    drawModel(box, model);
    return;
  }

  box.addClass("algo-group");
  if (model.title) appendTokens(el(box, "div", "algo-title algo-group-title"), tokenize(model.title, { plain: true }));
  drawFields(box, model.fields);
  for (const note of model.notes) appendTokens(el(box, "div", "algo-group-note"), tokenize(note, { plain: true }));
  for (const member of model.members) drawModel(el(box, "div", "algo-member"), member);
}
