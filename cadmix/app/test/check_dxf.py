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


def hatch_info(h):
    paths = []
    for p in h.paths:
        if hasattr(p, "vertices"):
            paths.append([[round(v[0], 3), round(v[1], 3)] for v in p.vertices])
        else:
            paths.append(["edges", len(p.edges)])
    return {"layer": h.dxf.layer, "color": h.dxf.color, "pattern": h.dxf.pattern_name, "solid": h.dxf.solid_fill, "paths": paths}


def other_xdata():
    out = []
    for e in msp:
        if not e.xdata:
            continue
        for app, tags in e.xdata.data.items():
            if app in ("CADMIX", "ACAD"):
                continue
            out.append([e.dxftype(), app, [t.value for t in tags]])
    return sorted(out, key=lambda x: (x[0], x[1], str(x[2])))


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
    "hatches": [hatch_info(h) for h in msp.query("HATCH")],
    "points": sorted([round(p.dxf.location.x, 3), round(p.dxf.location.y, 3), p.dxf.layer] for p in msp.query("POINT")),
    "other_xdata": other_xdata(),
    "appids": sorted(a.dxf.name for a in doc.appids),
    "drain_sizes": sorted(xd(e)["size"] for e in with_x if e.dxf.layer == "排水"),
}, ensure_ascii=False))
