"""P2.1/P2.2: derive an editable 13-bone rig and a projected gait/pose pack.
Run against the ORIGINAL supplied .blend, never against the sealed Alpha 1 archive.
CPU Cycles, no denoiser or external downloads. Coordinates calibrated to the supplied mesh.
"""
import argparse, json, math, sys
from pathlib import Path
from math import sin, cos, pi, sqrt, atan2, radians, degrees
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from bpy_extras.object_utils import world_to_camera_view
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_model_sprites as base

# Extend the original skeleton at the elbow without replacing the painted head.
BONES = dict(base.BONES)
for s, side in [(-1,"L"),(1,"R")]:
    shoulder, hand, parent = BONES[f"sleeve.{side}"]
    elbow = (s*.99,-.04,2.18)
    BONES[f"sleeve.{side}"]=(shoulder,elbow,parent)
    BONES[f"forearm.{side}"]=(elbow,hand,f"sleeve.{side}")

ELEV = radians(22)
SCALE = 8.8
SPEED_STRIDE = 4*base.FOOT_SWEEP
# Nine authored projected directions, mirrored to sixteen screen directions.
VIEWS = {f"v{i}": degrees(atan2(sin(ELEV)*cos((i-4)*pi/8), sin((i-4)*pi/8))) for i in range(9)}
GAIT_CLIPS = {"walk":12,"sleepy-walk":12,"idle":6,"jump":3,"start":4}
# Stop transitions begin at a quarter-cycle support pose and end at standing.
for i in range(4):
    GAIT_CLIPS[f"settle{i}"]=3
EXPRESSIONS = ["happy","smug","angry","tired","laughing","judging","worried","sleepy"]
# User-facing action states use front and gently turned views. Phase 0 is static/reduced motion.
POSE_SPECS = {
    "arms-crossed":("arms_crossed","happy",2),
    "arms-smug":("arms_crossed","smug",2),
    "arms-angry":("arms_crossed","angry",2),
    "arms-tired":("arms_crossed","tired",2),
    "arms-judging":("arms_crossed","judging",2),
    "arms-worried":("arms_crossed","worried",2),
    "reading":("reading","happy",2),
    "sleep":("sleeping_pillow","sleepy",2),
    "sleep-tired":("sleeping_pillow","tired",2),
    "sleep-worried":("sleeping_pillow","worried",2),
    "water":("water_bottle","worried",2),
    "water-angry":("water_bottle","angry",2),
    "water-smug":("water_bottle","smug",2),
    "charger":("charger","worried",2),
    "charger-angry":("charger","angry",2),
    "laugh":("laughing_pose","laughing",3),
    "dance":("dancing","laughing",4),
    "hold":("hold","worried",2),
    "sleepy-walk-rest":("idle","tired",2),
}
for expr in EXPRESSIONS:
    POSE_SPECS[f"expr-{expr}"]=("idle",expr,2)
POSE_VIEWS={"front":0,"three-quarter":30}

def smooth(a,b,v):
    return base.smooth(a,b,v)

def split_forearms(mesh,rig):
    # The original shell is fused, so taper influences through the elbow.
    for side in ("L","R"):
        vg=mesh.vertex_groups[f"sleeve.{side}"]
        fore=mesh.vertex_groups.new(name=f"forearm.{side}")
        idx=vg.index
        for v in mesh.data.vertices:
            w=next((g.weight for g in v.groups if g.group==idx),0)
            if not w: continue
            z=v.co.z
            t=max(0,min(1,(2.28-z)/(.43)))
            frac=t*t*(3-2*t)
            if frac>1e-7:
                fore.add([v.index],w*frac,"REPLACE")
                vg.add([v.index],w*(1-frac),"REPLACE")
    assert len(rig.pose.bones)==13

def make_rig(mesh):
    original=base.BONES
    base.BONES=BONES
    try: rig=base.create_rig(mesh)
    finally: base.BONES=original
    split_forearms(mesh,rig)
    return rig

