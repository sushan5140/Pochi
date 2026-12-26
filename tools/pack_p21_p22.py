"""Pack and losslessly round-trip every rendered RGBA frame without network access."""
import argparse, hashlib, json
from pathlib import Path
from PIL import Image

p=argparse.ArgumentParser()
p.add_argument("--renders",type=Path,required=True)
p.add_argument("--root",type=Path,required=True)
a=p.parse_args()
data=json.loads((a.renders/"manifest.json").read_text())
dst=a.root/"assets"/"model-sprites-v2";dst.mkdir(parents=True,exist_ok=True)
expected=[]
for clips,views in [(data["gaitClips"],data["views"]),(data["poseClips"],data["poseViews"])]:
    for clip,n in clips.items():
        for v in views:
            for i in range(n):expected.append(f"{clip}-{v}-{i:02}")
assert set(expected)=={f.stem for f in a.renders.glob("*.png")}
results={}; margins=[192]*4
for stem in expected:
    im=Image.open(a.renders/(stem+".png")).convert("RGBA")
    assert im.size==(192,192)
    bounds=im.getchannel("A").getbbox()
    assert bounds
    left,top,right,bottom=bounds
    m=[left,top,192-right,192-bottom]
    # Individual poses and different camera directions must not be clipped.
    assert min(m)>=3,(stem,bounds)
    margins=[min(x,y) for x,y in zip(margins,m)]
    f=dst/(stem+".webp")
    im.save(f,lossless=True,method=4,exact=True)
    with Image.open(f) as reread:
        decoded=reread.convert("RGBA")
        # All nontransparent pixels and alpha must round-trip exactly. WebP
        # encoders are allowed to discard RGB in fully transparent pixels.
        from PIL import ImageChops
        assert ImageChops.difference(im.getchannel("A"),decoded.getchannel("A")).getbbox() is None
        mask=im.getchannel("A").point(lambda x:255 if x>0 else 0)
        assert ImageChops.multiply(ImageChops.difference(im.convert("RGB"),decoded.convert("RGB")),mask.convert("RGB")).getbbox() is None,stem
    results[f.name]={"sha256":hashlib.sha256(f.read_bytes()).hexdigest(),"bytes":f.stat().st_size,"bounds":bounds}
data["frameCount"]=len(expected)
data["totalBytes"]=sum(v["bytes"] for v in results.values())
data["minMarginsPx"]=margins
(dst/"manifest.json").write_text(json.dumps(data,indent=2)+"\n")
(dst/"manifest.js").write_text("window.PochiV2Manifest = "+json.dumps(data,separators=(",",":"))+";\n")
(a.root/"art"/"p21-p22-manifest.json").write_text(json.dumps({**data,"frames":results},indent=2)+"\n")
(a.root/"art"/"p21-p22-contact-metrics.json").write_bytes((a.renders/"contact-metrics.json").read_bytes())
print(json.dumps({"count":len(expected),"bytes":data["totalBytes"],"minimumMargins":margins}))
