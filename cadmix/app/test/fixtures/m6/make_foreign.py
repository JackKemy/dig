"""M6 Task 9 の試験用 DXF を作る（ほかの CAD の情報：ハッチ・点・ほかのアプリのおまけ情報）。
使い方：python3 -I test/fixtures/m6/make_foreign.py 出力先のフォルダ"""
import sys
from pathlib import Path

import ezdxf

out = Path(sys.argv[1])

# R2018：ハッチ1つ・点1つ・ほかのアプリのおまけ情報つきの線1本（mm）
doc = ezdxf.new("R2018", setup=False)
doc.header["$INSUNITS"] = 4
doc.appids.new("OTHERAPP")
doc.layers.add("壁", color=1)
doc.layers.add("仕上", color=3)
msp = doc.modelspace()
line = msp.add_line((0, 0), (1000, 0), dxfattribs={"layer": "壁"})
line.set_xdata("OTHERAPP", [(1000, "wall-id=42"), (1040, 3.5)])
msp.add_point((100, 100), dxfattribs={"layer": "壁"})
hatch = msp.add_hatch(color=3, dxfattribs={"layer": "仕上"})
hatch.paths.add_polyline_path([(0, 0), (500, 0), (500, 500), (0, 500)], is_closed=True)
doc.saveas(out / "foreign-r2018.dxf")

# R12：点1つ・ほかのアプリのおまけ情報つきの線1本
doc12 = ezdxf.new("R12", setup=False)
doc12.appids.new("OTHERAPP")
doc12.layers.add("WALL", color=1)
msp12 = doc12.modelspace()
l12 = msp12.add_line((0, 0), (2000, 0), dxfattribs={"layer": "WALL"})
l12.set_xdata("OTHERAPP", [(1000, "r12-wall"), (1070, 7)])
msp12.add_point((300, 400), dxfattribs={"layer": "WALL"})
doc12.saveas(out / "foreign-r12.dxf")
