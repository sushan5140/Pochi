"""Verify the saved rig (not a transient render scene) and gait projection."""
import bpy, numpy as np, json, sys, argparse, hashlib, math
from pathlib import Path
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view
p=argparse.ArgumentParser()
p.add_argument("--manifest",type=Path,required=True)
p.add_argument("--metrics",type=Path,required=True)
p.add_argument("--output",type=Path,required=True)
p.add_argument("--original",type=Path,required=True)
a=p.parse_args(sys.argv[sys.argv.index("--")+1:])
scene=bpy.context.scene
rig=bpy.data.objects["Pochi movement rig"]
mesh=next(o for o in rig.children if o.type=="MESH")
assert len(rig.pose.bones)==13 and len(mesh.data.vertices)==153068 and len(mesh.data.polygons)==306132
assert len(rig.animation_data.action.fcurves)>0
mask_names=["happy","smug","angry","tired","laughing","judging","worried","sleepy"]
assert all(mesh.data.color_attributes.get("P2 "+name) for name in mask_names)
def coords(data):
    ar=np.empty(3*len(data.vertices),np.float32);data.vertices.foreach_get("co",ar)
    return ar.reshape(-1,3)
def paint(data,name):
    layer=data.color_attributes[name]
    ar=np.empty(len(layer.data)*4,np.float32);layer.data.foreach_get("color",ar)
    return ar
def digest(a):return hashlib.sha256(a.tobytes()).hexdigest()
rest=coords(mesh.data)
original_paint=digest(paint(mesh.data,"Turnaround Colors"))
original_xyz=digest(rest)
mask_hashes={e:digest(paint(mesh.data,"P2 "+e)) for e in mask_names}
assert mask_hashes["happy"]==original_paint
assert len(set(mask_hashes.values()))==len(mask_names)
# Retrieve source mesh only, without replacing the scene or editing the asset.
with bpy.data.libraries.load(str(a.original),link=False) as (source,target):
    target.meshes=list(source.meshes)
source_mesh=next(m for m in target.meshes if m and m.color_attributes.get("Turnaround Colors") and len(m.vertices)==153068)
assert digest(coords(source_mesh))==original_xyz
assert digest(paint(source_mesh,"Turnaround Colors"))==original_paint
weight_error=max(abs(sum(g.weight for g in v.groups)-1) for v in mesh.data.vertices)
assert weight_error<1e-5,weight_error
head=rest[:,2]>3.45
sole={s:(rest[:,2]<.052)&(rest[:,0]*sign>.20) for s,sign in [("L",-1),("R",1)]}
deps=bpy.context.evaluated_depsgraph_get()
metrics=json.loads(a.metrics.read_text())
manifest=json.loads(a.manifest.read_text())
markers={m.name:m.frame for m in scene.timeline_markers}
assert set(markers)==set(metrics)==set(manifest["gaitClips"])|set(manifest["poseClips"])
anchor=ground=head_error=0
for clip,rows in metrics.items():
    for i,contact in enumerate(rows):
        scene.frame_set(markers[clip]+i);bpy.context.view_layer.update()
        c=coords(mesh.evaluated_get(deps).data)
        assert np.isfinite(c).all()
        head_pose=rig.pose.bones["head"]
        matrix=np.array(head_pose.matrix@head_pose.bone.matrix_local.inverted())
        expected=rest[head]@matrix[:3,:3].T+matrix[:3,3]
        head_error=max(head_error,float(np.max(np.abs(c[head]-expected))))
        for s,(f,l,planted) in contact.items():
            ankle=rig.pose.bones["shoe."+s].head
            anchor=max(anchor,abs(ankle.y-(.006-f)),abs(ankle.z-(.27+l)))
            if planted:ground=max(ground,float(np.max(np.abs(c[sole[s],2]-rest[sole[s],2]))))
        active={"reading":"book","sleeping_pillow":"pillow","water_bottle":"bottle","charger":"charger"}.get(manifest["poses"].get(clip,{}).get("pose"))
        for prop in ("book","pillow","bottle","charger"):
            obj=bpy.data.objects["P2 prop • "+prop]
            assert all(ch.hide_render==(prop!=active) for ch in obj.children),(clip,prop)
assert anchor<3e-5 and ground<3e-5 and head_error<3e-5,(anchor,ground,head_error)
# Exact continuous planted-ankle cancellation at authored sector centers.
# Separate discrete frame sampling from longitudinal interpolation.
max_angle=max(abs(math.atan2(v["projectedCyclePx"][1],v["projectedCyclePx"][0])-(int(name[1:])-4)*math.pi/8) for name,v in manifest["views"].items())
assert max_angle<2e-6,max_angle
max_slip=0.;max_round=0.;old_slip=0.
for name,v in manifest["views"].items():
    vec=np.array(v["projectedCyclePx"])
    n=np.linalg.norm(vec)
    max_round=max(max_round,n/12)
    for clip in ("walk","sleepy-walk"):
        for side in ("L","R"):
            rows=metrics[clip]
            for i in range(len(rows)-1):
                f0,l0,plant0=rows[i][side];f1,l1,plant1=rows[i+1][side]
                if plant0 and plant1:
                    delta=vec*((f1-f0)/2.72)+vec/12
                    max_slip=max(max_slip,float(np.linalg.norm(delta)))
                    # Same projected camera, Alpha1's old scalar approximation.
                    theta=(int(name[1:])-4)*math.pi/8
                    legacy=math.hypot(45*math.cos(theta),34*math.sin(theta))
                    old_slip=max(old_slip,abs(legacy-n)/12)
assert max_slip<.00002,max_slip
report={"bones":13,"vertices":len(rest),"triangles":len(mesh.data.polygons),"originalPaintAndCoordinatesExact":True,"sourceCoordinateHash":original_xyz,"sourcePaintHash":original_paint,"expressionLayers":mask_hashes,"maxWeightSumError":weight_error,"clips":len(metrics),"keyframes":sum(map(len,metrics.values())),"maxAnkleErrorModelUnits":anchor,"maxPlantedSoleDriftModelUnits":ground,"maxRigidHeadDeviationModelUnits":head_error,"maxAuthoredHeadingErrorRadians":max_angle,"plantedAnkleStepResidualPxAtAuthoredHeading":max_slip,"legacyStrideApproximationResidualPxPerStepOnNewProjection":old_slip,"maxFrameHoldDisplacementPx":max_round,"maxHeadingQuantizationDegrees":11.25,"maxLateralMismatchPerPixel":math.sin(math.pi/16)}
a.output.write_text(json.dumps(report,indent=2)+"\n")
print(json.dumps(report,indent=2))
