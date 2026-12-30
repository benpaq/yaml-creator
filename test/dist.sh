# Builds dist/site with the local data and, for the tests only, made-up cover numbers on two games in three.
node tools/build.mjs && rm -f dist/site/fonts/*.woff && cp -r site/data dist/site/ && python3 - <<'P'
import json
p='dist/site/data/catalog.json'; d=json.load(open(p))
for i,g in enumerate(d['games']):
    if i%3: g['c']='co%04d'%i
json.dump(d,open(p,'w'))
P
