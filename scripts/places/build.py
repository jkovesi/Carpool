import json, sys
sys.path.insert(0, __import__('os').path.dirname(__file__))
from exonyms import EXONYMS, COUNTRY_HU, NEIGHBORS

hu_postal = json.load(open('node_modules/hungarian-postal-codes/lib/postal-codes.json', encoding='utf-8'))
cities = json.load(open('cities_eu.json', encoding='utf-8'))  # [id,name,cc,fcode,pop]

# --- Magyarország: minden település az irányítószám-jegyzékből
codes_by_name = {}
for code, names in hu_postal.items():
    for n in names:
        codes_by_name.setdefault(n.strip(), set()).add(code)
hu_pop = {}
for cid, name, cc, fc, pop in cities:
    if cc == 'HU' and fc != 'PPLX':
        hu_pop[name] = max(hu_pop.get(name, 0), pop or 0)

rows = []
for i, name in enumerate(sorted(codes_by_name)):
    codes = sorted(codes_by_name[name])
    rows.append([100000000 + i, name, None, 'HU', codes, hu_pop.get(name, 0), None])

# --- Európa többi része
best = {}
for cid, name, cc, fc, pop in cities:
    if cc == 'HU' or fc == 'PPLX':
        continue
    key = (cc, name)
    in_ex = key in EXONYMS
    pop = pop or 0
    if cc in NEIGHBORS:
        ok = pop >= 1000 or fc == 'PPLC' or in_ex
    else:
        ok = pop >= 15000 or fc == 'PPLC' or in_ex
    if not ok:
        continue
    if in_ex:  # azonos nevű településeknél a legnépesebbet vesszük
        if key in best and best[key][4] >= pop:
            continue
        best[key] = (cid, name, cc, fc, pop)
    else:
        best[(cc, name, cid)] = (cid, name, cc, fc, pop)

for v in best.values():
    cid, gname, cc, fc, pop = v
    hu_name, local = EXONYMS.get((cc, gname), (None, None))
    disp = hu_name or gname
    if local is None and disp != gname:
        local = gname
    alt = gname if gname not in (disp, local) else None
    rows.append([cid, disp, local if local != disp else None, cc, [], pop, alt])

assert len({r[0] for r in rows}) == len(rows)
out = {
    'version': 1,
    'generated': '2026-11-30',
    'sources': {
        'HU': 'hungarian-postal-codes (CC0-1.0) — magyar települések és irányítószámok',
        'EU': 'GeoNames (CC BY 4.0) via all-the-cities (MIT) — népesség, nem magyar települések',
        'exonyms': 'kézzel összeállított magyar névváltozatok (Telekocsi)',
    },
    'countries': COUNTRY_HU,
    'columns': ['id', 'name', 'local_name', 'country_code', 'postal_codes', 'population', 'alt_name'],
    'rows': rows,
}
dst = sys.argv[1]
json.dump(out, open(dst, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
hu = sum(1 for r in rows if r[3] == 'HU')
print('rows', len(rows), 'HU', hu, 'foreign', len(rows) - hu)
