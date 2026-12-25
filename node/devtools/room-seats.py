# Which seats of the live demo a room should give out (node/src/real/rooms.ts, SPOKEN). Asks the live floor 48 questions the way
# rooms ask them, for made-up groups, and picks one seat after the other that adds the most words. The first half of the answers
# picks, the second half judges, and the other way round.      python3 -I devtools/room-seats.py
import json,urllib.request,collections,re,random
from concurrent.futures import ThreadPoolExecutor
names=[['Mina','Theo'],['Sam'],['Kim','Lee','Park'],['Zoe','Max','Ivy','Leo'],['Omar','Priya'],['Jo','Al','Bea','Cat','Dan','Eve']]
qs=["Give our group chat a name and say why.","Which one of us would survive a zombie attack?","What should we eat for dinner?","Explain what a mixture of experts model is.","Write a short toast for our friend's birthday.","Plan a weekend in Lisbon for us.","What is the best movie to watch together?","Roast every one of us.","Why is the sky blue?","Should we buy or sell when everybody is scared?","Tell us a bedtime story in four sentences.","What does open source mean?","Settle this: is a hot dog a sandwich?","Give us three ideas for a startup.","Wer von uns kocht am besten?","How do I center a div?","What would our reality show be called?","Write a haiku about Monday mornings.","Who is most likely to become famous?","Is it rude to leave a message on read?","What is GLM-5.2?","Give us a workout for ten minutes.","Name a cat, a dog and a goldfish.","What should we do about the dishes?"]
def lead(n): return f"You are a witty friend in a group chat with {', '.join(n[:-1])+' and '+n[-1] if len(n)>1 else n[0]}. Answer everybody in two to four short sentences."
def ask(j):
    i,q=j; r=urllib.request.Request('https://quorum-floor.onrender.com/v1/chat',data=json.dumps({'messages':[{'role':'system','content':lead(names[i%len(names)])},{'role':'user','content':q}],'maxTokens':160,'seed':f'm{i}'}).encode(),headers={'content-type':'application/json','user-agent':'quorum-check'}); t=[]
    for l in urllib.request.urlopen(r,timeout=100):
        if l.startswith(b'data: '):
            d=json.loads(l[6:])
            if 'e' in d and 'i' in d: t.append((d['text'],[a*64+e for a,x in enumerate(d['e']) for e in x]))
    return q,t
jobs = [(i, q) for i, q in enumerate(qs + qs)]
with ThreadPoolExecutor(24) as p: got = list(p.map(ask, jobs))
def words(a):
    out=[]; gap=True
    for t,S in a:
        for p in re.findall(r'\s+|\S+',t):
            if not p.strip(): gap=True; continue
            if gap or not out: out.append(set())
            gap=False; out[-1]|=set(S)
    return out
W=[words(t) for _,t in got if t]
def greedy(ws,k):
    # a word already reached still counts a little, so that everybody has something to do
    n=collections.Counter(); order=[]; hit=[[0]*len(a) for a in ws]
    for _ in range(k):
        n.clear()
        for a,h in zip(ws,hit):
            for w,c in zip(a,h):
                for s in w: n[s]+=0.35**c/len(a)
        for s in order: n.pop(s,None)
        b=max(n,key=lambda s:(n[s],-s)); order.append(b)
        for a,h in zip(ws,hit):
            for i,w in enumerate(a): h[i]+=b in w
    return order
def share(L,ws): return [round(sum(sum(bool(w&set(L[:k])) for w in a)/len(a) for a in ws)/len(ws),3) for k in (1,2,3,4,5,6,8,12)]
def split(L,ws,k):
    # words each of k people gets by the rule of the fewest, over a conversation of 3 answers; the smallest part
    low=[]
    for i in range(0,len(ws)-2,3):
        n=[0]*k; tot=0
        for a in ws[i:i+3]:
            for w in a:
                tot+=1; who=[j for j in range(k) if L[j] in w]
                if who: j=min(who,key=lambda j:n[j]); n[j]+=1
        low.append(min(n)/tot)
    return round(sum(low)/len(low),3),round(min(low),3)
for a,b in ((W[::2],W[1::2]),(W[1::2],W[::2])):
    L=greedy(a,30); print('held out',share(L,b),'smallest part of 2,3,4:',[split(L,b,k) for k in (2,3,4)])
allw=greedy(W,48); print(len(W),'answers',sum(map(len,W)),'words'); print(allw); print('all',share(allw,W),[split(allw,W,k) for k in (2,3,4)])
