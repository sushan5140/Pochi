"""Build the offline Pochi 2.0 rig and render source PNGs with Blender 4.5."""
import argparse
from math import cos, pi, radians, sin, sqrt
from pathlib import Path
import sys

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

VIEWS = {"front": 0, "front-side": 45, "side": 76, "back-side": 135, "back": 180}
FRAME_COUNTS = {"walk": 12, "idle": 6, "jump": 3}
FOOT_SWEEP = .68
BONES = {
    "hips": ((0,.02,1.50),(0,.02,1.87),None),
    "chest": ((0,.02,1.87),(0,.05,3.00),"hips"),
    "head": ((0,.05,3.00),(0,.08,5.38),"chest"),
}
for sign, side in [(-1,"L"),(1,"R")]:
    BONES.update({
        f"thigh.{side}": ((sign*.395,.015,1.50),(sign*.401,-.095,.84),"hips"),
        f"shin.{side}": ((sign*.401,-.095,.84),(sign*.401,.006,.27),f"thigh.{side}"),
        f"shoe.{side}": ((sign*.401,.006,.27),(sign*.401,-.39,.17),f"shin.{side}"),
        f"sleeve.{side}": ((sign*.73,.02,2.89),(sign*1.22,-.085,1.54),"chest"),
    })

def smooth(a, b, values):
    t = np.clip((values-a)/(b-a), 0, 1)
    return t*t*(3-2*t)

def model_object():
    candidates = [o for o in bpy.context.scene.objects if o.type == "MESH"
                  and o.data.color_attributes.get("Turnaround Colors")]
    if len(candidates) != 1:
        raise ValueError("Expected exactly one painted turnaround mesh")
    return candidates[0]

def create_rig(mesh):
    data = bpy.data.armatures.new("Pochi movement rig")
    rig = bpy.data.objects.new("Pochi movement rig", data)
    mesh.users_collection[0].objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    mesh.select_set(False)
    rig.show_in_front = True
    bpy.ops.object.mode_set(mode="EDIT")
    for name, (head, tail, parent) in BONES.items():
        b = data.edit_bones.new(name)
        b.head, b.tail = head, tail
        if parent:
            b.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")

    flat = np.empty(3*len(mesh.data.vertices), dtype=np.float32)
    mesh.data.vertices.foreach_get("co", flat)
    x,y,z = flat.reshape(-1,3).T
    side = np.abs(x)
    head = smooth(2.93,3.29,z)
    arms = (1-head)*smooth(.76,1.04,side)*smooth(1.25,1.53,z)*(1-smooth(.25,.53,y))
    legs = (1-head-arms)*(1-smooth(1.32,1.69,z))
    torso = 1-head-arms-legs
    hips = torso*(1-smooth(1.65,2.17,z))
    feet = 1-smooth(.30,.53,z)
    shins = (1-feet)*(1-smooth(.72,1.00,z))
    thighs = 1-feet-shins
    groups = {"head":head,"hips":hips,"chest":torso-hips}
    right = smooth(-.15,.15,x)
    for name, region in [("L",1-right),("R",right)]:
        groups[f"sleeve.{name}"] = arms*region
        groups[f"thigh.{name}"] = legs*region*thighs
        groups[f"shin.{name}"] = legs*region*shins
        groups[f"shoe.{name}"] = legs*region*feet
    assert np.allclose(sum(groups.values()),1,atol=2e-6)
    for name, weights in groups.items():
        group = mesh.vertex_groups.new(name=name)
        full = np.flatnonzero(weights >= 1-1e-6)
        if full.size:
            group.add(full.tolist(),1,"REPLACE")
        for i in np.flatnonzero((weights>0)&(weights<1-1e-6)):
            group.add([int(i)],float(weights[i]),"REPLACE")
    mesh.parent = rig
    modifier = mesh.modifiers.new("Weighted head, sleeves, and planted legs","ARMATURE")
    modifier.object = rig
    modifier.use_deform_preserve_volume = True
    return rig

def foot_at(phase):
    """Stance moves at constant ground speed. Swing eases forward above ground."""
    if phase < .5:
        return FOOT_SWEEP*(1-4*phase),0,0,True
    t=(phase-.5)*2
    ahead=FOOT_SWEEP*(-1+2*t*t*(3-2*t))
    lift=.25*sin(pi*t)**1.36
    return ahead,lift,-.16*sin(2*pi*t),False