def face_layers(mesh):
    """Non-destructive vertex-paint variants on the front face, not head scaling."""
    data=mesh.data
    src=data.color_attributes["Turnaround Colors"]
    n=len(data.vertices)
    xyz=np.empty(n*3,dtype=np.float32); data.vertices.foreach_get("co",xyz)
    x,y,z=xyz.reshape(-1,3).T
    old=np.empty(n*4,dtype=np.float32); src.data.foreach_get("color",old); old=old.reshape(-1,4)
    # Estimate each local skin tone from the unaltered central face in a z-band.
    skin=np.zeros_like(old); skin[:]=(.966,.79,.52,1)
    for zz in np.arange(3.48,4.77,.035):
        ids=(abs(x)<.17)&(y<-.85)&(abs(z-zz)<.065)&(old[:,0]>.55)&(old[:,1]>.35)
        if ids.any(): skin[abs(z-zz)<.018]=np.median(old[ids],axis=0)
    front=1-smooth(-.82,-.60,y)
    ink=np.array([.045,.031,.017,1.],dtype=np.float32)
    for name in EXPRESSIONS:
        color=old.copy()
        if name!="happy":
            for side,cx in [(-1,-.68),(1,.64)]:
                dx=x-cx
                # A feathered ellipse surrounds the original eye including the painted lashes.
                rr=(dx/.52)**2+((z-4.06)/.52)**2
                eye=(1-smooth(.84,1.16,rr))*front
                if name in {"sleepy","laughing"}:
                    # Closed eyelids: replace the eye locally and paint a narrow lash curve.
                    color=color*(1-eye[:,None])+skin*eye[:,None]
                    curve=4.10 + ((.115 if name=="laughing" else -.075)*(1-(dx/.37)**2))
                    stroke=(1-smooth(.018,.049,np.abs(z-curve)))*(1-smooth(.32,.43,np.abs(dx)))*front
                    color=color*(1-stroke[:,None])+ink*stroke[:,None]
                elif name in {"tired","judging","smug","angry"}:
                    if name=="smug" and side>0: continue
                    level={"tired":4.12,"judging":4.18,"smug":4.23,"angry":4.23}[name]
                    level=level+(.24*side*dx if name=="angry" else .035*(1-(dx/.42)**2))
                    lid=eye*smooth(-.035,.03,z-level)
                    color=color*(1-lid[:,None])+skin*lid[:,None]
                    stroke=(1-smooth(.018,.049,np.abs(z-level)))*(1-smooth(.31,.43,np.abs(dx)))*front
                    color=color*(1-stroke[:,None])+ink*stroke[:,None]
                elif name=="worried":
                    # Raised inner brow, without changing iris shape or bang silhouette.
                    curve=4.53-.24*side*dx
                    stroke=(1-smooth(.018,.045,np.abs(z-curve)))*(1-smooth(.13,.24,np.abs(dx)))*front
                    stroke*=smooth(.27,.60,old[:,0])
                    color=color*(1-stroke[:,None])+np.array([.17,.10,.055,1.])*stroke[:,None]
            if name in {"angry","worried","smug","laughing"}:
                # Mouth is a small painted mark in the source. Keep a conservative patch.
                patch=(1-smooth(.82,1.13,(x/.30)**2+((z-3.55)/.16)**2))*front
                color=color*(1-patch[:,None])+skin*patch[:,None]
                curve=3.52 + ({"angry":.045,"worried":.055,"smug":-.026,"laughing":-.045}[name])*(1-(x/.22)**2)
                stroke=(1-smooth(.012,.036,abs(z-curve)))*(1-smooth(.16,.24,abs(x)))*front
                color=color*(1-stroke[:,None])+np.array([.13,.074,.039,1.])*stroke[:,None]
        layer=data.color_attributes.new(name=f"P2 {name}",type="FLOAT_COLOR",domain="POINT")
        layer.data.foreach_set("color",color.astype(np.float32).ravel())
    mesh.data.update()
    return next(n for n in mesh.data.materials[0].node_tree.nodes if n.type=="VERTEX_COLOR")

def material(name,color,rough=.65):
    m=bpy.data.materials.new(name);m.diffuse_color=(*color,1);m.use_nodes=True
    bs=m.node_tree.nodes.get("Principled BSDF")
    bs.inputs["Base Color"].default_value=(*color,1);bs.inputs["Roughness"].default_value=rough
    return m

def cube(name,pos,dims,mat,parent,bevel=.055,rot=(0,0,0)):
    bpy.ops.mesh.primitive_cube_add(size=1)
    o=bpy.context.object;o.name=name;o.parent=parent;o.location=pos;o.dimensions=dims
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    o.rotation_euler=rot;o.data.materials.append(mat)
    if bevel:
        b=o.modifiers.new("Soft edges","BEVEL");b.width=bevel;b.segments=4
        o.modifiers.new("Weighted normals","WEIGHTED_NORMAL")
    return o

