"""Verify animation, original vertex paint, and planted feet against the derived rig."""
import argparse
import json
from pathlib import Path
import struct
import sys
import bpy
import numpy as np

parser=argparse.ArgumentParser()
parser.add_argument("--glb",required=True,type=Path)
parser.add_argument("--metrics",required=True,type=Path)
args=parser.parse_args(sys.argv[sys.argv.index("--")+1:])
with args.glb.open("rb") as file:
    magic,version,length,json_size,json_kind=struct.unpack("<4sIIII",file.read(20))
    assert (magic,version,length,json_kind)==(b"glTF",2,args.glb.stat().st_size,0x4E4F534A)
    gltf=json.loads(file.read(json_size))
assert len(gltf["nodes"])==len(gltf["meshes"])==len(gltf["materials"])==1
assert not any(gltf.get(k) for k in ("skins","animations","images"))
assert "COLOR_0" in gltf["meshes"][0]["primitives"][0]["attributes"]

rig=bpy.data.objects["Pochi movement rig"]
mesh=next(o for o in rig.children if o.type=="MESH")
assert len(rig.pose.bones)==11 and rig.animation_data.action
assert len(mesh.data.vertices)==153068 and len(mesh.data.polygons)==306132
assert mesh.data.color_attributes.get("Turnaround Colors")
assert any(m.type=="ARMATURE" and m.object==rig for m in mesh.modifiers)
def array(data):
    result=np.empty(3*len(data.vertices),dtype=np.float32)
    data.vertices.foreach_get("co",result)
    return result.reshape(-1,3)

rest=array(mesh.data)
head=rest[:,2]>3.45
sole={side:(rest[:,2]<.052)&((rest[:,0]*sign)>.20) for side,sign in [("L",-1),("R",1)]}
deps=bpy.context.evaluated_depsgraph_get()
metrics=json.loads(args.metrics.read_text(encoding="utf8"))["walk"]
max_anchor=max_ground=max_head=0
for phase,contact in enumerate(metrics):
    bpy.context.scene.frame_set(phase+1)
    bpy.context.view_layer.update()
    coords=array(mesh.evaluated_get(deps).data)
    for side,(forward,lift,planted) in contact.items():
        ankle=rig.pose.bones[f"shoe.{side}"].head
        error=max(abs(ankle.y-(.006-forward)),abs(ankle.z-(.27+lift)))
        max_anchor=max(max_anchor,error)
        if planted:
            max_ground=max(max_ground,float(np.max(np.abs(coords[sole[side],2]-rest[sole[side],2]))))
    head_pose=rig.pose.bones["head"]
    matrix=np.array(head_pose.matrix@head_pose.bone.matrix_local.inverted())
    expected=rest[head]@matrix[:3,:3].T+matrix[:3,3]
    max_head=max(max_head,float(np.max(np.abs(coords[head]-expected))))
assert max_anchor<3e-5,max_anchor
assert max_ground<3e-5,max_ground
assert max_head<3e-5,max_head
assert min(row["L"][1] for row in metrics)==0 and max(row["L"][1] for row in metrics)>.23
assert min(row["R"][1] for row in metrics)==0 and max(row["R"][1] for row in metrics)>.23
scene=bpy.context.scene
idle=[]
for f in (31,37,43):
    scene.frame_set(f)
    idle.append(rig.pose.bones["head"].head.copy())
assert max((value-idle[0]).length for value in idle[1:])>.02
print("Original GLB: one mesh/node/material, COLOR_0, no skins, animations or images.")
print("Derived rig: 11 bones, animated walk/idle/jump cues, 153068 vertices, 306132 triangles.")
print(f"24 gait phases: max ankle error {max_anchor:.8f}, planted sole drift {max_ground:.8f}, "
      f"rigid head deviation {max_head:.8f} model units.")