def knee_at(hip, ankle, side):
    first = (Vector(BONES[f"thigh.{side}"][1])-Vector(BONES[f"thigh.{side}"][0])).length
    second = (Vector(BONES[f"shin.{side}"][1])-Vector(BONES[f"shin.{side}"][0])).length
    delta=ankle-hip
    distance=delta.length
    if not abs(first-second)<distance<first+second:
        raise ValueError(f"Foot target outside leg reach: {distance:.4f}")
    direction=delta.normalized()
    front=Vector((0,-1,0))
    bend=(front-direction*direction.dot(front)).normalized()
    along=(first*first-second*second+distance*distance)/(2*distance)
    return hip+direction*along+bend*sqrt(max(0,first*first-along*along))

def set_pose(rig, clip, phase):
    phase %= 1.0
    beat=phase*2*pi
    walk=clip=="walk"
    jump=clip=="jump"
    shift=.049*sin(beat) if walk else .036*sin(beat) if not jump else 0
    bob=-.28+.056*sin(beat)**2 if walk else -.028 if jump else 0
    hips=Vector((shift,0,bob))
    spine_pitch=.066 if walk else -.025 if jump else .016*sin(beat)
    spine_roll=.038*sin(beat) if walk else .025*sin(beat)
    spine_rotation=(Quaternion((0,1,0),spine_roll)@Quaternion((1,0,0),spine_pitch))
    spine_pivot=Vector(BONES["chest"][0])
    chest_head=spine_pivot+hips
    head_at=chest_head+spine_rotation@(Vector(BONES["head"][0])-spine_pivot)
    orient={
        "hips": (Vector(BONES["hips"][0])+hips,Quaternion()),
        "chest": (chest_head,spine_rotation),
        "head": (head_at, Quaternion((1,0,0),-.028 if walk else .055*sin(beat) if not jump else -.08)
                 @Quaternion((0,1,0),-.027*sin(beat))),
    }
    contacts={}
    for sign,side in [(-1,"L"),(1,"R")]:
        local_phase=(phase+(0.5 if sign>0 else 0))%1
        hip=Vector(BONES[f"thigh.{side}"][0])+hips
        forward,lift,pitch,planted=foot_at(local_phase) if walk else (0,0,0,not jump)
        if jump:
            # The existing renderer owns the leap trajectory. This clip only tucks the pose.
            tuck=(.08,.22,.10)[round(phase*3)%3]
            forward=sign*.085
            lift=tuck
            pitch=-.14
        ankle=Vector(BONES[f"shoe.{side}"][0])+Vector((0,-forward,lift))
        knee=knee_at(hip,ankle,side)
        for limb,start,end in [("thigh",hip,knee),("shin",knee,ankle)]:
            name=f"{limb}.{side}"
            rest=Vector(BONES[name][1])-Vector(BONES[name][0])
            orient[name]=(start,rest.rotation_difference(end-start))
        orient[f"shoe.{side}"]=(ankle,Quaternion((1,0,0),pitch))
        shoulder=chest_head+spine_rotation@(Vector(BONES[f"sleeve.{side}"][0])-spine_pivot)
        swing=-.235*cos(local_phase*2*pi) if walk else .40 if jump else .033*cos(beat)
        arm_rotation=Quaternion((0,1,0),sign*(.10 if jump else .012*sin(beat)))@Quaternion((1,0,0),swing)
        orient[f"sleeve.{side}"]=(shoulder,arm_rotation)
        contacts[side]=(round(forward,6),round(lift,6),planted)
    desired={}
    for name in BONES:
        pose=rig.pose.bones[name]
        head,rotation=orient[name]
        desired[name]=Matrix.Translation(head)@rotation.to_matrix().to_4x4()@                      Matrix.Translation(-pose.bone.head_local)@pose.bone.matrix_local
        if pose.parent:
            pose.matrix_basis=pose.bone.convert_local_to_pose(
                desired[name],pose.bone.matrix_local,parent_matrix=desired[pose.parent.name],
                parent_matrix_local=pose.parent.bone.matrix_local,invert=True)
        else:
            pose.matrix_basis=pose.bone.convert_local_to_pose(desired[name],pose.bone.matrix_local,invert=True)
    bpy.context.view_layer.update()
    return contacts

def animate(rig):
    table={"walk":(1,24),"idle":(31,48),"jump":(88,6)}
    metrics={}
    for clip,(first,steps) in table.items():
        metrics[clip]=[]
        for i in range(steps+1):
            bpy.context.scene.frame_set(first+i)
            contacts=set_pose(rig,clip,i/steps)
            for pose in rig.pose.bones:
                for prop in ("location","rotation_quaternion","scale"):
                    pose.keyframe_insert(data_path=prop,frame=first+i,group=pose.name)
            if i<steps:
                metrics[clip].append(contacts)
        bpy.context.scene.timeline_markers.new(clip.capitalize(),frame=first)
    rig.animation_data.action.name="Pochi • walk, idle and jump pose"
    bpy.context.scene.frame_set(1)
    set_pose(rig,"walk",0)
    return table,metrics

