/**
 * The UI text rules, on what a user reads: the strings in `src/tui`, `src/core` and `src/cli` (help, setting
 * explanations, messages, banners) and the text written straight into their JSX (`<text>No commit selected</text>`).
 * Text with a space between words counts, so keys and names (`"color"`) don't, and a name in quotes or backticks inside
 * a message (`"colors" must be an object`) is left alone. Comments, regular expressions and identifiers are code, not
 * text.
 *
 * - `…`, not three dots.
 * - No semicolons.
 * - British spelling: colour, cancelled, behaviour, -ise (resize is both).
 * - No abbreviations but durations (ms, s, min): "for example", not "e.g.".
 */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");

const RULES: [string, RegExp][] = [
  ["three dots, not …", /\.\.\./],
  ["a semicolon", /;/],
  [
    "American spelling",
    /\b(colors?|colored|coloring|canceled|canceling|behaviors?|favorites?|gray|centers?|centered|analyzed?|\w{2,}[a-rt-z]iz(e|es|ed|ing|ation|ations))\b/i,
  ],
  [
    "an abbreviation",
    /\b(e\.g|i\.e|etc|repos?|info|msgs?|dirs?|args?|params?|envs?|approx|num|vs|deps|tmp|prev|pkgs?|btn)\b/i,
  ],
];

/** Words with a space between them: text a user reads, not a key or a name. */
const PROSE = /[A-Za-z]{2,} +[A-Za-z]/;
/** A name inside a message: its spelling is the name's, not the message's. */
const QUOTED = /"[^"\n]*"|'[^'\n]*'|`[^`\n]*`/g;

/** Each string literal's and template's text (its `${}` parts apart), with its line: comments and regexes skipped. */
function textsOf(source: string): { text: string; line: number }[] {
  const texts: { text: string; line: number }[] = [];
  let at = 0;
  let line = 1;
  // The last code character that isn't a space: after a value a `/` divides, else it starts a regular expression.
  let last = "";
  let depth = 0;
  // The brace depth at each open `${`: its `}` goes back to the template's text.
  const templates: number[] = [];
  const read = (end: string, template: boolean) => {
    const start = line;
    let text = "";
    while (at < source.length && source[at] !== end) {
      if (source[at] === "\\") {
        text += source[at + 1] === "n" ? "\n" : (source[at + 1] ?? "");
        at += 2;
        continue;
      }
      if (template && source[at] === "$" && source[at + 1] === "{") {
        texts.push({ text, line: start });
        templates.push(depth);
        at += 2;
        return;
      }
      if (source[at] === "\n") line++;
      text += source[at++];
    }
    at++;
    texts.push({ text, line: start });
    last = end;
  };
  while (at < source.length) {
    const c = source[at] as string;
    const next = source[at + 1];
    if (c === "/" && next === "/") {
      while (at < source.length && source[at] !== "\n") at++;
    } else if (c === "/" && next === "*") {
      at += 2;
      while (at < source.length && !(source[at] === "*" && source[at + 1] === "/")) {
        if (source[at] === "\n") line++;
        at++;
      }
      at += 2;
    } else if (c === '"' || c === "'" || c === "`") {
      at++;
      read(c, c === "`");
    } else if (c === "/" && !/[\w)\]$"'`]/.test(last)) {
      at++;
      let inClass = false;
      while (at < source.length && (source[at] !== "/" || inClass) && source[at] !== "\n") {
        if (source[at] === "\\") at++;
        else if (source[at] === "[") inClass = true;
        else if (source[at] === "]") inClass = false;
        at++;
      }
      at++;
      last = "/";
    } else if (c === "}" && templates.length > 0 && templates[templates.length - 1] === depth) {
      templates.pop();
      at++;
      read("`", true);
    } else {
      if (c === "\n") line++;
      if (c === "{") depth++;
      if (c === "}") depth--;
      if (!/\s/.test(c)) last = c;
      at++;
    }
  }
  return texts;
}

const transpiler = new Bun.Transpiler({ loader: "tsx" });

/**
 * The text written straight into JSX: Bun's transpiler makes each run of it (between tags and `{}`) a string, one the
 * source has no literal of. Its line is where its words first appear in the source after the text before it.
 */
function jsxTextsOf(source: string): { text: string; line: number }[] {
  const literals = new Set(textsOf(source).map(({ text }) => text));
  let from = 0;
  return textsOf(transpiler.transformSync(source))
    .filter(({ text }) => !literals.has(text))
    .map(({ text }) => {
      const words = text
        .trim()
        .split(/\s+/)
        .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      const found = new RegExp(words.join("\\s+"), "g");
      found.lastIndex = from;
      const match = found.exec(source);
      if (match) from = match.index + match[0].length;
      return { text, line: match ? source.slice(0, match.index).split("\n").length : 0 };
    });
}

/** What breaks a rule in `source`, its JSX text included for a `.tsx`: one line per text, with the rule. */
function breaches(source: string, tsx: boolean): string[] {
  return [...textsOf(source), ...(tsx ? jsxTextsOf(source) : [])].flatMap(({ text, line }) => {
    if (!PROSE.test(text)) return [];
    const prose = text.replace(QUOTED, "");
    return RULES.filter(([, rule]) => rule.test(prose)).map(([name]) => `${line}: ${name}: ${JSON.stringify(text)}`);
  });
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

test("the text a user reads keeps the UI text rules", () => {
  const found = ["src/tui", "src/core", "src/cli"]
    .flatMap(dir => sourceFiles(join(root, dir)))
    .flatMap(path =>
      breaches(readFileSync(path, "utf8"), path.endsWith(".tsx")).map(breach => `${relative(root, path)}:${breach}`),
    );
  expect(found).toEqual([]);
});

test("each rule catches its mistake in a string, a template's text or a message, and leaves code and names alone", () => {
  const source = `const a = "Loading more...";
const b = \`Fetched \${count}; nothing new\`;
const c = "The color of a branch";
const d = "Opens the repo in the browser";
const e = "Scan canceled by the user";
// A comment can say anything; e.g. color...
const f = { color: "gray", key: "a;b" };
const g = /a;b... color/.test(x) ? "Resize the window" : "Spread over more..." + "x";
throw new Error('"colors" must be an object');
const h = \`\${a}...\${b}\`;
const i = "Every 5 min, sorted by name";
const j = <box>
  <text>No commit selected; pick one</text>
  <text fg="gray">Loaded {count} more... of the
    colors</text>
  {count < limit && limit > 0 ? <text>Shows the behavior</text> : <text>Nothing left to show</text>}
  {/* A comment in JSX; e.g. color... */}
</box>;
function k<Colors>(list: Array<Colors>): Map<string, Colors> { return list.length < max && max > other; }`;
  expect(breaches(source, true)).toEqual([
    '1: three dots, not …: "Loading more..."',
    '2: a semicolon: "; nothing new"',
    '3: American spelling: "The color of a branch"',
    '4: an abbreviation: "Opens the repo in the browser"',
    '5: American spelling: "Scan canceled by the user"',
    '8: three dots, not …: "Spread over more..."',
    '13: a semicolon: "No commit selected; pick one"',
    '14: three dots, not …: " more... of the colors"',
    '14: American spelling: " more... of the colors"',
    '16: American spelling: "Shows the behavior"',
  ]);
});
