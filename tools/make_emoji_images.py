"""古い Android（dtab の Chrome 43 など）向けの絵文字の画像 fonts/emoji/ を作り直す。

dtab の Chrome 43 は、色つき絵文字のフォント（fonts/emoji.ttf）を読みこめても、その字で絵文字を出してくれない。
そこで fonts/emoji.ttf の中の絵文字の絵（PNG）を1つずつ取り出し、そのときだけ 文字のかわりに画像を並べる。
fonts/emoji/list.json は「絵文字 → 画像のファイル名」の表（src/game.html が読む）。
使い方: pip install fonttools uharfbuzz → python3 tools/make_emoji_images.py
（tools/make_emoji_font.py が最後に よぶので、ふだんは そちらを実行すればよい）
"""
import json
import shutil
from pathlib import Path

import uharfbuzz as hb
from fontTools.ttLib import TTFont

from make_emoji_font import ROOT, used_emoji

FONT = ROOT / 'fonts' / 'emoji.ttf'
OUT = ROOT / 'fonts' / 'emoji'

font = TTFont(FONT)
order = font.getGlyphOrder()
bitmaps = font['CBDT'].strikeData[0]
blob = hb.Blob.from_file_path(str(FONT))
hb_font = hb.Font(hb.Face(blob))

if OUT.exists():
    shutil.rmtree(OUT)
OUT.mkdir()
table, missing = {}, []
for e in used_emoji():
    buf = hb.Buffer()
    buf.add_str(e)
    buf.guess_segment_properties()
    hb.shape(hb_font, buf, {})
    # 並びが1つの絵にまとまったものだけを使う（FE0F などは 絵のない字になる）
    glyphs = [order[g.codepoint] for g in buf.glyph_infos if order[g.codepoint] in bitmaps]
    if len(glyphs) != 1:
        missing.append(e)
        continue
    name = '-'.join(f'{ord(c):x}' for c in e) + '.png'
    (OUT / name).write_bytes(bitmaps[glyphs[0]].imageData)
    table[e] = name
(OUT / 'list.json').write_text(json.dumps(table, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
size = sum(p.stat().st_size for p in OUT.iterdir())
print(f'{len(table)} 個の絵文字の画像を {OUT.relative_to(ROOT)} に作りました（{size // 1024} KB）')
if missing:
    print('絵が見つからなかった絵文字:', ' '.join(missing))
