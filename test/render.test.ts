import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";

class Element {
  children: Element[] = [];
  paints = 0;
  text = "";
  cls = "";
  style = { setProperty() {} };
  doc = { createTextNode: (text: string) => Object.assign(new Element(), { text }) };
  addClass() {}
  createEl(_tag: string, options: { cls: string; text?: string }) {
    const child = Object.assign(new Element(), options);
    this.appendChild(child);
    return child;
  }
  appendChild(child: Element) { this.children.push(child); }
  empty() { this.paints++; this.children = []; }
  all(): Element[] { return [this, ...this.children.flatMap((el) => el.all())]; }
}

const bundle = build({
  entryPoints: ["src/main.ts"], bundle: true, external: ["obsidian", "@codemirror/*"],
  write: false, format: "cjs", target: "es2021",
});

interface Block {
  onload(): void;
  draw(): Promise<void>;
}

interface TestPlugin {
  onload(): Promise<void>;
  onunload(): void;
  settings: { fontSize: number };
  saveData(data: { fontSize: number }): Promise<void>;
  saveSettings(redraw: boolean): Promise<void>;
  blocks: Set<Block>;
  processor(source: string, root: Element, context: { addChild(child: Block): void }): Promise<void>;
}

async function harness() {
  const pending: (() => void)[] = [];
  const obsidian = {
    Plugin: class {
      async loadData() { return null; }
      addSettingTab() {}
      addCommand() {}
      registerEditorExtension() {}
      registerMarkdownCodeBlockProcessor(_id: string, processor: unknown) {
        Object.assign(this, { processor });
      }
    },
    PluginSettingTab: class {},
    MarkdownRenderChild: class {
      containerEl: Element;
      constructor(root: Element) { this.containerEl = root; }
      onunload() {}
      unload() { this.onunload(); }
    },
    loadMathJax: () => new Promise<void>((resolve) => pending.push(resolve)),
    renderMath: (tex: string) => {
      if (tex === "bad") throw new Error("Invalid math");
      return Object.assign(new Element(), { text: "math " + tex });
    },
    finishRenderMath: async () => {},
  };
  const module = { exports: {} as { default: new () => TestPlugin } };
  const require = createRequire(import.meta.url);
  runInNewContext((await bundle).outputFiles[0].text, {
    module, require: (name: string) => name === "obsidian" ? obsidian : require(name),
  });
  const plugin = new module.exports.default();
  await plugin.onload();
  const root = new Element();
  const draw = plugin.processor("Title $n$\n-\n-\nx\n  y\n\n\n  $bad$", root, {
    addChild: (child) => child.onload(),
  });
  return { root, plugin, draw, pending, block: [...plugin.blocks][0] };
}

test("the newest math draw wins, with literal fallback and unbroken guides", async () => {
  const { root, block, draw, pending } = await harness();
  const redraw = block.draw();
  pending[1]();
  await redraw;
  pending[0]();
  await draw;
  assert.equal(root.paints, 1);
  assert.ok(root.all().some((el) => el.text === "math n"));
  assert.ok(root.all().some((el) => el.text === "$bad$"));
  assert.equal(root.all().filter((el) => el.cls === "algo-indent").length, 4);
});

test("unloading while MathJax loads leaves the container alone", async () => {
  const { root, plugin, draw, pending } = await harness();
  plugin.onunload();
  pending[0]();
  await draw;
  assert.equal(root.paints, 0);
  assert.equal(plugin.blocks.size, 0);
});

test("rapid settings changes coalesce while an earlier write is pending", async () => {
  const { plugin, pending, draw } = await harness();
  pending[0]();
  await draw;
  const sizes: number[] = [];
  const finish: (() => void)[] = [];
  plugin.saveData = ({ fontSize }) => {
    sizes.push(fontSize);
    return new Promise((resolve) => finish.push(resolve));
  };
  plugin.settings.fontSize = 80;
  const first = plugin.saveSettings(false);
  await Promise.resolve();
  plugin.settings.fontSize = 90;
  const second = plugin.saveSettings(false);
  plugin.settings.fontSize = 110;
  assert.equal(plugin.saveSettings(false), second);
  assert.deepEqual(sizes, [80]);
  finish[0]();
  await first;
  assert.deepEqual(sizes, [80, 110]);
  finish[1]();
  await second;
});
