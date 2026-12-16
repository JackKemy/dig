"""ほかの CAD が DXF を保存し直した時のまねをする（ezdxf で開いて、保存し直す）。結果は JSON で出す。
使い方：python3 -I test/resave_dxf.py 元.dxf 保存先.dxf [--strip-xdata]
  --strip-xdata：CAD MIX のおまけ情報（XDATA）を消してから保存する（おまけ情報を捨てる CAD のまね）"""
import json
import sys

import ezdxf

src, dst = sys.argv[1], sys.argv[2]
strip = "--strip-xdata" in sys.argv[3:]
doc = ezdxf.readfile(src)  # 厳しい読み方（壊れていれば例外）
stripped = 0
for e in doc.modelspace():
    if strip and e.has_xdata("CADMIX"):
        e.discard_xdata("CADMIX")
        stripped += 1
doc.saveas(dst)
print(json.dumps({"version": doc.dxfversion, "encoding": doc.encoding, "stripped": stripped}, ensure_ascii=False))
