import { MarkdownRenderChild, Notice, Plugin, finishRenderMath, loadMathJax, renderMath } from "obsidian";
import { algoEditor } from "./editor.ts";
import { blockLink, insertAlgoBlock } from "./link.ts";
import { parse, parseGroup, type Group, type Model } from "./parse.ts";
import { render, type MathFn } from "./render.ts";
import { DEFAULT_SETTINGS, loadSettings, renderOptions, storedSettings, type Settings } from "./settings.ts";
import { AlgoSettingTab } from "./settings-tab.ts";
import { parseSnippets, type Snippet } from "./snippets.ts";

// One rendered block. Kept by the plugin while it is on screen, so a settings change can redraw it.
class AlgoBlock extends MarkdownRenderChild {
  private plugin: PlainPseudocode;
  private source: string;
  private readonly model: Model | Group;
  private sequence = 0;
  private detached = false;

  constructor(el: HTMLElement, plugin: PlainPseudocode, source: string) {
    super(el);
    this.plugin = plugin;
    this.source = source;
    this.model = parseGroup(source) ?? parse(source);
  }

  onload() {
    this.plugin.blocks.add(this);
  }

  onunload() {
    this.detached = true;
    this.plugin.blocks.delete(this);
  }

  async draw() {
    const seq = ++this.sequence;
    const current = () => !this.detached && seq === this.sequence;
    const literal: MathFn = (tex) => this.containerEl.doc.createTextNode(`$${tex}$`);
    let math = literal;
    let usedMath = false;
    if (this.source.includes("$")) {
      try {
        await loadMathJax();
        math = (tex) => {
          try {
            const node = renderMath(tex, false);
            usedMath = true;
            return node;
          } catch {
            return literal(tex);
          }
        };
      } catch (error) {
        console.error("plain-pseudocode: MathJax unavailable", error);
      }
    }
    if (!current()) return;
    const paint = (renderer: MathFn) => {
      this.containerEl.empty();
      render(this.model, this.containerEl, renderer, this.plugin.options);
    };
    paint(math);
    if (usedMath) {
      try {
        await finishRenderMath();
      } catch (error) {
        console.error("plain-pseudocode: Could not finish math", error);
        if (current()) paint(literal);
      }
    }
  }
}

export default class PlainPseudocode extends Plugin {
  settings: Settings = DEFAULT_SETTINGS;
  snippets: Snippet[] = [];
  blocks = new Set<AlgoBlock>();
  options = renderOptions(DEFAULT_SETTINGS);
  private stopped = false;
  private lastSave = Promise.resolve();
  private pendingSave: Promise<void> | null = null;
  private redrawPending = false;

  onunload() {
    this.stopped = true;
    for (const block of this.blocks) block.unload();
    this.blocks.clear();
  }

  async onload() {
    this.settings = loadSettings(await this.loadData());
    if (this.stopped) return;
    this.options = renderOptions(this.settings);
    this.loadSnippets();
    this.addSettingTab(new AlgoSettingTab(this.app, this));

    this.registerMarkdownCodeBlockProcessor("algo", (source, el, ctx) => {
      const block = new AlgoBlock(el, this, source);
      ctx.addChild(block);
      return block.draw();
    });

    this.registerEditorExtension(algoEditor(() => (this.settings.snippetsEnabled ? this.snippets : [])));

    this.addCommand({
      id: "insert-pseudocode-block",
      name: "Insert pseudocode block",
      editorCallback: (editor) => {
        const ins = insertAlgoBlock(editor.getValue().split("\n"), editor.getCursor());
        editor.replaceRange(ins.text, ins.from, ins.to);
        editor.setCursor(ins.cursor);
      },
    });

    this.addCommand({
      id: "copy-block-link",
      name: "Copy link to pseudocode block",
      editorCheckCallback: (checking, editor, ctx) => {
        const file = ctx.file;
        if (!file) return false;
        const lines = editor.getValue().split("\n");
        const link = blockLink(lines, editor.getCursor().line);
        if (!link) return false;
        if (checking) return true;

        if (link.insert) {
          const { line, text } = link.insert;
          editor.replaceRange(text, { line, ch: lines[line].length });
        }
        void this.copy(this.app.fileManager.generateMarkdownLink(file, "", `#^${link.id}`, link.alias));
        return true;
      },
    });
  }

  // The only use of the clipboard: the link is written to it, nothing is read from it.
  private async copy(text: string) {
    try {
      await activeWindow.navigator.clipboard.writeText(text);
      new Notice(`Copied ${text}`);
    } catch {
      new Notice("Could not copy the link");
    }
  }

  // Reads the snippet text from the settings. On a mistake the last working set stays active.
  loadSnippets(): string | null {
    const { snippets, error } = parseSnippets(this.settings.snippets);
    if (error === null) this.snippets = snippets;
    return error;
  }

  // `redraw` is for settings that change how a block looks.
  saveSettings(redraw = true): Promise<void> {
    this.redrawPending ||= redraw;
    if (this.pendingSave) return this.pendingSave;
    this.pendingSave = this.lastSave.then(async () => {
      this.pendingSave = null;
      const refresh = this.redrawPending;
      this.redrawPending = false;
      if (refresh && !this.stopped) {
        this.options = renderOptions(this.settings);
        for (const block of this.blocks) void block.draw().catch((error: unknown) => {
          console.error("plain-pseudocode: Could not redraw block", error);
        });
      }
      try {
        await this.saveData(storedSettings(this.settings));
      } catch (error) {
        console.error("plain-pseudocode: Could not save settings", error);
        if (!this.stopped) new Notice("Could not save pseudocode preferences.");
      }
    });
    this.lastSave = this.pendingSave;
    return this.pendingSave;
  }
}
