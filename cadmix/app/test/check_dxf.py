"""DXF をほかのソフト（ezdxf）で開いて検査する。結果は JSON で出す。
使い方：python3 -I test/check_dxf.py ファイル.dxf"""
import json
import sys

import ezdxf
from ezdxf import recover

strict_error = None
try:
    ezdxf.readfile(sys.argv[1])  # 厳しい読み方（壊れていれば例外）
except Exception as exc:  # noqa: BLE001
    strict_error = f"厳しい読み方で失敗: {exc}"
doc, auditor = recover.readfile(sys.argv[1])
msp = doc.modelspace()
lines = list(msp.query("LINE"))
with_x = [e for e in lines if e.has_xdata("CADMIX")]


def xd(e):
    return {v.split("=", 1)[0]: v.split("=", 1)[1] for c, v in e.get_xdata("CADMIX") if c == 1000 and "=" in v}


print(json.dumps({
    "version": doc.dxfversion,
    "errors": [str(e.message) for e in auditor.errors] + ([strict_error] if strict_error else []),
    "fixes": [str(f.message) for f in auditor.fixes],
    "layers": [l.dxf.name for l in doc.layers],
    "layer_props": {l.dxf.name: [l.dxf.color, l.dxf.linetype] for l in doc.layers},
    "lines": len(lines),
    "lines_with_xdata": len(with_x),
    "counts": {t: len(msp.query(t)) for t in ("LINE", "CIRCLE", "ARC", "POLYLINE", "LWPOLYLINE", "TEXT", "POINT")},
    "texts": sorted(e.dxf.text for e in msp.query("TEXT")),
    "drain_sizes": sorted(xd(e)["size"] for e in with_x if e.dxf.layer == "排水"),
}, ensure_ascii=False))
