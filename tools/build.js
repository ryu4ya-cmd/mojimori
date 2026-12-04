// src/game.html から、GitHub Pages で配る index.html を作る。
//
// src/game.html は claude.ai のアーティファクトと同じ「中身だけ」の形式なので、
// ここで <head>（アイコン・ホーム画面用の設定）を足して、ふつうのページにする。
// あわせてスクリプトを Babel で古い書き方に変換し、古い Android タブレット
// （dtab d-01H の Chrome 43 など）でも動くようにする。CSS の変数（var(--x)）が使えないブラウザのために、
// tools/css_vars.js で「CSS の変数のかわり」も入れる。
// 使い方: npm install（はじめの1回だけ）→ npm run build
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');
const cssVars = require('./css_vars');

const ROOT = path.resolve(__dirname, '..');
// dtab d-01H（Android 5.1.1）の Chrome 43 を下限にする
const TARGETS = 'chrome 43, safari 9, firefox 52';
const toOld = code => babel.transformSync(code, {
  babelrc: false,
  configFile: false,
  sourceType: 'script',
  compact: false,
  comments: true,
  presets: [['@babel/preset-env', { targets: TARGETS, bugfixes: true, modules: false }]],
}).code;

let src = fs.readFileSync(path.join(ROOT, 'src', 'game.html'), 'utf8');
src = src.split('\n').filter(line => !line.includes('claude:viewport-fit-sides')).join('\n');

src = src.replace(/<script>([\s\S]*?)<\/script>/g, (_, code) => `<script>\n${toOld(code)}\n</script>`);

// CSS の変数のかわり：決まった値は その場で置きかえ、要素ごとの値は SHIM が あとで書きこむ
let shimCode = '';
src = src.replace(/<style>([\s\S]*?)<\/style>/, (_, css) => {
  const r = cssVars.transform(css, src);
  shimCode = toOld(cssVars.shim(r.defs, r.uses));
  console.log(`CSS の変数：${r.uses.length} か所は SHIM で、ほかは その場で置きかえ`);
  return `<style>${r.css}</style>`;
});

// 最初の </style> までを <head> に、残りを <body> に入れる
const cut = src.indexOf('</style>') + '</style>'.length;
// SHIM は、ゲームのスクリプトより前に動かす
const headPart = `${src.slice(0, cut).trim()}\n<script>\n${shimCode}\n</script>`;
const bodyPart = src.slice(cut).trim();

const HEAD = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="description" content="ひらがな・カタカナの五十音と濁音で遊べる、幼児向けのもじあそび">
<meta name="theme-color" content="#bfe8ff">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="もじもり">
<link rel="icon" type="image/png" sizes="32x32" href="icons/icon-32.png">
<link rel="apple-touch-icon" sizes="180x180" href="icons/icon-180.png">
<link rel="manifest" href="manifest.webmanifest">
<style>:root{box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif}[hidden]{display:none!important}</style>
`;

fs.writeFileSync(path.join(ROOT, 'index.html'), `${HEAD}${headPart}\n</head>\n<body>\n${bodyPart}\n</body>\n</html>\n`);
console.log('index.html を作りました');
