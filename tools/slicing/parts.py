import re, json, os, sys
from concurrent.futures import ProcessPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from stlinfo import info
S=os.path.expanduser('~/Downloads/Brick+Millennium+Falcon+Set')
md=open(os.path.expanduser('~/Documents/3D_Models/06_Brick_Millennium_Falcon_Set/Print Order.md')).read()
sec=md.split('## Print order')[1].split('## Appendix A')[0]
rows=[]
for l in sec.splitlines():
    m=re.match(r'\|\s*(\d+)\s*\|\s*\*\*p\.(\d+)\*\*.*?\|.*?\|\s*`([^`]+)`\s*\|\s*([^|]+?)\s*\|\s*\*\*(\d+)\*\*\s*\|\s*\[([^\]]+)\]',l)
    if m: rows.append(dict(n=int(m[1]),page=int(m[2]),elem=m[3],colour=m[4],qty=int(m[5]),stl=m[6]))
def f(r):
    p=os.path.join(S,r['stl'])
    if not os.path.exists(p): return {**r,'vol':None,'size':None}
    v,s=info(p); return {**r,'vol':v,'size':s}
if __name__=='__main__':
  with ProcessPoolExecutor(8) as ex: out=list(ex.map(f,rows))
  json.dump(out,open('parts.json','w'),indent=0)
  print(len(rows), sum(r['qty'] for r in rows), sum(1 for r in out if r['vol'] is None))
  print('solid 1:1 cm3', round(sum(r['vol']*r['qty'] for r in out if r['vol'])/1000,1))
