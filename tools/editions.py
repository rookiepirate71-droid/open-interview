"""Render full-size print downloads and sRGB web previews. Run after prints.py."""
from prints import *
from PIL import ImageChops, ImageOps,ImageFilter

def typeface(name,size):
    face=TTFont(f'public/fonts/{name}.woff2')
    if name=='sans':
        face=instantiateVariableFont(face,dict(wght=580,opsz=32))
    face.flavor=None
    data=BytesIO()
    face.save(data)
    data.seek(0)
    return ImageFont.truetype(data,size)

def label(im,word,x,y,width,fill,face="sans"):
    font=typeface(face,300)
    bounds=font.getbbox(word)
    mask=Image.new("L",(bounds[2]-bounds[0]+10,bounds[3]-bounds[1]+10))
    ImageDraw.Draw(mask).text((5-bounds[0],5-bounds[1]),word,font=font,fill=255)
    mask=mask.crop(mask.getbbox())
    mask=mask.resize((width,round(mask.height*width/mask.width)),Image.Resampling.LANCZOS)
    im.paste(fill,(x,y,x+mask.width,y+mask.height),mask)

def print_sheet(i):
    w,h=2400,3200
    bg=[paper,"#171715",red][i]
    fg=[ink,paper,ink][i]
    im=Image.new("RGB",(w,h),bg)
    if i==0:
        label(im,"Voice",94,248,2180,ink)
        artboard=Image.new("RGB",im.size,"white")
        artboard.paste(voice(2420),(-10,686))
        im=ImageChops.multiply(im,artboard)
    if i==1:
        x=np.linspace(-1,1,w)
        d=ImageDraw.Draw(im)
        for k in range(175):
            u=k/175
            y=1130+u*900+680*sin(x*4+u*5)*cos(1.3*x)+175*cos(x*6-u*2)
            d.line(list(zip(range(w),y)),fill=red if k<119 else paper,width=6)
        label(im,"Listen",100,2330,1140,paper,"serif")
        label(im,"closely.",1290,2500,970,paper)
    if i==2:
        label(im,"Word",95,252,2200,ink)
        label(im,"for",897,1210,630,paper,"serif")
        label(im,"word",95,1980,2200,ink)
        d=ImageDraw.Draw(im)
        for j in range(72):
            rx=1610-13*j
            ry=305+4*j
            angle=j*.013-.44
            v=angles(400)
            pts=rotate(np.stack([rx*cos(v),ry*sin(v)],axis=1),angle)+[1200,1530]
            d.line(list(map(tuple,pts)),fill=ink,width=4)
    d=ImageDraw.Draw(im)
    for y in [180,3000]:
        d.line((100,y,2300,y),fg,4)
    label(im,"Open Interview",100,75,435,fg)
    label(im,f"STUDY   0{i+1} / 03",1840,85,460,fg,"mono")
    label(im,["01   HUMAN VOICE","02   ACTIVE LISTENING","03   VERBATIM EVIDENCE"][i],100,3060,[490,640,680][i],fg,"mono")
    label(im,"OI   /   2026",1920,3060,380,fg,"mono")
    sheet=np.asarray(im).astype('float32')
    grain=rng.normal(0,6,(h,w)).astype('float32')
    fibers=np.asarray(Image.fromarray(rng.integers(0,24,(h//2,w//8),dtype='uint8')).resize(im.size))
    sheet+=(grain+fibers*.46-6)[:,:,None]
    sheet=Image.fromarray(sheet.clip(12,252).astype('uint8'))
    assert sheet.size==(2400,3200)
    sheet.save(art/f"print-{i}.jpg",quality=96,subsampling=0,dpi=(300,300))
    sheet.resize((720,960),Image.Resampling.LANCZOS).save(art/f"print-{i}.webp",quality=91)

if __name__=='__main__':
    for i in range(3):
        print_sheet(i)