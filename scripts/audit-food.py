"""Match candidate references against one pinned USDA Foundation Foods download.
Usage: python scripts/audit-food.py <official ZIP> <new or empty export directory>
The result is for internal review only. No data is promoted to the product.
"""
from pathlib import Path
from collections import Counter
from zipfile import ZipFile
import csv
import hashlib
import json
import re
import sys

SOURCE_URL = 'https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_foundation_food_json_2026-10-29.zip'
DIGEST = 'dd414cc9f1a132626bad354ef6655972c78b44aff14f16114dc899708663c579'
ROOT = Path(__file__).resolve().parents[1]
# Candidate pointers, never automatic substitutions. 0 means intentionally unmapped.
PICKS = {
    '鸡蛋':(748967,'核实全蛋规格、去壳净重与生熟状态，不能直接按美国大号蛋折算'),
    '番茄':(1999634,'Roma 品种，需核实本地品种与含水量'),
    '西兰花':(747447,'核对生鲜、梗和花球的可食比例'),
    '胡萝卜':(2258586,'成熟生胡萝卜，排除冷冻和嫩胡萝卜差异'),
    '西葫芦':(2685568,'核实带皮、绿色、生鲜的口径'),
    '菠菜':(1999633,'核实成熟叶和焯水处理'),
    '小白菜':(2685572,'核实具体品种与去根处理，勿替换成大白菜'),
    '鲜香菇':(1999628,'确认鲜品，核对去柄与熟制'),
    '南瓜':(2727578,'特定南瓜品种、去皮去籽，核对本地用料'),
    '红薯':(2346404,'仅橙肉去皮生红薯候选'),
    '土豆':(2346401,'限 Russet 去皮生土豆候选，需核实品种'),
    '甜椒':(2258590,'仅红色生甜椒候选，需核实颜色与可食部'),
    '玉米 粒':(2710826,'核实鲜甜玉米粒，排除糯玉米或罐头'),
    '苹果':(1750340,'富士带皮生果，去皮或熟制要另核'),
    '香蕉':(1105314,'核对成熟度、去皮和烹调处理'),
    '梨':(2710836,'Anjou 带皮梨与国产梨品种差异较大'),
    '小米':(2512379,'查明粟种类、脱壳程度，不能直接替代国产小米'),
    '盐':(746775,'加碘食盐样本，使用实际产品钠与碘标注'),
    '菜籽油':(748278,'只对应 canola，核实油品类别及毫升转克'),
    '原味酸奶':(2259793,'全脂原味候选，逐品牌核实配料、糖和乳过敏原'),
    '瘦牛肉末':(2514743,'仅可比较生肉末，核实肥瘦比与来源'),
    '瘦猪肉末':(2514745,'普通生猪肉末未证明符合瘦肉规格'),
    '水':(0,'记录实称投入与蒸发，核算出成'),
    '汤底用水':(0,'记录汤汁成品量与实际分摊，确认是否另加汤料'),
    '北豆腐':(0,'查国内条目或厂商，核对大豆、凝固剂与含水量'),
    '熟米饭':(0,'需实测米水比与出成或已匹配熟饭条目，不套用生米'),
    '小麦挂面':(0,'核对具体包装的钠、小麦、鸡蛋及复合配料'),
    '鲜米粉':(0,'查本地湿制品规格和配料表，不套用干粉'),
    '熟鸡肉':(0,'查熟制方法、带皮和部位，不直接用生鸡肉'),
    '熟鸡胸肉':(0,'需同部位熟制状态和实测出成'),
    '猪肉':(0,'待细分部位与肥瘦比'),
    '牛肉':(0,'待细分部位与肥瘦比'),
    '冬瓜':(0,'查国内冬瓜条目，不套用英文 winter squash'),
    '小麦 馒头':(0,'查实物净重与配料表，不能用面粉或面包代替')
}

# Keep the original 50-recipe audit reproducible. The extra names are
# comparison leads only. A close English translation is not an equivalence.
EXTRA = {
    '山药':(0,'区分品种及去皮可食部，查国内对应条目'),
    '燕麦片':(2346396,'仅传统全粒压片，核对速溶、加糖及复合配料'),
    '鲈鱼肉':(0,'核对鱼种、去骨净重，不能以智利海鲈替代'),
    '鳕鱼肉':(2684444,'仅大西洋野生生鳕鱼，先核对鱼种、冰衣及解冻净重'),
    '虾仁':(2684443,'养殖生虾候选，核对去壳、冰衣、保水剂和钠'),
    '油麦菜':(0,'核对本地品种，不直接套用罗马生菜'),
    '菜心':(0,'核对品种及去梗比例，不套用小白菜'),
    '蒜':(1104647,'仅生蒜，实测去皮用量'),
    '玉米面':(0,'核对脱胚及粗细度，不能用鲜玉米粒代替'),
    '小麦馒头片':(0,'需成品配料、实称净重与含水量'),
    '全麦粉':(790085,'未强化全麦粉候选，核对配料及强化情况'),
    '荞麦面':(0,'查荞麦、小麦比例、钠及其他配料'),
    '牛奶':(746782,'仅强化维生素D的全脂奶候选，核对包装与实际质量'),
    '鲜豌豆':(0,'需鲜品条目，不能用加盐罐头代替'),
    '红扁豆':(0,'核对品种和干湿状态，普通扁豆未区分品种'),
    '紫薯':(0,'核对本地品种，不能套用橙肉红薯'),
    '芋头':(0,'核对品种及去皮状态，查对应条目'),
    '鸡胸肉':(2646170,'仅去骨去皮生鸡胸肉，核对加工状态'),
    '平菇':(1999627,'核对鲜品、菌种及去柄比例'),
    '口蘑':(1999629,'仅白色双孢蘑菇候选，先确认实际菌种'),
    '生菜':(2346391,'仅绿叶生菜候选，确认品种及生熟'),
    '娃娃菜':(0,'去梗大白菜叶不等同整棵娃娃菜'),
    '空心菜':(0,'查国内条目，记录茎叶比例'),
    '包菜':(2346407,'仅绿色生卷心菜，核查品种和去芯'),
    '白萝卜':(0,'查白萝卜条目，不能套用红皮小萝卜'),
    '莲藕':(0,'查对应品种、去皮状态及可食部'),
    '杏鲍菇':(2003599,'核对鲜品及去柄损耗'),
    '丝瓜':(0,'查品种和去皮可食部'),
    '黄瓜':(2346406,'仅带皮生黄瓜，去皮时需重核'),
    '毛豆':(0,'核对鲜或冻、生熟、去壳，不能套用已制备冻豆')
}

