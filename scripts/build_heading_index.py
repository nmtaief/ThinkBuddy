"""Build heading/definition index dataset from a graph export.

Usage: python scripts/build_heading_index.py <graph-export-core-v12.json> [out.b64]
Deterministic, 0 AI tokens. Groups body chunks by book/chapter/subsection
heading, tags definition/formula/types/example/exercise kinds, records
printed-page ranges and salient keywords (named-law terms first).

Regenerate whenever the graph's printed pages change. The index built
from graph v6 kept pre-offset-fix pages, so general-concept citations
were wrong by several pages (Newton's third law p.89 instead of p.85).
"""
import json, re, gzip, base64, collections, pathlib
import sys
SRC=sys.argv[1] if len(sys.argv)>1 else 'graph-export-core-v12.json'
OUT=sys.argv[2] if len(sys.argv)>2 else 'core/chat/data/heading_index.json.gz.b64'
d=json.load(open(SRC))
def p(n,k):
    v=n['properties'].get(k,'')
    return '' if v is None else str(v)
STOP=set('the and for with from that this are was were has have had not but all can will one two এর এবং হয় হলো করা করে থেকে জন্য মধ্যে একটি এই সেই যে না ও বা কি কী তার তাদের আমরা তুমি আপনি আছে ছিল হবে করতে করলে হলে যার যারা কোন কোনো প্রতি দ্বারা অনুসারে ক্ষেত্রে বিষয় অংশ অধ্যায় পৃষ্ঠা চিত্র উদাহরণ প্রশ্ন উত্তর'.split())
DEF=re.compile(r'সংজ্ঞা|কাকে বলে|বলা হয়|বলে।|definition|is called|refers to|means',re.I)
TYPES=re.compile(r'প্রকারভেদ|প্রকার|types of|শ্রেণিবিভাগ|ভাগ করা',re.I)
FORM=re.compile(r'সূত্র|formula',re.I)
formula_chunks=set(p(n,'chunk_id') for n in d['nodes'] if n['type']=='Formula')
# Graph v8+ chunk text starts "[book p.N] page<spelled> page <words> ..."
# (alpha-safe page tokens for the audit tokenizer). Strip that prefix so
# page/class/number words never pollute keywords or kind detection.
_NUMWORDS=set('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand'.split())
def clean_text(text):
    text=re.sub(r'^\[[^\]]*\]\s*','',text)
    text=re.sub(r'^page[a-z]+\s+page\s+','',text)
    words=text.split(' ')
    while words and words[0].lower() in _NUMWORDS:
        words.pop(0)
    return ' '.join(words)
groups={}
for n in d['nodes']:
    if n['type']!='Chunk': continue
    if p(n,'is_front_matter')=='True' or p(n,'is_toc')=='True' or p(n,'is_answer_key')=='True': continue
    heading=p(n,'subsection_title').strip()
    if heading in ('None','nan'): heading=''
    chapter_title=p(n,'chapter_title_clean') or p(n,'chapter_title')
    if not heading: heading=chapter_title
    if len(heading)<2: continue
    key=(p(n,'book_key'),p(n,'effective_chapter') or p(n,'chapter_number'),heading)
    g=groups.get(key)
    try: page=int(float(p(n,'printed_page') or 0))
    except: page=0
    if g is None:
        _lang=p(n,'language').lower() or p(n,'medium').lower()
        if _lang not in ('bn','en'):
            _lang='en' if (re.search(r'(?:^|_)ev(?:_|$)',p(n,'book_key').lower())
                           or p(n,'subject') in ('english','english_grammar')) else 'bn'
        g={'b':p(n,'book_name'),'bk':p(n,'book_key'),'lang':_lang,'c':int(p(n,'class_level') or 0),'s':p(n,'subject'),
           'ch':p(n,'effective_chapter') or p(n,'chapter_number'),'ct':chapter_title,'h':heading,
           'p':page,'pe':page,'k':set(),'cid':p(n,'chunk_id'),'_tok':collections.Counter(),'_n':0,'_named':[]}
        groups[key]=g
    g['_n']+=1
    if page:
        g['p']=min(g['p'] or page,page); g['pe']=max(g['pe'],page)
    text=clean_text(p(n,'text'))
    if DEF.search(text): g['k'].add('definition')
    if TYPES.search(text): g['k'].add('types')
    if FORM.search(text) or p(n,'chunk_id') in formula_chunks: g['k'].add('formula')
    if p(n,'content_type')=='worked_example': g['k'].add('example')
    if p(n,'content_type')=='exercise_question': g['k'].add('exercise')
    # salient terms: words before সূত্র/সংজ্ঞা/নিয়ম/উপপাদ্য + English words + frequent long tokens
    for m in re.finditer(r'([\u0980-\u09ff]{3,20}(?:\s+[\u0980-\u09ff]{3,20})?)\s*(?:সূত্র|সংজ্ঞা|নিয়ম|উপপাদ্য|প্রকার)',text):
        for w in m.group(1).split():
            g['_tok'][w]+=20
            if w not in g['_named']: g['_named'].append(w)
    for w in re.findall(r'[A-Za-z]{4,}',text):
        g['_tok'][w.lower()]+=2
    for w in re.findall(r'[\u0980-\u09ff]{4,}',text):
        if w not in STOP: g['_tok'][w]+=1
entries=[]
for g in groups.values():
    kw=list(dict.fromkeys(g['_named']+[w for w,c in g['_tok'].most_common(60) if w not in STOP]))[:18]
    entries.append({'b':g['b'],'bk':g['bk'],'lang':g['lang'],'c':g['c'],'s':g['s'],'ch':g['ch'],'ct':g['ct'],'h':g['h'],
                    'p':g['p'],'pe':g['pe'],'k':sorted(g['k']),'kw':kw,'cid':g['cid'],'n':g['_n']})
entries.sort(key=lambda e:(e['c'],e['s'],e['bk'],str(e['ch']),e['p']))
meta={'version':4,'source':pathlib.Path(SRC).stem,'entries':len(entries),
 'by_language':dict(sorted(collections.Counter(e['lang'] for e in entries).items())),
 'books':len(set(e['bk'] for e in entries)),
 'by_class':dict(sorted(collections.Counter(str(e['c']) for e in entries).items())),
 'by_subject':dict(sorted(collections.Counter(e['s'] for e in entries).items())),
 'kinds':dict(sorted(collections.Counter(k for e in entries for k in e['k']).items()))}
payload=json.dumps({'meta':meta,'entries':entries},ensure_ascii=False,separators=(',',':')).encode()
pathlib.Path(OUT).parent.mkdir(parents=True,exist_ok=True)
pathlib.Path(OUT).write_text(base64.b64encode(gzip.compress(payload,9)).decode())
print(json.dumps(meta,ensure_ascii=False,indent=1))
print('raw',len(payload),'b64',pathlib.Path(OUT).stat().st_size)
for e in entries:
    if 'কুলম্ব' in e['kw'] or 'coulomb' in e['kw']:
        print(e)
