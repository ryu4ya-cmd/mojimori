// CSS の変数（var(--x)）が使えない古いブラウザ（dtab の Chrome 43 など）のための「かわり」を作る。tools/build.js が使う。
//
// 1. いつも同じ値の変数（:root で決めている色や字の形など）は、その場で値に置きかえた行を、元の行の前に足す。
//    新しいブラウザは あとの var(--x) の行を使い、古いブラウザは 読めない var(--x) の行を すてて 前の行を使う。
// 2. 要素ごとに変わる変数（もじの色 --c や、おともだちの大きさ --friend など）は、古いブラウザのときだけ
//    動く小さなスクリプト（SHIM）で、JS が入れた値をおぼえておき、その要素の style に じかに 書きこむ。
// clamp() も古いブラウザでは使えないので、まん中の値（画面の大きさに合わせた値）を使う。

// 「CSS の変数が使える」として扱う selector（どの要素にも同じ値が届く）
const ROOT_SELECTORS = [':root', 'html', 'html.old-emoji'];

// CSS を読んで、宣言（prop: value）と、それをかこむ selector・@media・@supports をならべる
function parse(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, m => ' '.repeat(m.length));
  const decls = [];
  const stack = [];
  let seg = 0, depth = 0;
  const declAt = (from, to) => {
    const text = clean.slice(from, to);
    const colon = text.indexOf(':');
    if (colon < 0 || !text.trim()) return;
    const top = stack[stack.length - 1];
    if (!top || top.prelude.startsWith('@keyframes') || top.prelude.startsWith('@font-face')) return;
    const lead = text.length - text.trimStart().length;
    decls.push({
      prop: text.slice(0, colon).trim(),
      value: text.slice(colon + 1).trim(),
      start: from + lead,
      sel: top.prelude,
      conds: stack.slice(0, -1).filter(s => s.prelude.startsWith('@media') || s.prelude.startsWith('@supports')).map(s => s.prelude),
    });
  };
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (depth > 0) continue;
    else if (ch === '{') { stack.push({ prelude: clean.slice(seg, i).trim() }); seg = i + 1; }
    else if (ch === ';') { declAt(seg, i); seg = i + 1; }
    else if (ch === '}') { declAt(seg, i); stack.pop(); seg = i + 1; }
  }
  return decls;
}

