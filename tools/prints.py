"""Run from the site root with Python, Pillow, numpy, fonttools and brotli."""
from pathlib import Path
from io import BytesIO
import numpy as np
from numpy import sin,cos,pi
from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

art=Path("public/art")
rng=np.random.default_rng(19)
ink="#1c1b19"
red="#f23c1a"
paper="#f8f7f2"
def angles(n):
    return np.linspace(0,2*pi,n,endpoint=False)

def bloom(n,m):
    u=angles(n)[:,None]
    v=angles(m)
    a=1+.13*sin(3*u+.4)
    b=.48+.14*cos(5*u+.6)+.08*sin(3*u)
    r=a+b*cos(v)
    x=r*cos(u)
    y=r*sin(u)
    z=.48*sin(3*u)+b*sin(v)
    tilt=.69
    return np.stack((x,y*cos(tilt)-z*sin(tilt),z*cos(tilt)+y*sin(tilt)),axis=-1)

def rotate(p,angle):
    return p @ [[cos(angle),sin(angle)],[-sin(angle),cos(angle)]]

def fit(p,side):
    low=p.min(axis=(0,1))
    high=p.max(axis=(0,1))
    return (p-(low+high)/2)*side/(high-low).max()+side/2

def voice(size):
    p=bloom(240,160)
    xy=fit(rotate(p[:,:,:2],-.45),size*.95)+size*.025
    im=Image.new("RGB",(size,size),"white")
    d=ImageDraw.Draw(im)
    for i in np.argsort(p[:,:,2].mean(axis=1)):
        line=xy[i]
        for j,pt in enumerate(line):
            depth=p[i,j,2]
            c=np.clip(.62+.45*depth+.24*cos(j*pi/80),0,1)
            tone=(int(71+184*c),int(14+57*c),int(9+21*c))
            q=line[(j+1)%len(line)]
            d.line([tuple(pt),tuple(.8*q+.2*pt)],tone,max(1,round(size*.0021)))
    return im

def objects(i):
    t=np.linspace(0,2*pi,361)
    for f in np.linspace(-1,1,45):
        if i==0: # stacked desktop panels
            x=np.sign(cos(t))*abs(cos(t))**.22
            y=np.sign(sin(t))*abs(sin(t))**.22
            p=np.stack((x+.42*y+.14*f,.64*y-.24*x+.43*f),-1)
        if i==1:
            x=np.linspace(-1.5,1.5,len(t))
            y=.7*sin(4*x+2*f)*np.exp(-x*x*.64)+.36*f
            p=np.stack((x,y),-1)
        if i==2:
            x=np.linspace(-1,1,len(t))
            p=np.stack((x+.22*f,(1-x*x)*(.86*sin(f*3.8))+.85*f-.2*x),-1)
        if i==3:
            r=np.sqrt(1-f*f)
            p=rotate(np.stack((r*cos(t),f+.24*r*sin(t)),axis=-1),-.54)
        if i==4:
            a=f*1.25
            r=.94+.17*cos(6*t)
            p=rotate(np.stack((r*cos(t),r*sin(t)),axis=-1),a*.35)*(.76+.24*f)
        if i==5:
            p=rotate(np.stack((cos(t)+.48*f,sin(t)*(.72+.22*cos(pi*f))),-1),-.4)
        yield p

def object_print(i,size):
    im=Image.new("RGB",(size,size),"white")
    d=ImageDraw.Draw(im)
    for j,line in enumerate(fit(np.array(list(objects(i))),size*.94)+size*.03):
        d.line(list(map(tuple,line)),red if 13<=j<=20 else ink,round(size*.004),joint='curve')
    return im

if __name__=="__main__":
    v=voice(2400)
    v.resize((1440,1440),Image.Resampling.LANCZOS).save(art/"voice.webp",quality=94)
    paths=[]
    for i in range(6):
        obj=object_print(i,1800)
        paths.append(fit(np.array(list(objects(i)))[:,::3],.94)+.03)
        obj.resize((720,720),Image.Resampling.LANCZOS).save(art/f"{i}.webp",quality=94)
    # Sampled curves for the interactive stroke renderer, in local UV space.
    curves=np.asarray(paths)
    assert curves.shape==(6,45,121,2) and 0<=curves.min()<=curves.max()<=1
    (art/"curves.bin").write_bytes((curves*65535).round().astype('<u2').tobytes())
    Image.fromarray(rng.normal(235,12,(256,256)).clip(0,255).astype('uint8')).save(art/"grain.png")