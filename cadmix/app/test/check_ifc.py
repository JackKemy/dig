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
}, ensure_ascii=False))
