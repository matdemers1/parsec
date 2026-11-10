import json, os, re, subprocess, random, sys
from concurrent.futures import ThreadPoolExecutor
S=os.path.expanduser('~/Downloads/Brick+Millennium+Falcon+Set')
BS='/Applications/BambuStudio.app/Contents/MacOS/BambuStudio'
parts=[p for p in json.load(open('parts.json')) if p['vol']]
parts.sort(key=lambda p:-p['vol']*p['qty'])
fit=lambda p,s: sorted(p['size'])[-1]*s<=330


pick=[p for p in parts if os.path.exists(os.path.join(S,p["stl"]))]
def run(job):
    p,s=job; d=f"out/{p['elem']}_{s}"; os.makedirs(d,exist_ok=True)
    r=subprocess.run([BS,'--debug','1','--scale',str(s),'--arrange','1','--slice','0',
      '--load-settings','profiles/machine_big.json;profiles/process.json','--load-filaments','profiles/filament.json',
      '--outputdir',d,os.path.join(S,p['stl'])],capture_output=True,text=True,timeout=900)
    g=os.path.join(d,'plate_1.gcode')
    if not os.path.exists(g): return dict(elem=p['elem'],scale=s,err=r.stdout[-300:])
    h=open(g).read(4000)
    w=float(re.search(r'total filament weight \[g\] : ([\d.]+)',h)[1])
    t=re.search(r'model printing time: ([^;]+);',h)[1]
    sec=sum(int(n)*{'d':86400,'h':3600,'m':60,'s':1}[u] for n,u in re.findall(r'(\d+)([dhms])',t))
    os.remove(g)
    return dict(elem=p['elem'],scale=s,qty=p['qty'],vol=p['vol'],size=p['size'],colour=p['colour'],g=w,sec=sec)
jobs=[(p,s) for p in pick for s in (2.5,3)]
with ThreadPoolExecutor(6) as ex: res=list(ex.map(run,jobs))
json.dump(res,open('full.json','w'),indent=0)
print(sum(1 for r in res if 'err' in r),'errors of',len(res))