def add_studio():
    scene=bpy.context.scene
    for o in list(scene.objects):
        if o.type in {"CAMERA","LIGHT"} or (o.type=="MESH" and o is not model_object()):
            bpy.data.objects.remove(o,do_unlink=True)
    scene.world=bpy.data.worlds.new("Sprite ambient")
    scene.world.use_nodes=True
    scene.world.node_tree.nodes["Background"].inputs[0].default_value=(.33,.36,.31,1)
    scene.world.node_tree.nodes["Background"].inputs[1].default_value=.42
    camera=bpy.data.objects.new("Orthographic sprite camera",bpy.data.cameras.new("Sprite camera"))
    scene.collection.objects.link(camera)
    scene.camera=camera
    camera.data.type="ORTHO"
    camera.data.ortho_scale=8.48
    lights=[]
    for name,power,size,c in [("Key",1440,6.0,(1,.95,.85)),("Fill",590,7.0,(.88,.94,1)),("Rim",1240,5.5,(1,.96,.85))]:
        data=bpy.data.lights.new(name,"AREA")
        data.energy,data.size,data.color=power,size,c
        light=bpy.data.objects.new(name,data)
        scene.collection.objects.link(light)
        lights.append(light)
    return scene,camera, lights

def frame_view(camera, lights, angle):
    yaw=radians(angle)
    focus=Vector((0,0,3.70))
    orbit=Matrix.Rotation(-yaw,3,"Z")
    camera.location=focus+orbit@Vector((0,-14,3.12))
    camera.rotation_euler=(focus-camera.location).to_track_quat("-Z","Y").to_euler()
    for light,offset in zip(lights, [(-5,-7,6),(5,-4,3),(1,5,6)]):
        light.location=focus+orbit@Vector(offset)
        light.rotation_euler=(focus-light.location).to_track_quat("-Z","Y").to_euler()

def main():
    args=argparse.ArgumentParser()
    args.add_argument("--renders",type=Path,required=True)
    args.add_argument("--rig",type=Path,required=True)
    args.add_argument("--sample",action="store_true")
    params=args.parse_args(sys.argv[sys.argv.index("--")+1:])
    params.renders.mkdir(parents=True,exist_ok=True)
    params.rig.parent.mkdir(parents=True,exist_ok=True)
    mesh=model_object()
    if np.max(np.abs(np.array(mesh.matrix_world)-np.eye(4)))>1e-6:
        raise ValueError("Unexpected source transform")
    if len(mesh.data.vertices)!=153068:
        raise ValueError("Weights are calibrated to the supplied reconstruction")
    print(f"Source mesh: {len(mesh.data.vertices)} vertices, {len(mesh.data.polygons)} polygons, "
          f"dimensions {tuple(round(x,3) for x in mesh.dimensions)}, "
          f"{len(mesh.vertex_groups)} input groups and colored paint",flush=True)
    rig=create_rig(mesh)
    scene,camera,lights=add_studio()
    table,metrics=animate(rig)
    scene.frame_start=1
    scene.frame_end=94
    scene.render.fps=24
    scene.render.engine="CYCLES"
    scene.cycles.samples=6
    scene.cycles.use_denoising=True
    scene.render.resolution_x=scene.render.resolution_y=192
    scene.render.resolution_percentage=100
    scene.render.film_transparent=True
    scene.render.image_settings.file_format="PNG"
    scene.render.image_settings.color_mode="RGBA"
    scene.render.filepath="//"
    frame_view(camera,lights,VIEWS["front-side"])
    scene.frame_set(table["idle"][0])
    scene["Source"]="Supplied pochi-multiview.blend, unchanged source. This is the derived movement rig."
    scene["Clips"]="Timeline markers describe keyframed walk, idle, and jump cues. The desktop runtime uses transparent baked frames."
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(params.rig.resolve()))
    import json
    (params.renders/"contact-metrics.json").write_text(json.dumps(metrics,indent=2),encoding="utf8")
    for label,angle in VIEWS.items():
        if params.sample and label not in {"front","side","back-side"}:
            continue
        frame_view(camera,lights,angle)
        for clip,count in FRAME_COUNTS.items():
            if params.sample and clip!="walk":
                continue
            first,steps=table[clip]
            for i in range(count):
                if params.sample and i not in {0,3,6,9}:
                    continue
                scene.frame_set(first+i*steps//count)
                scene.render.filepath=str((params.renders/f"{clip}-{label}-{i:02}.png").resolve())
                bpy.ops.render.render(write_still=True)
    print("Wrote editable rig and sprite renders",flush=True)

if __name__=="__main__":
    main()
