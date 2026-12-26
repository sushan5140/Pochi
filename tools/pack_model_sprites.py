from argparse import ArgumentParser
from pathlib import Path
import json
import shutil
from PIL import Image, ImageDraw

VIEWS = ("front", "front-side", "side", "back-side", "back")
CLIPS = {"walk":12,"idle":6,"jump":3}

def main():
    parser=ArgumentParser()
    parser.add_argument("--renders",required=True,type=Path)
    parser.add_argument("--assets",required=True,type=Path)
    parser.add_argument("--evidence",required=True,type=Path)
    parser.add_argument("--metrics",required=True,type=Path)
    args=parser.parse_args()
    args.assets.mkdir(parents=True,exist_ok=True)
    args.evidence.mkdir(parents=True,exist_ok=True)
    frames={}
    for clip,count in CLIPS.items():
        for view in VIEWS:
            for i in range(count):
                name=f"{clip}-{view}-{i:02}"
                with Image.open(args.renders/f"{name}.png") as file:
                    image=file.convert("RGBA")
                alpha=image.getchannel("A")
                box=alpha.point(lambda value:255 if value>=96 else 0).getbbox()
                if image.size!=(192,192) or box is None or min(box[0],box[1],192-box[2],192-box[3])<3:
                    raise ValueError(f"Empty or clipped frame: {name} {box}")
                image.save(args.assets/f"{name}.webp",lossless=True,method=6)
                frames[(clip,view,i)]=image

    with (args.renders/"contact-metrics.json").open() as source:
        metrics=json.load(source)
    shutil.copyfile(args.renders/"contact-metrics.json",args.metrics)
    assert all(any(row[side][2] for side in ("L","R")) for row in metrics["walk"])

    tile=156
    sheet=Image.new("RGB",(124+tile*4,57+tile*len(VIEWS)+156),"#23362e")
    text=ImageDraw.Draw(sheet)
    text.text((24,24),"POCHI 2.0  /  Walk cycle and planted poses",fill="#f0e4bc")
    for j,view in enumerate(VIEWS):
        top=57+j*tile
        text.text((24,top+66),view.replace("-"," ").title(),fill="#f0e4bc")
        for k,frame in enumerate((0,3,6,9)):
            image=frames[("walk",view,frame)].resize((tile,tile),Image.Resampling.LANCZOS)
            sheet.paste(image,(124+k*tile,top),image)
    top=57+len(VIEWS)*tile
    text.text((24,top+63),"Idle / jump",fill="#f0e4bc")
    for k,(clip,phase) in enumerate([("idle",0),("idle",2),("jump",0),("jump",1)]):
        image=frames[(clip,"front-side",phase)].resize((tile,tile),Image.Resampling.LANCZOS)
        sheet.paste(image,(124+k*tile,top),image)
    sheet.save(args.evidence/"pochi-2-walk-contact-sheet.png")

    # Three camera views in sync, with both the right and mirrored left walk.
    preview=[]
    for i in range(12):
        canvas=Image.new("RGB",(4*192,238),"#23362e")
        label=ImageDraw.Draw(canvas)
        for j,(view,title,mirrored) in enumerate([("front","Front",False),("side","Right",False),
                                                ("side","Left",True),("back","Back",False)]):
            image=frames[("walk",view,i)]
            if mirrored:
                image=image.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            canvas.paste(image,(192*j,10),image)
            label.text((192*j+76,213),title,fill="#f0e4bc")
        preview.append(canvas)
    preview[0].save(args.evidence/"pochi-2-walk.gif",save_all=True,append_images=preview[1:],
                    duration=82,loop=0,disposal=2)
    print(f"Encoded and inspected crop bounds on {len(frames)} transparent frames")

if __name__=="__main__":
    main()
