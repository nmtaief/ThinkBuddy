import json, re, collections
B2A=str.maketrans('০১২৩৪৫৬৭৮৯','0123456789')
def asc(s): return str(s).translate(B2A)
d=json.load(open('/home/hatch/workspace/graph-export-core-v6.json'))
chunks=[n['properties'] for n in d['nodes'] if n['type']=='Chunk']
MATH={'class6_math':(6,'math',8)  # current NCTB book: 8 chapters, no 9-12,'class7_math':(7,'math',11),'class8_math':(8,'math',11),'class9_math':(9,'math',17),'class9_higher_math':(9,'higher_math',14)}
EX_RE=re.compile(r'অনুশীলনী\s*[-–—]?\s*([০-৯0-9]+(?:\.[০-৯0-9]+)?)')  # hyphen heading e.g. অনুশীলনী-১
STOP_RE=re.compile(r'নমুনা প্রশ্ন|উত্তরমালা')
Q_RE=re.compile(r'(?m)(?:^|\s)([০-৯0-9]{1,2})\s*[|।\.\)]\s+|(?:^|\s)(©|QF|>|S\.)\s*[|।\.]?\s+')
entries={}
for bk,(cls,subj,maxch) in MATH.items():
    cs=sorted([c for c in chunks if c.get('book_key')==bk and not c.get('is_answer_key')],key=lambda x:x.get('seq_index') or 0)
    seen=set(); uniq=[]
    for c in cs:
        key=(c.get('text') or '')[:300]
        if key in seen: continue
        seen.add(key); uniq.append(c)
    # concatenated text with chunk lookup by offset
    full=''; spans=[]
    for c in uniq:
        spans.append((len(full),c)); full+=(c.get('text') or '')+'\n'
    def chunk_at(off):
        cur=uniq[0]
        for s,c in spans:
            if s<=off: cur=c
            else: break
        return cur
    for m in EX_RE.finditer(full):
        label=asc(m.group(1)); chapter=int(label.split('.')[0])
        if chapter<1 or chapter>maxch: continue
        if 'উত্তরমালা' in full[max(0,m.start()-300):m.start()]: continue
        sec=full[m.end():m.end()+9000]
        stop=STOP_RE.search(sec)
        if stop: sec=sec[:stop.start()]
        nxt=EX_RE.search(sec)
        if nxt: sec=sec[:nxt.start()]
        marks=list(Q_RE.finditer(sec))
        accepted=[]; expected=1
        for mk in marks:
            raw=asc((mk.group(1) or '').strip())
            num=int(raw) if raw.isdigit() else None
            if num is not None and num!=expected:
                if num==8 and expected==4: pass
                elif num==expected+1 and expected>=2: expected=num  # one OCR-missed question
                else: continue
            accepted.append((expected,mk)); expected+=1
            if expected>70: break
        c=chunk_at(m.start())
        pm=re.search(r'([০-৯0-9]{1,3})\s*গণিত',full[m.start():m.start()+2000])
        page=int(asc(pm.group(1))) if pm else c.get('printed_page')
        for i,(qno,mk) in enumerate(accepted):
            end=accepted[i+1][1].start() if i+1<len(accepted) else len(sec)
            qtext=re.sub(r'\s+',' ',sec[mk.end():end]).strip()[:1000]
            if len(qtext)<10: continue
            key=(bk,label,qno); prev=entries.get(key)
            if prev and len(prev['t'])>=len(qtext): continue
            entries[key]={'c':cls,'s':subj,'b':bk,'ch':chapter,'ex':label,'q':qno,'p':page,'t':qtext,'cid':c.get('chunk_id'),'ct':c.get('chapter_title_clean') or c.get('chapter_title')}
print('entries',len(entries))
by=collections.Counter((e['b'],e['ch']) for e in entries.values())
for bk in MATH:
    chs=sorted(ch for (b,ch) in by if b==bk)
    print(bk,sum(by[(bk,ch)] for ch in chs),{ch:by[(bk,ch)] for ch in chs})
for key in [('class8_math','1',1),('class8_math','1',2),('class8_math','1',3),('class8_math','1',4),('class8_math','1',5),('class8_math','1',6),('class9_math','9.1',3),('class9_math','9',3),('class9_higher_math','1.1',1),('class6_math','1',3),('class7_math','1',3),('class9_math','2.1',1)]:
    e=entries.get(key); print(key, e['t'][:200] if e else None)
json.dump(list(entries.values()),open('/tmp/exercise_entries.json','w'),ensure_ascii=False)
