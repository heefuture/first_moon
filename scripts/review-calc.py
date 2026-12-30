"""Offline arithmetic for reviewed inputs. Never read candidate values or change sign-offs."""
import csv
import json
import re
import sys
from decimal import Decimal
from pathlib import Path

FIELDS = ['能量 kcal','蛋白质 g','脂肪 g','碳水化合物 g','膳食纤维 g','钠 mg','钙 mg','铁 mg']


def table(folder, name, line=False):
    result = {}
    with (folder/name).open(encoding='utf-8-sig', newline='') as f:
        reader = csv.DictReader(f)
        if not reader.fieldnames or len(set(reader.fieldnames)) != len(reader.fieldnames):
            raise ValueError('表头缺失或重复')
        for row in reader:
            key = (row['编号'], row['行'] if line else '')
            if key in result or None in row or None in row.values():
                raise ValueError('重复行或列数错误')
            result[key] = row
    return result


def require(row, *fields):
    for field in fields:
        value = row[field].strip()
        if not value or value in ('-', '无', '未知', '不详', '未核实') or value.startswith(('待','演练专用')):
            raise ValueError('待补 '+field)


def number(row, field, factor=False, positive=False):
    raw = row[field].strip()
    if not re.fullmatch(r'\d{1,8}(\.\d{1,12})?', raw):
        raise ValueError('待核 '+field)
    x = Decimal(raw)
    if (positive and not x) or (factor and x > 1):
        raise ValueError('超出计算范围 '+field)
    return x


def calculate(portion, lines):
    require(portion,'试做批次','核算方法与版次','核算人编号')
    servings = number(portion, '份数', positive=True)
    if servings != int(servings) or not lines:
        raise ValueError('核对实测份数及用料')
    weight = number(portion, '成品净重g', positive=True)
    totals = dict.fromkeys(FIELDS, Decimal(0))
    for actual, ref in lines:
        if actual['试做批次'] != portion['试做批次'] or ref['试做批次'] != portion['试做批次']:
            raise ValueError('试做批次不一致')
        require(actual,'品牌或规格','生熟与去皮去骨','分摊及留存','配料与过敏原','核准成分版本和条目','适配凭据号','成分授权凭据号')
        require(ref,'系数依据')
        if ref['均分确认'] != '是':
            raise ValueError('未确认均分，需人工按实际分配核算')
        mode = ref['计量口径']
        if mode not in ('生重生表','熟重熟表','即食原样'):
            raise ValueError('核对计量口径')
        grams = number(actual,'实测可食克重',positive=True)
        allocation = number(ref,'分摊比例',factor=True)
        for field in FIELDS:
            amount = number(ref,'每100克'+field)
            retention = number(ref,'保留系数'+field,factor=True)
            if mode != '生重生表' and retention != 1:
                raise ValueError('熟制或即食条目不可重复扣损')
            totals[field] += grams / 100 * amount * retention * allocation
    return [v / base for base in (servings, weight/100) for v in totals.values()]


def run(folder):
    data = json.loads((folder/'report.json').read_text(encoding='utf-8'))
    if data['sample']:
        raise ValueError('内置样例不能用于工作库核算')
    portions = table(folder,'04-营养复核.csv')
    amounts = table(folder,'02-用料实测.csv',True)
    refs = table(folder,'07-核算输入.csv',True)
    expected = {(r['id'],str(l['line'])) for r in data['rows'] for l in r['lines']}
    if set(portions) != {(r['id'],'') for r in data['rows']} or set(amounts) != expected or set(refs) != expected:
        raise ValueError('编号或用料行不完整')
    header = ['目录','编号','试做批次','状态']+[p+k for p in ('每份','每100克成品') for k in FIELDS]
    output = []
    computed = 0
    for r in data['rows']:
        rid = r['id']
        p = portions[rid,'']
        if not re.fullmatch(r'[a-z0-9-]+',rid) or not re.fullmatch(r'menu-r\d+',data['release']):
            raise ValueError('编号异常')
        lines = []
        for l in r['lines']:
            key = rid,str(l['line'])
            a,b = amounts[key],refs[key]
            if (a['食材'] != l['name'] or b['食材'] != l['name'] or a['原量'] != l['amount']
                    or a['食材编号'] != l['foodId'] or a['食材版次'] != str(l['version'])):
                raise ValueError('用料与快照不符')
            for row in (p,a,b):
                if (row['目录'],row['菜名'],row['下发修订'],row['对应工作稿版次']) != (
                        data['release'],r['title'],str(r['revision']),str(r['draft'])):
                    raise ValueError('版本或菜名不一致')
            lines.append((a,b))
        try:
            if not r['draft']:
                raise ValueError('稿件未关联')
            values = calculate(p,lines)
            status = '计算草稿，须人工复算'
            computed += 1
        except ValueError as e:
            values = ['']*(len(FIELDS)*2)
            status = str(e)
        batch = p['试做批次']
        if re.match(r'^[\s\u200b]*[=+\-@＝＋－＠]',batch):
            batch = "'"+batch
        output.append([data['release'],rid,batch,status,*values])
    from tempfile import NamedTemporaryFile
    with NamedTemporaryFile('w',encoding='utf-8-sig',newline='',dir=folder,
                            prefix='08-核算草稿-',suffix='.csv',delete=False) as f:
        w=csv.writer(f, quoting=csv.QUOTE_ALL)
        w.writerows([header,*output])
        print(f.name, '已计算', computed, '待补或需人工处理',len(output)-computed)


if __name__ == '__main__':
    if len(sys.argv)!=2:
        raise SystemExit('请指定本机双复核目录')
    run(Path(sys.argv[1]))
