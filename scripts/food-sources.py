"""Check reference candidates only. No automatic recipe calculations or permission decisions."""
import csv
import hashlib
import io
import json
import sys
import zipfile
from pathlib import Path

# TFDA, 衛生福利部食品藥物管理署 2026 食品營養成分資料集 8543, 2026-10-05 snapshot.
# Open Government Data License v1.0 (https://data.gov.tw/license), attribution required.
# S = USDA FoodData Central SR Legacy, April 2018, CC0. These IDs locate samples,
# not authorizations or proof that a local product has the same composition.
SOURCES = {
    'S': ('FoodData_Central_sr_legacy_food_csv_2018-04.zip',
          'b80817294b8850530aaedf2e515c02593b1824f763a0ff356e5c2081643e6fd0',
          'https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip'),
    'T': ('TFDA-8543.zip','9aeb0cdbefad3f82be9b4089f044c8d0bc087a6b7453ba96832d126ff6ea3aa1',
          'https://data.fda.gov.tw/data/opendata/export/20/csv')
}
PICKS = {
    '北豆腐': ('T','R4700902','核包装','板豆腐对照。核对黄豆比例、凝固剂、含水量、钙与钠'),
    '熟米饭': ('T','A0550601','核试做','样本米水比为 1 比 1.1。核米种、实际投水和出成，不能把熟重套入生表'),
    '山药': ('T','B0100205','核规格','限中国长品、生鲜去皮，铁棍等品种另核'),
    '鲜米粉': ('T','R1100301','排除','细米粉含玉米淀粉，未证实是同一湿制品。取实物配方、含水量和每百克标签'),
    '小麦挂面': ('T','R2000101','核包装','仅对照干面条，核对面粉、淀粉、蛋、盐和钠，实称干面'),
    '冬瓜': ('S','170069','核规格','生冬瓜，核实去皮去瓤净重与汤汁分配'),
    '鲈鱼肉': ('T','J0405801','核规格','仅大口黑鲈去皮去骨生肉，花鲈或其他鱼种不得混用'),
    '熟鸡胸肉': ('S','171478','核试做','限炖熟鸡胸净肉，核对去皮、沥汁、调味及熟重'),
    '猪肉': ('S','168249','核规格','限生猪里脊可分离瘦肉，先定部位和修脂标准'),
    '菜心': ('T','E3201001','排除','油菜心未证明等同广东菜心。先核品种、茎叶比，再取匹配的授权条目或检测单'),
    '牛肉': ('S','171757','核规格','限牛后腿上部指定去脂生瘦肉，碎肉及其他部位另核'),
    '熟鸡肉': ('S','171451','核试做','限炖熟混合鸡净肉，核部位配比、去皮及调味，不与鸡胸互换'),
    '娃娃菜': ('T','E3300201','核规格','样品俗名娃娃菜，核实品种、菜芯及去根比例'),
    '玉米面': ('S','169697','核规格','仅黄色全谷玉米面，脱胚、强化或淀粉另核'),
    '白萝卜': ('S','168451','核规格','东方萝卜生品，确认白皮白肉、去皮及可食部'),
    '毛豆': ('T','H1100101','核规格','仅生鲜去荚豆仁，冻品和熟品另核，核对大豆'),
    '丝瓜': ('S','168414','核规格','核丝瓜品种及去皮生重'),
    '紫薯': ('T','B0400301','核规格','俗名紫心甘薯，限芋心种，生鲜去皮，不能按紫山药计'),
    '红扁豆': ('S','174284','核规格','限粉红或红色小扁豆生品，确认干重和去壳状态，勿混用其他豆类'),
    '空心菜': ('S','169301','核规格','蕹菜生品，核茎叶比、择净及焯水损耗'),
    '莲藕': ('S','169250','核规格','生藕，核品种、去皮去节损耗'),
    '荞麦面': ('T','R2001501','核包装','干面样本含小麦等配料，核实荞麦占比、盐及过敏原，不能推定无麸质'),
    '鲜豌豆': ('S','170419','核规格','核鲜青豌豆去荚净重，不能套用罐头或干豆'),
    '小麦馒头': ('T','R2400201','核包装','白馒头对照，核小麦粉和辅料，按个实称成品净重'),
    '小麦馒头片': ('T','R2400201','核试做','仅未煎白馒头切片。确认同一配方，另记吸油与失水'),
    '油麦菜': ('T','E5300104','核规格','俗名油麦菜，限对应不结球莴苣，去根生重'),
    '芋头': ('S','169308','核规格','仅生芋球茎去皮，熟制或芋梗另核')
}
UNITS = ['kcal','g','g','g','g','mg','mg','mg']
FIELDS = {'S':['1008','1003','1004','1005','1079','1093','1087','1089'],
          'T':['熱量','粗蛋白','粗脂肪','總碳水化合物','膳食纖維','鈉','鈣','鐵']}


def records(z, name):
    with z.open(name) as f:
        yield from csv.DictReader(io.TextIOWrapper(f,encoding='utf-8-sig',newline=''))


def scan(z, tag):
    wanted={k for t,k,_,_ in PICKS.values() if t==tag}
    fields=FIELDS[tag]
    rows={}
    def take(key, label, field, unit, value):
        item=rows.setdefault(key,dict(label=label,values=[None]*8,seen=set()))
        index=fields.index(field)
        if field in item['seen'] or item['label']!=label or UNITS[index]!=unit.lower():
            raise ValueError('duplicate or inconsistent source fields')
        item['seen'].add(field)
        if value and float(value)>0:
            item['values'][index]=float(value)
    if tag=='S':
        base=SOURCES['S'][0][:-4]+'/'
        meta={r['fdc_id']:r['description'] for r in records(z,base+'food.csv')}
        units={r['id']:r['unit_name'] for r in records(z,base+'nutrient.csv')}
        for r in records(z,base+'food_nutrient.csv'):
            key,field=r['fdc_id'],r['nutrient_id']
            if key in wanted and field in fields:
                take(key,meta[key],field,units[field],r['amount'] if not r['footnote'] else '')
    else:
        meta=set()
        for r in records(z,'20_2.csv'):
            key,field=r['整合編號'],r['分析項']
            meta.add(key)
            if key in wanted and field in fields:
                take(key,r['樣品名稱'],field,r['含量單位'],r['每100克含量'])
    if set(rows)!=wanted:
        raise ValueError('source sample missing')
    for entry in rows.values():
        del entry['seen']
    return len(meta),rows


def audit(folder):
    indexes={}
    sources={}
    for tag,(name,digest,url) in SOURCES.items():
        f=folder/name
        sources[tag]=dict(url=url,digest=digest,checked=False)
        if not f.is_file():
            continue
        if f.is_symlink() or f.stat().st_size>8000000:
            raise ValueError('unexpected evidence file')
        data=f.read_bytes()
        if hashlib.sha256(data).hexdigest()!=digest:
            raise ValueError('source version changed, review again')
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            count,indexes[tag]=scan(z,tag)
        sources[tag].update(checked=True,count=count)
    foods={}
    for name,(tag,key,action,note) in PICKS.items():
        ref=indexes.get(tag,{}).get(key)
        usable=bool(ref and action!='排除')
        foods[name]=dict(source=tag,key=key,action=action,note=note,checked=bool(ref),
                         label=ref['label'] if ref else '',candidate=usable,
                         values=ref['values'] if usable else [None]*8,approvedForNutrition=False)
    return dict(sources=sources,foods=foods)


if __name__=='__main__':
    print(json.dumps(audit(Path(__file__).resolve().parents[1]/'docs/evidence'), allow_nan=False))