// selector の強さ（#id, .class・[属性]・:状態, 要素名 の数）。「,」で区切られていたら いちばん強いもの
function specificity(sel) {
  return Math.max(...sel.split(',').map(one => {
    const s = one.replace(/::?[\w-]+\([^)]*\)/g, m => (m.startsWith(':not(') ? m.slice(5, -1) : '.x')).replace(/"[^"]*"/g, '');
    const ids = (s.match(/#[\w-]+/g) || []).length;
    const cls = (s.match(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g) || []).length;
    const els = (s.replace(/[#.:][\w-]+|\[[^\]]*\]/g, ' ').match(/[a-z][\w-]*/gi) || []).length;
    return ids * 10000 + cls * 100 + els;
  }));
}

const varNames = v => (v.match(/var\(\s*--[\w-]+/g) || []).map(s => s.replace(/var\(\s*/, ''));

// clamp(a, b, c) → b
function unclamp(v) {
  let i;
  while ((i = v.indexOf('clamp(')) >= 0) {
    let d = 0, j = i + 6, args = [], from = j;
    for (; j < v.length; j++) {
      const c = v[j];
      if (c === '(') d++;
      else if (c === ')') { if (d === 0) break; d--; } else if (c === ',' && d === 0) { args.push(v.slice(from, j)); from = j + 1; }
    }
    args.push(v.slice(from, j));
    v = v.slice(0, i) + (args[1] || args[0]).trim() + v.slice(j + 1);
  }
  return v;
}

// 古いブラウザのときに 正しいとする条件（dvh や clamp() は使えない。@media は そのときの画面で決まるので ここでは きめない）
function oldBrowserCond(c) {
  if (/^@supports\s+not\s/.test(c)) return true;
  if (/^@supports/.test(c)) return false;
  return null;
}

/**
 * @param css     <style> の中身
 * @param jsSrc   ページ全体（JS が setProperty('--x') や style="--x:..." で入れる変数を さがす）
 * @returns { css: 置きかえた行を足した CSS, defs, uses }  defs / uses は SHIM にわたす
 */
function transform(css, jsSrc) {
  const decls = parse(css);
  const defs = decls.filter(d => d.prop.startsWith('--'));
  const jsNames = new Set((jsSrc.match(/setProperty\('--[\w-]+|style="--[\w-]+|[;"']\s*--[\w-]+:\$\{/g) || []).map(s => s.match(/--[\w-]+/)[0]));
  const dynamic = new Set(jsNames);
  defs.forEach(d => { if (!ROOT_SELECTORS.includes(d.sel)) dynamic.add(d.prop); });

  // いつも同じ値の変数の、古いブラウザでの値
  const rootValue = {};
  defs.forEach(d => {
    if (dynamic.has(d.prop) || !ROOT_SELECTORS.includes(d.sel)) return;
    if (d.conds.some(c => oldBrowserCond(c) !== true)) return;
    rootValue[d.prop] = d.value;
  });
  const subst = (v, n = 0) => (n > 8 ? v : v.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (m, name, fb) => (name in rootValue ? subst(rootValue[name], n + 1) : fb !== undefined ? fb.trim() : m)));

  const inserts = [];
  const uses = [];
  decls.forEach(d => {
    if (d.prop.startsWith('--') || d.value.indexOf('var(') < 0) return;
    const names = varNames(d.value);
    if (names.every(n => !dynamic.has(n) && n in rootValue)) {
      inserts.push({ at: d.start, text: `${d.prop}: ${unclamp(subst(d.value))}; ` });
    } else {
      const important = /!important\s*$/.test(d.value);
      uses.push({ s: d.sel, p: d.prop, v: d.value.replace(/\s*!important\s*$/, ''), i: important ? 1 : 0, c: d.conds });
    }
  });
  // SHIM は あとに書いたものを使うので、弱い selector から順に ならべる（同じ強さなら CSS の順）
  uses.forEach((u, i) => { u.k = specificity(u.s) * 1000 + i; });
  uses.sort((x, y) => x.k - y.k).forEach(u => delete u.k);
  let out = css;
  inserts.sort((a, b) => b.at - a.at).forEach(x => { out = out.slice(0, x.at) + x.text + out.slice(x.at); });
  // filter は Chrome 52 までは -webkit-filter でしか効かない
  out = out.replace(/([;{]\s*)filter:([^;}]*)/g, '$1-webkit-filter:$2; filter:$2');
  return {
    css: out,
    defs: defs.map(d => ({ s: d.sel, n: d.prop, v: d.value, c: d.conds })),
    uses,
  };
}

// 古いブラウザのときだけ動く「CSS の変数のかわり」。DEFS / USES は transform() の結果
const SHIM = `
(function () {
  if (window.CSS && CSS.supports && CSS.supports('--a', '0')) return;
  if (!window.MutationObserver || !document.querySelectorAll) return;
  window.CSS_VARS_SHIM = true;
  var DEFS = __DEFS__, USES = __USES__;
  var SP = CSSStyleDeclaration.prototype, setProp = SP.setProperty, getProp = SP.getPropertyValue;
  var condCache = {};
  function condOk(list) {
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (!(c in condCache)) {
        var ok = false;
        try {
          if (c.indexOf('@media') === 0) ok = window.matchMedia(c.slice(6).trim()).matches;
          else if (c.indexOf('@supports') === 0) ok = CSS.supports(c.slice(9).trim());
        } catch (e) { ok = false; }
        condCache[c] = ok;
      }
      if (!condCache[c]) return false;
    }
    return true;
  }
  var proto = Element.prototype;
  var matchFn = proto.matches || proto.webkitMatchesSelector;
  function matches(el, sel) { try { return matchFn.call(el, sel); } catch (e) { return false; } }
  function lookup(el, name) {
    for (var n = el; n && n.nodeType === 1; n = n.parentNode) {
      var cv = n.style && n.style.__cv;
      if (cv && cv[name] != null) return cv[name];
      var a = n.getAttribute('style');
      if (a && a.indexOf(name) >= 0) {
        var m = new RegExp('(?:^|;)\\\\s*' + name + '\\\\s*:\\\\s*([^;]+)').exec(a);
        if (m) return m[1].trim();
      }
      for (var i = DEFS.length - 1; i >= 0; i--) {
        var d = DEFS[i];
        if (d.n === name && condOk(d.c) && matches(n, d.s)) return d.v;
      }
    }
    return null;
  }
  function expand(v, el, depth) {
    if (depth > 8) return v;
    return v.replace(/var\\(\\s*(--[\\w-]+)\\s*(?:,\\s*([^()]*))?\\)/g, function (m, name, fb) {
      var r = lookup(el, name);
      return r == null ? (fb || '').trim() : expand(r, el, depth + 1);
    });
  }
  function unclamp(v) {
    var i;
    while ((i = v.indexOf('clamp(')) >= 0) {
      var d = 0, j = i + 6, args = [], from = j;
      for (; j < v.length; j++) {
        var c = v.charAt(j);
        if (c === '(') d++;
        else if (c === ')') { if (d === 0) break; d--; } else if (c === ',' && d === 0) { args.push(v.slice(from, j)); from = j + 1; }
      }
      args.push(v.slice(from, j));
      v = v.slice(0, i) + (args[1] || args[0]).replace(/^\\s+|\\s+$/g, '') + v.slice(j + 1);
    }
    return v;
  }
  var queued = false, stamp = 0;
  function apply() {
    queued = false;
    stamp++;
    var touched = [];
    for (var k = 0; k < USES.length; k++) {
      var u = USES[k];
      if (!condOk(u.c)) continue;
      var list;
      try { list = document.querySelectorAll(u.s); } catch (e) { continue; }
      for (var i = 0; i < list.length; i++) {
        var el = list[i];
        if (el.__cvStamp !== stamp) { el.__cvStamp = stamp; el.__cvNext = {}; touched.push(el); }
        el.__cvNext[u.p] = [unclamp(expand(u.v, el, 0)), u.i];
      }
    }
    for (var t = 0; t < touched.length; t++) {
      var e = touched[t], next = e.__cvNext, done = e.__cvDone || (e.__cvDone = {});
      for (var p in next) {
        if (done[p] === next[p][0]) continue;
        done[p] = next[p][0];
        setProp.call(e.style, p, next[p][0], next[p][1] ? 'important' : '');
      }
    }
  }
  function schedule() {
    if (queued) return;
    queued = true;
    Promise.resolve().then(apply);
  }
  window.cssVarsApply = apply;
  SP.setProperty = function (name, value, prio) {
    if (name && name.charAt(0) === '-' && name.charAt(1) === '-') {
      (this.__cv || (this.__cv = {}))[name] = value == null ? null : String(value);
      schedule();
      return;
    }
    return setProp.apply(this, arguments);
  };
  SP.getPropertyValue = function (name) {
    if (name && name.charAt(0) === '-' && name.charAt(1) === '-') return (this.__cv && this.__cv[name]) || '';
    return getProp.apply(this, arguments);
  };
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  window.addEventListener('resize', function () { condCache = {}; schedule(); });
  document.addEventListener('DOMContentLoaded', schedule);
  schedule();
})();
`;

function shim(defs, uses) {
  return SHIM.replace('__DEFS__', JSON.stringify(defs)).replace('__USES__', JSON.stringify(uses));
}

module.exports = { transform, shim, parse, unclamp, specificity };
