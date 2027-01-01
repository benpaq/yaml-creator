"""Checks the Dark Cloud 2 disc edits against a clean disc image. Only reads it; nothing is written anywhere.
Usage: python -I check.py "<clean iso>" <seeds per mode>"""
import sys,os,re,struct,time
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from dc2lib.disc import Disc,DiscError; from dc2lib import gamepatch as G
SRC=sys.argv[1]; n=int(sys.argv[2])
_TREATS = {"F": "Fruit of Eden", "P": "Potato Pie", "W": "Witch Parfait"}
_CONTENTS = {
    "d01e01": "1F",
    "d06e01": "1F 2P 3F 4W 5F 6P 7F 8W 9F 10P 11F 12W 13F 14P 15F 16W 17F 18P 19F 20W 21P 22W",
    "f01": "1F 2P 3F 4W 5F 6P 7F 8W 9F 10P 11F 12W 13Wind_Crystal 14Garnet 15Amethyst 16Aquamarine",
    "f02": "1F 2P 3F 4W 5F 6P 7F 8W 10P 11F 12W 13F 14P 15F 16P 17F 18W 19Emerald 20Pearl",
    "f03": "1F 2P 3F 4W 5F 6P 7F 8W 21Ruby 22Peridot 23Sapphire",
    "f03i0301": "9F 10P",
    "f03i0302": "11F 12W",
    "f03i0303": "13F 14W",
    "f03i0304": "15F 16P",
    "f03i04": "17F 18W 19F 20P",
    "f04": "1F 2P 3F 4W 5F 6P 7F 8W 9F 10P 11F 12W 13F 14P 15F 16W 17F 18P 19F 20W 21F 22W 23Topaz 24Turquoise 25Diamond",
    "m01": "1P 2F",
}
CHEST_CONTENTS = {(place, int(re.match(r"\d+", word).group())): _TREATS.get(rest := re.sub(r"^\d+", "", word),
                                                                         rest.replace("_", " "))
                  for place, line in _CONTENTS.items() for word in line.split()}
CH=list(CHEST_CONTENTS)
size0=os.path.getsize(SRC); m0=os.stat(SRC).st_mtime_ns
def crc(d,edits):
    base,size=d.root['SCUS_972.13']; b=bytearray(d._read(base,size))
    for a,x in edits.items():
        if base<=a<base+size: b[a-base:a-base+len(x)]=x
    c=0
    for (w,) in struct.iter_unpack('<I',bytes(b[:size//4*4])): c^=w
    return c
def view(d,name):
    o,s=d.index[name]; z=d.edits.get(d.size_at[name]); s=struct.unpack('<I',z)[0] if z else s; b=bytearray(d._read(o,s))
    for a,x in d.edits.items():
        if o<=a<o+s: b[a-o:a-o+len(x)]=x
    return bytes(b)
T=time.time()
for mode in (0,1,2,3):
  for k in range(n):
    with Disc(SRC) as d:
        chests={m:{str(c):385 if c%2 else 7 for (mm,c) in CH if mm==m} for m in {m for m,_ in CH}} if 'CH' in globals() else {}
        log=G.build(d,dict(seed=f's{k}',player=1,chests=chests,options=dict(monsters=mode,health=150,attack=50,abs=3,drops=1,floor_chests=k%3)))
        if k==0: print(mode,'seconds',round(time.time()-T,1),'edits',len(d.edits),sum(map(len,d.edits.values())),'bytes; moved',len(log)); c=crc(d,{}); assert c==crc(d,d.edits); print('checksum',hex(c),'unchanged')
        # independent check of monster floors
        _,mons=G.read_monsters(d)
        for dd in range(7):
            f=f'dungeon/cfg_file/mos_place{dd}.cfg'; a,b=d.read(f),view(d,f); assert len(a)<=len(b)<=d.room(f)
            pa,pb=[re.findall(rb'FLS\s+(\d+),(\d+);(.*?)FLE',G.mask_comments(x),re.S) for x in (a,b)]
            assert [x[:2] for x in pa]==[x[:2] for x in pb]
            if dd==0: assert a==b
            tot=lambda ids: sum(mons[i].size for i in set().union(*(G.load_size(mons,i)[1] for i in ids)))
            lim=0; new=0
            for x,y in zip(pa,pb):
                px,py=[re.findall(rb'(\d+),(\d+)',z[2]) for z in (x,y)]; assert len(px)==len(py)==int(x[1])
                assert [p[1] for p in px]==[p[1] for p in py]
                ix,iy=[[int(p[0]) for p in z] for z in (px,py)]
                assert all((i in G.MIMICS)==(j in G.MIMICS) and (i==j or i not in G.MIMICS) for i,j in zip(ix,iy))
                assert all(mons[j].boss==0 or i==j for i,j in zip(ix,iy)); 
                lim=max(lim,tot(ix)); new=max(new,tot(iy))
            assert new<=lim,(dd,new,lim)
            if k==0: print('  dungeon',dd,'pairs',sum(int(x[1]) for x in pa),'changed',sum(i!=j for x,y in zip(pa,pb) for i,j in zip(re.findall(rb'(\d+),\d+',x[2]),re.findall(rb'(\d+),\d+',y[2]))),'largest floor',lim,'->',new,'file',len(d.read(f)),'->',len(view(d,f)),'room',d.room(f))
with Disc(SRC) as d:
    G.build(d,dict(seed='c',player=1,chests={m:{str(c):385 for (mm,c) in CH if mm==m} for m in {m for m,_ in CH}},options=dict(floor_chests=2)))
    t=0
    for name in [x for x in d.index if x.endswith('.map')]:
        a,b=[len(re.findall(p,view(d,name))) for p in (rb'"t_box",[^;]*;',rb'"t_box",\s*-?\d+,\s*-?\d+,\s*385,\s*-1,')]
        t+=b
        if a: print('  ',name,'boxes',a,'changed',b)
    print('boxes changed',t,'(120 expected: 122 less 2 in z99)')
    for i in range(1,8):
        f=f'dungeon/cfg_file/tbox_d0{i}.cfg'; q=lambda x: sum(len(re.findall(rb'-?\d+',m))//3 for m in re.findall(rb'\bITEM\b([^;]*);',G.mask_comments(x)))
        print('  ',f,'items',q(d.read(f)),q(view(d,f)),'size',len(d.read(f)),len(view(d,f)))
assert os.path.getsize(SRC)==size0 and os.stat(SRC).st_mtime_ns==m0
print('ok',round(time.time()-T,1),'s')
