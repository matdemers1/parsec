import struct, sys
def tris(p):
    b=open(p,'rb').read()
    n=struct.unpack('<I',b[80:84])[0]
    if 84+n*50==len(b):
        for i in range(n):
            yield struct.unpack_from('<9f',b,84+i*50+12)
    else:
        vs=[tuple(map(float,l.split()[1:4])) for l in b.decode(errors='ignore').splitlines() if l.strip().startswith('vertex')]
        for i in range(0,len(vs),3): yield vs[i]+vs[i+1]+vs[i+2]
def info(p):
    vol=0; mn=[1e9]*3; mx=[-1e9]*3
    for a in tris(p):
        x1,y1,z1,x2,y2,z2,x3,y3,z3=a
        vol+=x1*(y2*z3-z2*y3)-y1*(x2*z3-z2*x3)+z1*(x2*y3-y2*x3)
        for k in range(3):
            for v in (a[k],a[k+3],a[k+6]):
                if v<mn[k]: mn[k]=v
                if v>mx[k]: mx[k]=v
    return abs(vol)/6,[mx[k]-mn[k] for k in range(3)]
if __name__=='__main__':
    for p in sys.argv[1:]:
        v,s=info(p); print(p.split('/')[-1], round(v,1), [round(x,1) for x in s])
