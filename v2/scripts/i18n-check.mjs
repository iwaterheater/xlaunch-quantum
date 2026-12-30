// Lists every string the site translates and, per language, which ones have no translation yet.
//   node scripts/i18n-check.mjs            summary (and translations whose {placeholders} differ from the English)
//   node scripts/i18n-check.mjs ru         prints the missing ru keys as JSON (ready to translate)
//
// Strings are found with the TypeScript parser, so this sees more than t("..."):
// - calls t, the docs' r (rich text) and kw (search words), and the legal page's tr, including `a ? "x" : "y"`;
// - data that is translated where it is shown: the legal text.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ts = createRequire(import.meta.url)("typescript");
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) {
      if (e.name !== "i18n") walk(p);
    } else if (/\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts")) files.push(p);
  }
})(path.join(root, "src"));

// Calls that translate their first argument, and where (null: everywhere).
const CALLEES = { t: null, r: /pages\/docs\//, kw: /pages\/docs\//, tr: /pages\/Legal\.tsx$/ };
// Constants whose strings are translated where they are shown: every string, or only the named properties.
const DATA = [
  { file: /pages\/legal\/text\.ts$/, vars: ["TERMS", "PRIVACY", "OPERATOR"], all: true },
];

const keys = new Set();
const isStr = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);
/** The literal strings an expression can be (through ?:, || and ??). */
function literals(n, out) {
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n)) n = n.expression;
  if (isStr(n)) out.push(n.text);
  else if (ts.isConditionalExpression(n)) (literals(n.whenTrue, out), literals(n.whenFalse, out));
  else if (ts.isBinaryExpression(n) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken.kind))
    (literals(n.left, out), literals(n.right, out));
  return out;
}

for (const file of files) {
  const rel = path.relative(path.join(root, "src"), file).split(path.sep).join("/");
  const sf = ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const data = DATA.filter((d) => d.file.test(rel));
  const visit = (n, inData) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text in CALLEES && n.arguments.length) {
      const only = CALLEES[n.expression.text];
      if (!only || only.test(rel)) for (const k of literals(n.arguments[0], [])) if (k.trim()) keys.add(k);
    }
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) inData = data.find((d) => d.vars.includes(n.name.text)) ?? inData;
    if (inData && isStr(n) && n.text.trim()) {
      const p = n.parent;
      const isName = ts.isPropertyAssignment(p) && p.name === n;
      const wanted = inData.all || (ts.isPropertyAssignment(p) && p.initializer === n && ts.isIdentifier(p.name) && inData.props.includes(p.name.text));
      if (!isName && wanted) keys.add(n.text);
    }
    ts.forEachChild(n, (c) => visit(c, inData));
  };
  visit(sf, undefined);
}

// Dictionaries are TS modules of the form `const dict: Record<string, string> = { "English": "Translation", ... }`.
function load(lang) {
  const p = path.join(root, "src/i18n", `${lang}.ts`);
  const src = fs.readFileSync(p, "utf8");
  const body = src.slice(src.indexOf("= {") + 2, src.lastIndexOf("}") + 1);
  try {
    return Function(`return (${body})`)();
  } catch (e) {
    console.error(`could not parse ${p}: ${e.message}`);
    return {};
  }
}

const holes = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join(" ");
const langs = ["ko", "zh", "ja", "es", "vi", "ru"];
const want = process.argv[2];
if (want) {
  const d = load(want);
  console.log(
    JSON.stringify(
      [...keys].filter((k) => !(k in d)),
      null,
      1,
    ),
  );
} else {
  console.log(`${keys.size} strings in src/`);
  for (const l of langs) {
    const d = load(l);
    const missing = [...keys].filter((k) => !(k in d)).length;
    const stale = Object.keys(d).filter((k) => !keys.has(k)).length;
    const bad = Object.entries(d).filter(([k, v]) => keys.has(k) && holes(k) !== holes(v));
    console.log(`${l}: ${keys.size - missing} translated, ${missing} missing, ${stale} unused${bad.length ? `, ${bad.length} with wrong {placeholders}` : ""}`);
    for (const [k] of bad) console.log(`  ${JSON.stringify(k)}`);
  }
}