def cylinder(name,pos,radius,depth,mat,parent,rot=(0,0,0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=32,radius=radius,depth=depth)
    o=bpy.context.object;o.name=name;o.parent=parent;o.location=pos;o.rotation_euler=rot;o.data.materials.append(mat)
    for p in o.data.polygons:p.use_smooth=True
    b=o.modifiers.new("Rounded edge","BEVEL");b.width=.023;b.segments=3
    return o

def leaf(name,pos,size,mat,parent,rot=(0,0,0)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24,ring_count=12,radius=1)
    o=bpy.context.object;o.name=name;o.parent=parent;o.location=pos;o.scale=size;o.rotation_euler=rot
    o.data.materials.append(mat)
    for p in o.data.polygons:p.use_smooth=True
    return o

def curve(name,coords,radius,mat,parent):
    d=bpy.data.curves.new(name,"CURVE");d.dimensions="3D";d.bevel_depth=radius;d.bevel_resolution=3
    s=d.splines.new("BEZIER");s.bezier_points.add(len(coords)-1)
    for p,co in zip(s.bezier_points,coords):
        p.co=co;p.handle_left_type=p.handle_right_type="AUTO"
    o=bpy.data.objects.new(name,d);bpy.context.scene.collection.objects.link(o);o.parent=parent
    d.materials.append(mat);return o

def make_props():
    olive=material("P2 • olive cloth",(.27,.34,.09))
    sage=material("P2 • muted moss",(.42,.48,.24))
    cream=material("P2 • cream paper",(.89,.78,.53))
    dark=material("P2 • dark olive piping",(.13,.16,.055))
    gold=material("P2 • tan leather",(.54,.32,.11))
    props={}
    def root(name):
        o=bpy.data.objects.new("P2 prop • "+name,None);bpy.context.scene.collection.objects.link(o)
        props[name]=o;return o
    r=root("book")
    for sign in (-1,1):
        pos=(sign*.28,0,.04)
        rot=(radians(22),sign*radians(13),0)
        cube("Book cover",pos,(.58,.095,.73),olive,r,.032,rot)
        cube("Cream pages",(sign*.28,-.055,.045),(.53,.07,.65),cream,r,.02,rot)
    cube("Book spine",(0,0,.035),(.09,.17,.71),dark,r,.03)
    r=root("bottle")
    cylinder("Sage bottle",(0,0,.05),.175,.61,sage,r)
    cylinder("Bottle olive lid",(0,0,.41),.155,.13,olive,r)
    cylinder("Bottle cuff",(0,0,-.17),.179,.14,cream,r)
    leaf("Bottle leaf",(.02,-.179,.02),(.057,.012,.087),olive,r,(0,radians(-28),0))
    r=root("charger")
    cube("Charger",(.0,0,.05),(.33,.27,.49),cream,r,.07)
    cube("Green band",(0,-.144,.07),(.29,.035,.09),olive,r,.016)
    cube("Plug pin A",(-.075,0,.34),(.045,.045,.14),gold,r,.01)
    cube("Plug pin B",(.075,0,.34),(.045,.045,.14),gold,r,.01)
    curve("Charger lead",[(0,0,-.20),(.22,.02,-.39),(.31,.04,-.64),(.09,-.03,-.73),(-.10,-.05,-.65)],.022,dark,r)
    cube("Cable end",(-.10,-.05,-.64),(.12,.09,.10),dark,r,.02)
    r=root("pillow")
    cube("Cream pillow",(0,0,0),(1.35,.50,.88),cream,r,.20)
    leaf("Pillow leaf L",(-.12,-.257,0),(.17,.035,.24),sage,r,(0,radians(-35),0))
    leaf("Pillow leaf R",(.14,-.257,.04),(.14,.035,.22),olive,r,(0,radians(33),0))
    curve("Leaf stem",[(0,-.27,-.23),(.02,-.27,-.06),(.02,-.27,.12)],.018,olive,r)
    return props

def arm_elbow(shoulder,hand,side):
    a=(Vector(BONES[f"sleeve.{side}"][1])-Vector(BONES[f"sleeve.{side}"][0])).length
    b=(Vector(BONES[f"forearm.{side}"][1])-Vector(BONES[f"forearm.{side}"][0])).length
    delta=hand-shoulder
    dist=delta.length
    if dist>a+b-.026:
        hand=shoulder+delta.normalized()*(a+b-.026);delta=hand-shoulder;dist=delta.length
    if dist<abs(a-b)+.03:
        hand=shoulder+Vector((0,-.25,-.2));delta=hand-shoulder;dist=delta.length
    axis=delta.normalized();sign=-1 if side=="L" else 1
    bias=Vector((sign*.7,.13,-.75))
    bend=(bias-axis*bias.dot(axis)).normalized()
    along=(a*a-b*b+dist*dist)/(2*dist)
    return shoulder+axis*along+bend*sqrt(max(0,a*a-along*along)),hand

def apply_matrices(rig,orient):
    desired={}
    for name in BONES:
        pose=rig.pose.bones[name]
        head,rotation=orient[name]
        desired[name]=Matrix.Translation(head)@rotation.to_matrix().to_4x4()@Matrix.Translation(-pose.bone.head_local)@pose.bone.matrix_local
        if pose.parent:
            pose.matrix_basis=pose.bone.convert_local_to_pose(desired[name],pose.bone.matrix_local,parent_matrix=desired[pose.parent.name],parent_matrix_local=pose.parent.bone.matrix_local,invert=True)
        else: pose.matrix_basis=pose.bone.convert_local_to_pose(desired[name],pose.bone.matrix_local,invert=True)
    bpy.context.view_layer.update()

def set_clip(rig,props,clip,phase,expr="happy",pose="idle"):
    # 'walkBlend' connects original stance to a neutral planted position, with a
    # separate authored start and four stop families. Feet are never moved by CSS.
    phase=float(phase)
    walk=clip in {"walk","sleepy-walk"}; jump=clip=="jump"
    k=phase
    blend=1. if walk else 0.
    if clip=="start": k=0;blend=phase
    if clip.startswith("settle"): k=int(clip[-1])*.25;blend=(1-phase)
    beat=k*2*pi
    seated=pose=="sleeping_pillow"
    dancing=pose=="dancing"
    laughter=pose=="laughing_pose"
    shift=(.049*sin(beat)*blend + (.037*sin(2*pi*phase) if not blend else 0))
    bob=(-.28+.056*sin(beat)**2)*blend
    if seated: bob=-.43+.014*sin(2*pi*phase)
    if dancing: bob=-.15+.035*sin(2*pi*phase)
    if jump: bob=-.12
    if laughter: bob=-.03+.033*sin(2*pi*phase)
    hips=Vector((shift,0,bob))
    spine_pitch=.066*blend + (.17 if seated else .045 if pose=="reading" else .013*sin(2*pi*phase))
    spine_roll=.035*sin(beat)*blend + (.08*sin(2*pi*phase) if dancing else .018*sin(2*pi*phase))
    spine_rotation=Quaternion((0,1,0),spine_roll)@Quaternion((1,0,0),spine_pitch)
    spine_pivot=Vector(BONES["chest"][0])
    chest_head=spine_pivot+hips
    head_at=chest_head+spine_rotation@(Vector(BONES["head"][0])-spine_pivot)
    pitch={"sleepy":.17,"tired":.10,"worried":-.04,"angry":.035,"smug":-.04,"judging":-.02,"laughing":-.08}.get(expr,0)
    if seated: pitch=.25
    if pose=="reading":pitch=.16
    head_roll={"worried":.055,"smug":-.065,"judging":.035,"happy":.014}.get(expr,0)
    head_rot=Quaternion((1,0,0),pitch-.025*blend+.018*sin(2*pi*phase))@Quaternion((0,1,0),head_roll-.022*sin(beat)*blend)
    orient={"hips":(Vector(BONES["hips"][0])+hips,Quaternion()),"chest":(chest_head,spine_rotation),"head":(head_at,head_rot)}
    contacts={}
    hands={}
    for sign,side in [(-1,"L"),(1,"R")]:
        q=(k+(0.5 if side=="R" else 0))%1
        hip=Vector(BONES[f"thigh.{side}"][0])+hips
        f,l,p,plant=base.foot_at(q) if blend else (0,0,0,True)
        f*=blend;l*=blend;p*=blend
        if seated:f=.29;l=0;plant=True
        if jump:f=sign*.06;l=(.065,.21,.09)[min(2,round(phase*2))];p=-.13;plant=False
        if dancing:
            f=sign*.12;l=.075*max(0,sin(2*pi*phase+sign*pi/2))
            if l<1e-6:l=0.
            plant=l==0.
            p=-.08 if l else 0
        ankle=Vector(BONES[f"shoe.{side}"][0])+Vector((0,-f,l))
        knee=base.knee_at(hip,ankle,side)
        for limb,s,e in [("thigh",hip,knee),("shin",knee,ankle)]:
            name=f"{limb}.{side}";rest=Vector(BONES[name][1])-Vector(BONES[name][0])
            orient[name]=(s,rest.rotation_difference(e-s))
        orient[f"shoe.{side}"]=(ankle,Quaternion((1,0,0),p))
        contacts[side]=(round(f,6),round(l,6),plant)
        shoulder=chest_head+spine_rotation@(Vector(BONES[f"sleeve.{side}"][0])-spine_pivot)
        rest_hand=Vector(BONES[f"forearm.{side}"][1])+hips
        if blend:
            # Natural counter-swing with slight elbow flex.
            rest_hand.y += .32*cos(q*2*pi)*blend
            rest_hand.z += .10*blend
        if jump: rest_hand=Vector((sign*1.12,-.38,2.06))+hips
        if pose=="arms_crossed":
            rest_hand=Vector((sign*.12,-.69,2.02+(sign*.10)))+hips
        elif pose=="reading":
            rest_hand=Vector((sign*.54,-.77,2.06))+hips
        elif pose=="sleeping_pillow":
            rest_hand=Vector((sign*.55,-.72,2.17))+hips
        elif pose in {"water_bottle","charger"} and sign>0:
            rest_hand=Vector((.62,-.70,2.16))+hips
        elif pose=="laughing_pose":
            rest_hand=Vector((sign*.92,-.51,2.48+.065*cos(2*pi*phase)))+hips
        elif pose=="dancing":
            rest_hand=Vector((sign*1.33,-.44,2.45+sign*.21*sin(2*pi*phase)))+hips
        elif pose=="hold":
            rest_hand=Vector((sign*1.17,-.42,2.30))+hips
        elif not blend and expr in {"smug","judging"} and side=="R":
            rest_hand=Vector((.67,-.48,1.98))+hips
        elbow,hand=arm_elbow(shoulder,rest_hand,side)
        for name,a,b in [(f"sleeve.{side}",shoulder,elbow),(f"forearm.{side}",elbow,hand)]:
            rest=Vector(BONES[name][1])-Vector(BONES[name][0])
            orient[name]=(a,rest.rotation_difference(b-a))
        hands[side]=hand
    apply_matrices(rig,orient)
    active={"reading":"book","sleeping_pillow":"pillow","water_bottle":"bottle","charger":"charger"}.get(pose)
    for name,o in props.items():
        visible=(name==active)
        for child in o.children:
            child.hide_render=not visible;child.hide_viewport=not visible
        if visible:
            if name in {"book","pillow"}:
                center=(hands["L"]+hands["R"])*.5
                o.location=center+Vector((0,-.18,.08))
            else:
                o.location=hands["R"]+Vector((0,-.17,.13))
    return contacts

def view(camera,lights,angle):
    focus=Vector((0,0,3.65))
    orbit=Matrix.Rotation(-radians(angle),3,"Z")
    camera.location=focus+orbit@Vector((0,-14,14*math.tan(ELEV)))
    camera.rotation_euler=(focus-camera.location).to_track_quat("-Z","Y").to_euler()
    camera.data.ortho_scale=SCALE
    for l,off in zip(lights,[(-5,-7,6),(5,-4,3),(1,5,6)]):
        l.location=focus+orbit@Vector(off)
        l.rotation_euler=(focus-l.location).to_track_quat("-Z","Y").to_euler()

def projection(scene,camera):
    # Project a full gait-cycle displacement along world forward.
    bpy.context.view_layer.update()
    a=world_to_camera_view(scene,camera,Vector((0,0,0)))
    b=world_to_camera_view(scene,camera,Vector((0,-SPEED_STRIDE,0)))
    return [(b.x-a.x)*144,-(b.y-a.y)*144]

def main():
    p=argparse.ArgumentParser();p.add_argument("--renders",type=Path,required=True);p.add_argument("--rig",type=Path,required=True);p.add_argument("--sample",action="store_true");p.add_argument("--samples",type=int,default=32);p.add_argument("--render-only",nargs="+",help="Rebuild full rig but rerender only selected clips into existing output")
    args=p.parse_args(sys.argv[sys.argv.index("--")+1:]);args.renders.mkdir(parents=True,exist_ok=True);args.rig.parent.mkdir(parents=True,exist_ok=True)
    mesh=base.model_object();assert len(mesh.data.vertices)==153068
    rig=make_rig(mesh)
    scene,cam,lights=base.add_studio()
    props=make_props()
    color=face_layers(mesh)
    scene.render.engine="CYCLES";scene.cycles.samples=args.samples;scene.cycles.use_denoising=False
    scene.render.resolution_x=scene.render.resolution_y=192;scene.render.resolution_percentage=100
    scene.render.film_transparent=True;scene.render.image_settings.file_format="PNG";scene.render.image_settings.color_mode="RGBA"
    scene.render.fps=24
    # Keyframed editable full clip table. Props are hidden outside their clips;
    # facial layers are stored independently and can be selected in the material.
    timings={};frame=1;metrics={}
    all_specs={**{k:("idle","tired" if k=="sleepy-walk" else "happy",n) for k,n in GAIT_CLIPS.items()},**POSE_SPECS}
    for clip,(pose,expr,count) in all_specs.items():
        if args.sample and clip not in {"walk","start","settle0","reading","sleep","water","arms-angry","laugh","dance","expr-tired","expr-worried"}:continue
        start=frame;scene.timeline_markers.new(clip,frame=start)
        metrics[clip]=[]
        for i in range(count):
            scene.frame_set(frame)
            q=(i/(count-1) if clip=="start" or clip.startswith("settle") or clip=="jump" else i/count)
            row=set_clip(rig,props,clip,q,expr,pose)
            metrics[clip].append(row)
            for bone in rig.pose.bones:
                for prop in ("location","rotation_quaternion","scale"):bone.keyframe_insert(data_path=prop,frame=frame,group=bone.name)
            for o in props.values():
                o.keyframe_insert(data_path="location",frame=frame)
                for c in o.children:
                    c.keyframe_insert(data_path="hide_render",frame=frame);c.keyframe_insert(data_path="hide_viewport",frame=frame)
            frame+=1
        timings[clip]=(start,count,expr)
    scene.frame_end=frame-1
    rig.animation_data.action.name="P2.1 + P2.2 pose library"
    scene["Pochi Source"]="Original supplied model; 13-bone rig, named pose markers, independently selectable P2 vertex-paint expression layers."
    scene["Face Layers"]="Material node Color Attribute: select P2 happy/smug/angry/tired/laughing/judging/worried/sleepy. Renderer chooses clip's layer offline."
    scene.frame_set(timings["walk"][0]);view(cam,lights,VIEWS["v8"])
    color.layer_name="P2 happy"
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(args.rig.resolve()))
    manifest={"version":2,"size":192,"displayPx":144,"elevationDeg":22,"orthoScale":SCALE,"views":{},"gaitClips":GAIT_CLIPS,"poseClips":{name:count for name,(_,_,count) in POSE_SPECS.items()},"poseViews":list(POSE_VIEWS),"poses":{name:{"pose":v[0],"expression":v[1]} for name,v in POSE_SPECS.items()}}
    for label,yaw in VIEWS.items():
        view(cam,lights,yaw);dx,dy=projection(scene,cam)
        manifest["views"][label]={"yawDeg":yaw,"projectedCyclePx":[dx,dy],"stridePx":math.hypot(dx,dy)}
    for clip,(start,count,expr) in timings.items():
        if args.render_only and clip not in args.render_only: continue
        views=VIEWS if clip in GAIT_CLIPS else POSE_VIEWS
        for label,yaw in views.items():
            if args.sample and label not in {"v4","v8","front","three-quarter"}:continue
            view(cam,lights,yaw)
            for i in range(count):
                if args.sample and i not in {0,count//2}:continue
                scene.frame_set(start+i);color.layer_name="P2 "+expr
                scene.render.filepath=str((args.renders/f"{clip}-{label}-{i:02}.png").resolve())
                bpy.ops.render.render(write_still=True)
    (args.renders/"manifest.json").write_text(json.dumps(manifest,indent=2))
    (args.renders/"contact-metrics.json").write_text(json.dumps(metrics,indent=2))
    print("P2.1/P2.2 rig, clips and projected stride manifest written",flush=True)

if __name__=="__main__":main()
