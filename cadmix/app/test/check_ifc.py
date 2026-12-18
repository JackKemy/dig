"""IFC をほかのソフト（IfcOpenShell）で開いて検査する。結果は JSON で出す。
使い方：python3 -I test/check_ifc.py ファイル.ifc"""
import json
import sys

import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.element as ue
import ifcopenshell.util.placement as up
import ifcopenshell.validate

f = ifcopenshell.open(sys.argv[1])
logger = ifcopenshell.validate.json_logger()
ifcopenshell.validate.validate(f, logger, express_rules=True)
errors = [str(s.get("message")) for s in logger.statements]

ifc4 = f.schema == "IFC4"
segs = f.by_type("IfcPipeSegment" if ifc4 else "IfcFlowSegment")
fits = f.by_type("IfcPipeFitting" if ifc4 else "IfcFlowFitting")
ports = f.by_type("IfcDistributionPort")

settings = ifcopenshell.geom.settings()
shape_errors = []
for p in segs + fits:
    try:
        sh = ifcopenshell.geom.create_shape(settings, p)
        if not sh.geometry.verts:
            shape_errors.append(f"{p.GlobalId}: 形が空")
    except Exception as exc:  # noqa: BLE001
        shape_errors.append(f"{p.GlobalId}: {exc}")


def owner(port):
    if ifc4:
        rel = port.Nests[0] if port.Nests else None
        return rel.RelatingObject if rel else None
    rel = port.ContainedIn[0] if port.ContainedIn else None
    return rel.RelatedElement if rel else None


def pt(port):
    m = up.get_local_placement(port.ObjectPlacement)
    return [round(float(v), 3) for v in m[:3, 3]]


# 配管でない物（保管して書き戻した壁・床・部屋など）。接続口・開口・空間（部屋は別）は除く
pipe_ids = {e.id() for e in segs + fits}
others = [p for p in f.by_type("IfcProduct")
          if p.id() not in pipe_ids and not p.is_a("IfcDistributionPort") and not p.is_a("IfcFeatureElementSubtraction")
          and (p.is_a("IfcSpace") or not p.is_a("IfcSpatialStructureElement"))]
other_shape_errors = []
for p in others:
    if not p.Representation:
        continue
    try:
        sh = ifcopenshell.geom.create_shape(settings, p)
        if not sh.geometry.verts:
            other_shape_errors.append(f"{p.GlobalId}: 形が空")
    except Exception as exc:  # noqa: BLE001
        other_shape_errors.append(f"{p.GlobalId}: {exc}")


def in_storey(p):
    if p.is_a("IfcSpace"):
        rels = p.Decomposes
        return bool(rels) and rels[0].RelatingObject.is_a("IfcBuildingStorey")
    c = ue.get_container(p)
    return c is not None and c.is_a("IfcBuildingStorey")


# ダクト（IFC4 は IfcDuctSegment・IfcDuctFitting、IFC2x3 は型が IfcDuctSegmentType・IfcDuctFittingType の物）
def duct_class(p):
    if p.is_a("IfcDuctSegment") or p.is_a("IfcDuctFitting"):
        return p.is_a()
    t = ue.get_type(p)
    if t is not None and t.is_a() in ("IfcDuctSegmentType", "IfcDuctFittingType"):
        return f"{p.is_a()}:{t.is_a()}"
    return None


ducts = [p for p in f.by_type("IfcProduct") if duct_class(p)]
duct_rows, duct_shape_errors = [], []
for p in ducts:
    dims = []
    try:
        v = ifcopenshell.geom.create_shape(settings, p).geometry.verts
        dims = [round(max(v[i::3]) - min(v[i::3]), 4) for i in range(3)]
    except Exception as exc:  # noqa: BLE001
        duct_shape_errors.append(f"{p.GlobalId}: {exc}")
    duct_rows.append([duct_class(p), ue.get_predefined_type(p) or "", ue.get_psets(p).get("Pset_CADMIX", {}).get("Size", ""), dims])


types = sorted({(ue.get_type(e).is_a() if ue.get_type(e) else "なし") for e in segs + fits})
guids = [e.GlobalId for e in f.by_type("IfcRoot")]
print(json.dumps({
    "schema": f.schema,
    "errors": errors,
    "shape_errors": shape_errors,
    "segments": len(segs),
    "fittings": len(fits),
    "ports": len(ports),
    "ports_without_owner": sum(1 for p in ports if owner(p) is None),
    "connections": len(f.by_type("IfcRelConnectsPorts")),
    "port_points": sorted(pt(p) for p in ports),
    "guids_unique": len(guids) == len(set(guids)),
    "types": types,
    "fitting_kinds": sorted((ue.get_predefined_type(e) or "") for e in fits),
    "in_storey": all((ue.get_container(e) is not None and ue.get_container(e).is_a("IfcBuildingStorey")) for e in segs + fits),
    "systems": {s.Name: sum(len(r.RelatedObjects) for r in s.IsGroupedBy) for s in f.by_type("IfcSystem")},
    "sizes": sorted(ue.get_psets(s).get("Pset_CADMIX", {}).get("Size", "") for s in segs),
    "materials": sorted({m.Name for m in f.by_type("IfcMaterial")}),
    "project": f.by_type("IfcProject")[0].Name,
    "others": sorted(p.is_a() for p in others),
    "others_in_storey": all(in_storey(p) for p in others),
    "other_points": sorted([p.is_a()] + [round(float(v), 3) for v in up.get_local_placement(p.ObjectPlacement)[:3, :].T.flatten()] for p in others if p.ObjectPlacement),
    "other_shape_errors": other_shape_errors,
    "other_psets": sorted(f"{p.is_a()}:{k}" for p in others for k in ue.get_psets(p)),
    "other_types": sorted(f"{p.is_a()}:{ue.get_type(p).is_a()}" for p in others if ue.get_type(p)),
    "other_materials": sorted(f"{p.is_a()}:{m.Name}" for p in others for m in [ue.get_material(p)] if m is not None and m.is_a("IfcMaterial")),
    "styled_items": len(f.by_type("IfcStyledItem")),
    "owner_histories": len(f.by_type("IfcOwnerHistory")),
    "unit_assignments": len(f.by_type("IfcUnitAssignment")),
    "si_units": len(f.by_type("IfcSIUnit")),
    "contexts": len([c for c in f.by_type("IfcGeometricRepresentationContext") if not c.is_a("IfcGeometricRepresentationSubContext")]),
    "sub_contexts": len(f.by_type("IfcGeometricRepresentationSubContext")),
    "project_contexts": len(f.by_type("IfcProject")[0].RepresentationContexts or []),
    "ducts": sorted(duct_rows),
    "duct_shape_errors": duct_shape_errors,
    "ducts_in_storey": all((ue.get_container(e) is not None and ue.get_container(e).is_a("IfcBuildingStorey")) for e in ducts),
}, ensure_ascii=False))
