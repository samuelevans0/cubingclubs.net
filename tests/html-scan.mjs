// Finds ${...} interpolations inside HTML-building template literals in the
// pages' scripts that are not passed through an escape helper. Used by
// tests/xss.test.mjs; run directly to list findings:
//   node tests/html-scan.mjs public/*.html
import { readFileSync } from 'node:fs';

// Safe without escaping: escape helpers, numbers, and the page's own constant
// SVG icons. Anything else must be escaped, or allowed per file with a reason
// in tests/xss.test.mjs.
const SAFE = /^(esc2?|Number|encodeURIComponent|ensureHttp)\(|^SVGS\.\w+$/;

// Replaces string and template literals (nested ones included) with L, so
// `cond ? `<b>${esc(x)}</b>` : ''` becomes `cond ? L : L`. The inner
// interpolations of those templates are scanned on their own.
function skeleton(expr) {
  let out = '';
  let i = 0;
  function tpl() {
    i++;
    while (i < expr.length && expr[i] !== '`') {
      if (expr[i] === '\\') { i += 2; continue; }
      if (expr[i] === '$' && expr[i + 1] === '{') {
        i += 2;
        let depth = 0;
        while (i < expr.length && !(expr[i] === '}' && depth === 0)) {
          if (expr[i] === '`') { tpl(); continue; }
          if (expr[i] === '{') depth++;
          if (expr[i] === '}') depth--;
          i++;
        }
      }
      i++;
    }
    i++;
  }
  while (i < expr.length) {
    const c = expr[i];
    if (c === '`') { tpl(); out += 'L'; continue; }
    if (c === '"' || c === "'") { i++; while (i < expr.length && expr[i] !== c) { if (expr[i] === '\\') i++; i++; } i++; out += 'L'; continue; }
    out += c; i++;
  }
  return out.replace(/\s+/g, ' ').trim();
}
const literalOnly = (expr) => /^[^?`'"]*\? ?L ?: ?L$|^[^`'"]*&& ?L$/.test(skeleton(expr));

// Minimal JS lexer: enough to find template literals (nested ones included)
// while skipping strings, comments and regex literals.
function lex(src, base, emit) {
  let i = 0;
  const n = src.length;
  let prevSignificant = '';
  const skipString = (q) => { i++; while (i < n && src[i] !== q) { if (src[i] === '\\') i++; i++; } i++; };
  function template() {
    // at backtick
    i++;
    let text = '';
    const parts = [];
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') { text += src[i] + src[i + 1]; i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        i += 2;
        const start = i;
        expression('}');
        parts.push({ expr: src.slice(start, i).replace(/\/\*[\s\S]*?\*\//g, '').trim(), at: start });
        i++; // past }
        text += '\u0000';
        continue;
      }
      text += src[i++];
    }
    i++; // past closing backtick
    if (/<[a-z!]/i.test(text)) for (const p of parts) emit(p.expr, base + p.at);
  }
  function expression(close) {
    let depth = 0;
    while (i < n) {
      const c = src[i];
      if (c === '`') { template(); prevSignificant = '`'; continue; }
      if (c === '"' || c === "'") { skipString(c); prevSignificant = 'a'; continue; }
      if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 2; continue; }
      if (c === '/' && /[(,=:[!&|?{};+\-*%<>~^]|^$/.test(prevSignificant)) {
        // regex literal
        i++;
        let cls = false;
        while (i < n && (cls || src[i] !== '/')) { if (src[i] === '\\') i++; else if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; i++; }
        i++;
        while (/[a-z]/i.test(src[i])) i++;
        prevSignificant = 'a';
        continue;
      }
      if (c === '{' || c === '(' || c === '[') depth++;
      if (c === '}' || c === ')' || c === ']') {
        if (depth === 0 && c === close) return;
        depth--;
      }
      if (!/\s/.test(c)) prevSignificant = /[\w$)\]]/.test(c) ? 'a' : c;
      i++;
    }
  }
  expression(null);
}

export function scan(file) {
  const html = readFileSync(file, 'utf8');
  const out = [];
  const re = /<script(?![^>]*\bsrc=)(?![^>]*application\/ld\+json)[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    const base = m.index + m[0].indexOf(m[1]);
    lex(m[1], base, (expr, at) => {
      if (SAFE.test(expr) || literalOnly(expr)) return;
      out.push({ file, line: html.slice(0, at).split('\n').length, expr });
    });
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const f of process.argv.slice(2)) for (const r of scan(f)) console.log(`${r.file}:${r.line}: ${r.expr.slice(0, 110).replace(/\s+/g, ' ')}`);
}
