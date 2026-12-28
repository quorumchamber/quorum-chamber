import urllib.request,re,concurrent.futures as c
D='/private/tmp/claude-501/s/930593110983/scratchpad/tale/raw2/'
ids=[7439,14241,7128,7885,34453,2892,8933,30973,4018,5314,27200,708,709,225,873,4357,16981,22373,128,1751,14421,25548,24714,22420,33571,20748,38488,37532,15164,20552,19207,9308,31431,19713]
def get(i):
    for u in ('https://www.gutenberg.org/cache/epub/%d/pg%d.txt'%(i,i),):
        try:
            t=urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'Mozilla/5.0'}),timeout=25).read().decode('utf-8','ignore')
            m=re.search(r'^Title:\s*(.+)',t,re.M); l=re.search(r'^Language:\s*(.+)',t,re.M)
            open(D+'%d.txt'%i,'w').write(t); return i,(m.group(1).strip() if m else '?'),(l.group(1).strip() if l else '?'),len(t.split()),'copyright' if 'copyrighted Project Gutenberg' in t else ''
        except Exception as e: err=str(e)[:60]
    return i,'!',err,0,''
with c.ThreadPoolExecutor(3) as p:
    for r in p.map(get,ids): print(*r,sep=' | ')
