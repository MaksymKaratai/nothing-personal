"""Run with python3 check.py Nothing-Personal-design-pack.zip (assertions enabled)."""
import sys,json,zipfile,itertools,xml.etree.ElementTree as ET
assert __debug__
z=zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None
def read(path): return z.read('Nothing-Personal-design/'+path)
b,c,d,p,e=[json.loads(read('data/'+k+'.json')) for k in ['board','config','districts','permits','events']]
art={k.split('/art/')[1]:ET.fromstring(z.read(k)) for k in z.namelist() if k.endswith('.svg')}
def label(k):return ' '.join(' '.join(art[k+'.svg'].itertext()).split())
assert len(art)==95 and len(b)==c['tiles']==30 and len(p)==22 and len(d)==6
assert [x['index'] for x in b]==list(range(30))
assert all(x['name'] in label('board') for x in b)
assert len({x['id'] for x in p})==sum('permit' in x for x in b)==22
for x in p:
 t=b[x['tile']]
 assert (t['permit'],t['type'],t['name'])==(x['id'],x['kind'],x['name'])
 a=label('permits/'+x['id'])
 assert x['name'] in a and str(x['price'])+' cr' in a and str(x['creditValue'])+' cr' in a
 if x['kind']=='business':
  assert x['baseRent']==x['stageRent'][0] and len(x['stageRent'])==4
  assert all(str(v)+' cr' in a for v in x['stageRent']+[x['upgradeCost']])
  assert any(g['id']==x['district'] and t['index'] in g['tiles'] and t['color']==g['color'] for g in d)
assert sorted(i for g in d for i in g['tiles'])==[t['index'] for t in b if t['type']=='business']
assert len(e)==len({x['id'] for x in e})==20
for deck in ['city','market']:assert sum(x['deck']==deck for x in e)==10
for x in e:
 a=label('events/'+x['id'])
 assert x['title'] in a and x['text'] in a,x
print('Integrity, inventory, references and label checks passed')

assert c['title']=='Nothing Personal' and c['movement']==dict(count=1,sides=20)
assert len({read('art/icons/'+x['id']+'.svg') for x in p})==22
assert [label('die-'+str(n)) for n in range(1,21)]==list(map(str,range(1,21)))
for t in b:
 group=art['board.svg'].find(".//*[@id='tile-%d']"%t['index'])
 assert group is not None and t['name'] in ''.join(group.itertext())
 if 'permit' in t:
  x=next(x for x in p if x['id']==t['permit'])
  assert str(x['price'])+' cr' in ''.join(group.itertext())
for i in range(30):
 for n in range(1,21):
  path=[(i+j)%30 for j in range(1,n+1)]
  assert (path.count(0),path[-1])==divmod(i+n,30)
print('22 icons, 30 tile groups, 20 result faces and 600 movement reference cases passed')