def verified_index(source):
    if source.stat().st_size > 2000000 or hashlib.sha256(source.read_bytes()).hexdigest() != DIGEST:
        raise ValueError('文件与已核版次不匹配。升级时先复核数据源及食材对应关系。')
    with ZipFile(source) as archive:
        info = archive.getinfo('FoodData_Central_foundation_food_json_2026-10-29.json')
        if info.file_size > 20000000:
            raise ValueError('文件超出预期')
        foods = json.loads(archive.read(info))['FoundationFoods']
    index = {food['fdcId']:food for food in foods}
    if len(index) != len(foods):
        raise ValueError('FDC ID 重复')
    return index

def references(source):
    index = verified_index(source)
    fields = {2047:'kcal',1003:'g',1004:'g',1005:'g',1079:'g',1093:'mg',1087:'mg',1089:'mg'}
    results = {}
    for label, (fid, note) in {**PICKS, **EXTRA}.items():
        food = index[fid] if fid else {}
        values = {}
        for line in food.get('foodNutrients', []):
            n = line['nutrient']
            key = n['id']
            if key not in fields:
                continue
            if key in values or n['unitName'].lower() != fields[key]:
                raise ValueError('重复成分或单位不匹配')
            # Keep missing, qualified and zero-valued entries unresolved.
            amount = line.get('amount')
            values[key] = amount if amount and amount > 0 and not line.get('footnote') else None
        results[label.replace(' ', '')] = dict(id=fid or None, action=note,
            description=food.get('description',''), per100g=values, approvedForNutrition=False)
    return dict(digest=DIGEST, source=SOURCE_URL, total=len(index), foods=results)

def audit(source, out):
    index = verified_index(source)
    with (ROOT/'docs/examples/试做与来源登记.csv').open(encoding='utf-8-sig', newline='') as src:
        rows = list(csv.DictReader(src))
    counts = Counter(re.sub(r'\s*\d+(\.\d+)?\s*(克|个|毫升)$','',row['原用量（待确认）']) for row in rows)
    if set(counts) != set(PICKS):
        raise ValueError('原料词发生变化，先更新审核范围')
    data = []
    samples = []
    for name, n in counts.items():
        fid, note = PICKS[name]
        food = index[fid] if fid else None
        kind = '待复核候选' if food else '用水计量' if name.endswith('水') else '需国内或实物依据'
        data.append([name,n,kind,fid or '',food['description'] if food else '',note,'否'])
        if food:
            samples.append({'input':name,'fdcId':fid,'description':food['description'],
                            'published':food['publicationDate'],'nutrientRows':len(food['foodNutrients']),
                            'link':'https://fdc.nal.usda.gov/food-details/'+str(fid)+'/nutrients',
                            'approvedForNutrition':False})
    if any(str(x).startswith(('=','-','+','@','\t','\r')) for row in data for x in row):
        raise ValueError('请检查导出单元格格式')
    out.mkdir(parents=True,exist_ok=True)
    dest=out/'食材候选映射.csv'
    evidence=out/'FDC核对样本.json'
    if dest.exists() or evidence.exists():
        raise FileExistsError('请选择新输出目录，保留上次审核记录')
    with dest.open('x',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f,quoting=csv.QUOTE_ALL)
        w.writerow(['原用料名称','出现行数','处理状态','候选FDC_ID','USDA原始描述','还需核对','允许用于营养核算'])
        w.writerows(data)
    summary={'provider':'USDA FoodData Central','source':SOURCE_URL,'sha256':DIGEST,
             'terms':'https://fdc.nal.usda.gov/api-guide/','license':'CC0-1.0',
             'datasetRows':len(index),'ingredientRows':len(rows),'candidates':samples}
    with evidence.open('x',encoding='utf-8') as f:
        json.dump(summary,f,ensure_ascii=False,indent=2)
        f.write('\n')
    print(len(index),'FDC records /',len(rows),'ingredient lines /',len(data),'distinct ingredient labels')
    print(Counter(x[2] for x in data), Counter(x[2] for x in data for _ in range(x[1])))

if __name__ == '__main__':
    if len(sys.argv)!=3:
        raise SystemExit(__doc__)
    if sys.argv[1]=='--references':
        print(json.dumps(references(Path(sys.argv[2])), allow_nan=False))
    else:
        audit(Path(sys.argv[1]),Path(sys.argv[2]))
