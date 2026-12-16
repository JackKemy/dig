"""読み込み試験用の「建築図」DXF を作る（ezdxf）。
使い方：python3 -I test/make_fixtures.py test/fixtures
- arch-r2018-mm.dxf : 新しい形（UTF-8）。日本語レイヤー、LWPOLYLINE（円弧のふくらみ付き）、
                      入れ子のブロック（拡大・回転）、MTEXT、寸法、ハッチ（読まない物の例）
- arch-r12-sjis.dxf : 古い形 R12（Shift_JIS）。日本語レイヤーと文字、POLYLINE
- arch-r2018-m.dxf  : 単位がメートル（$INSUNITS=6）
"""
import sys
from pathlib import Path

import ezdxf

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)


def build(doc):
    doc.layers.add("通り芯", color=1, linetype="DASHDOT" if "DASHDOT" in doc.linetypes else "CONTINUOUS")
    doc.layers.add("壁", color=7)
    doc.layers.add("建具", color=3)
    doc.layers.add("文字", color=2)
    msp = doc.modelspace()
    r12 = doc.dxfversion == "AC1009"

    def pline(pts, close=False, fmt="xy", **kw):
        if r12:
            return msp.add_polyline2d(pts, format=fmt, close=close, **kw)
        return msp.add_lwpolyline(pts, format=fmt if fmt != "xy" else "xy", close=close, **kw)
    # 壁：外周 10m x 6m の閉じた折れ線
    pline([(0, 0), (10000, 0), (10000, 6000), (0, 6000)], close=True, dxfattribs={"layer": "壁"})
    # 通り芯
    msp.add_line((0, -1000), (0, 7000), dxfattribs={"layer": "通り芯"})
    msp.add_line((5000, -1000), (5000, 7000), dxfattribs={"layer": "通り芯"})
    # 円弧のふくらみ付き折れ線（半円）：(2000,3000)→(3000,3000) bulge=1
    pline([(2000, 3000, 0, 0, 1), (3000, 3000, 0, 0, 0)], fmt="xyseb", dxfattribs={"layer": "壁"})
    # 建具ブロック（扉：線と円弧）。中に入れ子の「取手」ブロック
    knob = doc.blocks.new("取手", base_point=(0, 0))
    knob.add_circle((0, 0), 20, dxfattribs={"layer": "0"})
    door = doc.blocks.new("扉", base_point=(0, 0))
    door.add_line((0, 0), (800, 0), dxfattribs={"layer": "0"})
    door.add_arc((0, 0), 800, 0, 90, dxfattribs={"layer": "0"})
    door.add_blockref("取手", (700, 50))
    msp.add_blockref("扉", (1000, 0), dxfattribs={"layer": "建具"})
    msp.add_blockref("扉", (8000, 6000), dxfattribs={"layer": "建具", "rotation": 180, "xscale": 1.25, "yscale": 1.25})
    # 文字
    msp.add_text("便所", dxfattribs={"layer": "文字", "height": 250, "insert": (1500, 1500)})
    msp.add_circle((7000, 2000), 300, dxfattribs={"layer": "建具"})
    return msp


doc = ezdxf.new("R2018", units=4)
msp = build(doc)
msp.add_mtext("機械室\\P天井高 2700", dxfattribs={"layer": "文字", "char_height": 200, "insert": (6000, 4000)})
hatch = msp.add_hatch(color=8, dxfattribs={"layer": "壁"})
hatch.paths.add_polyline_path([(0, 0), (200, 0), (200, 200)], is_closed=True)
dim = msp.add_linear_dim(base=(0, -500), p1=(0, 0), p2=(10000, 0), dxfattribs={"layer": "文字"})
dim.render()
doc.saveas(out / "arch-r2018-mm.dxf")

doc12 = ezdxf.new("R12")  # 単位は R12 では書けない（mm とみなす）
doc12.encoding = "cp932"
doc12.header["$DWGCODEPAGE"] = "ANSI_932"
msp12 = build(doc12)
msp12.add_polyline2d([(0, 7000), (2000, 7000), (2000, 8000)], dxfattribs={"layer": "壁"})
doc12.saveas(out / "arch-r12-sjis.dxf", encoding="cp932")

docm = ezdxf.new("R2018", units=6)
docm.modelspace().add_line((0, 0), (2.5, 0), dxfattribs={"layer": "壁"})
docm.layers.add("壁")
docm.saveas(out / "arch-r2018-m.dxf")
print("ok")
