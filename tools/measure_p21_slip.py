"""Compare steady-state screen-space ankle drift at 30Hz from actual sampled
gait contact tables. This is an analytical replay, not a video measurement."""
from pathlib import Path
import json, math
ROOT=Path(__file__).resolve().parents[1]
m=json.loads((ROOT/'assets/model-sprites-v2/manifest.json').read_text())
a=json.loads((ROOT/'art/contact-metrics.json').read_text())['walk']
b=json.loads((ROOT/'art/p21-p22-contact-metrics.json').read_text())['walk']
# Alpha 1 contact table contains 24 rig samples but the sprite walk is 12.
if len(a)==24:a=a[::2]
assert len(a)==len(b)==12
old_yaws=[76,45,0,45,76,135,180,135]
old_flips=[False,False,False,True,True,True,False,False]
def projected_old(theta):
    k=round(theta/(math.pi/4))%8
    y=math.radians(old_yaws[k]);el=math.atan2(3.12,14)
    dx=math.sin(y)*2.72*144/8.48;dy=math.cos(y)*math.sin(el)*2.72*144/8.48
    return ((-dx if old_flips[k] else dx),dy),math.hypot(45*math.cos(theta),34*math.sin(theta))
def projected_new(theta):
    x=math.cos(theta);y=math.sin(theta);angle=math.atan2(y,abs(x))
    i=max(0,min(8,round(angle/(math.pi/8))+4))
    v=m['views']['v'+str(i)]
    dx,dy=v['projectedCyclePx'];err=angle-(i-4)*math.pi/8
    return ((-dx if x<-1e-9 else dx),dy),v['stridePx']/math.cos(err)
def replay(theta,speed,table,projector):
    vector,stride=projector(theta);ux,uy=math.cos(theta),math.sin(theta)
    # Hold the exact sampled frame and compare the world ankle across each
    # consecutive pair that belongs to the same planted half-cycle.
    previous={};steps=[];phase=0.
    for step in range(301):
        dist=step*speed/30
        absolute=dist/stride
        idx=math.floor((absolute%1)*12)
        for side in ('L','R'):
            f,l,planted=table[idx][side]
            # Different sample clocks may cross a full gait cycle; compare
            # only if the phase did not cross the stance boundary.
            contact_id=math.floor(absolute+(0.5 if side=='R' else 0))
            point=(dist*ux+vector[0]*f/2.72,dist*uy+vector[1]*f/2.72)
            if planted and side in previous and previous[side][0]==contact_id:
                prior=previous[side][1];steps.append(math.hypot(point[0]-prior[0],point[1]-prior[1]))
            if planted:previous[side]=(contact_id,point)
            else:previous.pop(side,None)
    assert steps
    return {'samples':len(steps),'rmsPx':math.sqrt(sum(s*s for s in steps)/len(steps)),'maxPx':max(steps)}
rows=[]
for deg in (0,22.5,45,67.5,90,135,180,225,270,315,11.25):
    theta=math.radians(deg)
    for speed in (30,70,130):
        rows.append({'headingDeg':deg,'speedPxS':speed,'alpha1':replay(theta,speed,a,projected_old),'candidate':replay(theta,speed,b,projected_new)})
out={'method':'30Hz exact frame-hold ankle-projection replay at matched physical screen speeds; excludes startup, pivot, settling, real compositor, and mesh/footprint occlusion','cases':rows,'medianAlpha1RmsPx':sorted(r['alpha1']['rmsPx'] for r in rows)[len(rows)//2],'medianCandidateRmsPx':sorted(r['candidate']['rmsPx'] for r in rows)[len(rows)//2]}
(ROOT/'art/p21-p22-screen-slip.json').write_text(json.dumps(out,indent=2)+'\n')
print(out['medianAlpha1RmsPx'],out['medianCandidateRmsPx'],len(rows))
