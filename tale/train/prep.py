import re,glob,collections,struct,sys,heapq
D=sys.argv[1]; V=int(sys.argv[2])
paras=[]
bad=re.compile(r'nigger|negro|gypsy|gipsy|\bjew|blackamoor|\bmoor\b|savages|\bwhore|\brape|coolie|chinam|gutenberg|copyright|ebook|transcriber|\billustrat|footnote|translat|https?:|\bed\.|\bvol\.|edition',re.I)
for f in sorted(glob.glob(D+'/raw/*.txt')):
    t=open(f,encoding='utf-8',errors='ignore').read().replace('\r','')
    a=re.search(r'\*\*\* ?START OF.*?\*\*\*',t); b=re.search(r'\*\*\* ?END OF',t)
    t=t[a.end() if a else 0:b.start() if b else len(t)]
    n0=len(paras)
    for p in re.split(r'\n\s*\n',t):
        raw=p
        p=re.sub(r'\s*\n\s*',' ',p).strip()
        p=re.sub(r'\[[^\]]*\]','',p).replace('_','').replace('*','')
        for x,y in (('“','"'),('”','"'),('‘',"'"),('’',"'"),('—',' - '),('--',' - '),('…','...'),('æ','ae'),('œ','oe'),('é','e'),('è','e'),('ê','e'),('ë','e'),('ï','i'),('î','i'),('â','a'),('à','a'),('ä','a'),('ö','o'),('ô','o'),('ü','u'),('ç','c'),('ø','o'),('å','a'),('&','and')): p=p.replace(x,y)
        # British quotes: 'speech' becomes "speech"
        p=re.sub(r"(^|[\s(-])'(?=[A-Z\"])",r'\1"',p); 
        if '"' in p: p=re.sub(r"([,.!?;-])'(?=[\s.,;:)]|$)",r'\1"',p)
        p=re.sub(r'\s+',' ',p).strip()
        if len(p)<60 or not re.search(r'[.!?]["\')]?$',p) or not re.match(r'["A-Z]',p): continue
        if re.search(r'[^A-Za-z0-9 .,;:!?\'"()\-]',p) or bad.search(p) or re.search(r'\d',p): continue
        if sum(c.isupper() for c in p)>len(p)*0.08: continue
        first=re.match(r'^([A-Z]{2,})((?: [A-Z]{2,})*)\b',p)
        if first: s=first.group(0); p=s[0]+s[1:].lower()+p[len(s):]
        paras.append(p.replace('(','').replace(')',''))
    print(f.split('/')[-1],len(paras)-n0,file=sys.stderr)
text='\n'.join(paras)
print(len(paras),'paragraphs',len(text),'letters',len(text.split()),'words',file=sys.stderr)
units=re.findall(r'\n| ?[A-Za-z]+| ?[.,;:!?\'"\-]+| ',text)
assert ''.join(units)==text
cnt=collections.Counter(units)
base=sorted(set(text)); vocab=list(base); idx={c:i for i,c in enumerate(base)}
words=[[idx[c] for c in w] for w in cnt]; freq=list(cnt.values())
pairs=collections.Counter(); where=collections.defaultdict(set)
for i,w in enumerate(words):
    for a,b in zip(w,w[1:]): pairs[a,b]+=freq[i]; where[a,b].add(i)
heap=[(-n,p) for p,n in pairs.items()]; heapq.heapify(heap); merges=[]
while len(vocab)<V:
    n,p=heapq.heappop(heap)
    if pairs.get(p,0)!=-n:
        if pairs.get(p,0)>0: heapq.heappush(heap,(-pairs[p],p))
        continue
    new=len(vocab); vocab.append(vocab[p[0]]+vocab[p[1]]); merges.append(p); touched=set()
    for i in list(where[p]):
        w=words[i]; k=0; out=[]
        for a,b in zip(w,w[1:]): pairs[a,b]-=freq[i]; touched.add((a,b))
        while k<len(w):
            if k+1<len(w) and (w[k],w[k+1])==p: out.append(new); k+=2
            else: out.append(w[k]); k+=1
        words[i]=out
        for a,b in zip(out,out[1:]): pairs[a,b]+=freq[i]; where[a,b].add(i); touched.add((a,b))
    for q in touched:
        if pairs[q]>0: heapq.heappush(heap,(-pairs[q],q))
enc=dict(zip(cnt,words)); ids=[t for u in units for t in enc[u]]
struct.pack; open(D+'/ids.bin','wb').write(struct.pack('<%dH'%len(ids),*ids))
import json; json.dump({'vocab':vocab,'merges':merges},open(D+'/vocab.json','w'))
open(D+'/text.txt','w').write(text)
used=collections.Counter(ids); print(len(ids),'tokens',len(text)/len(ids),'letters each',len(text.split())/len(ids),'words each', sum(1 for i in range(V) if used[i]==0),'unused',file=sys.stderr)
