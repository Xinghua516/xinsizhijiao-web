# -*- coding: utf-8 -*-
"""把 ppt_text.json 提炼为前端知识库：
1) chapters：18章，每章含 code/title/sections(节标题)/concepts(核心概念)/digest(章节要点片段)
2) passages：可被 RAG 检索的原文片段（每条带 chapter/section/text）
3) graphNodes/graphLinks：知识图谱节点与关联
输出 knowledge.js（浏览器 window 全局）与 knowledge.json（备份）
"""
import json, re
from pathlib import Path

BASE = Path(__file__).resolve().parents[2]
SRC = BASE / 'data' / 'knowledge' / 'ppt_text.json'
OUT_JS = BASE / 'public' / 'assets' / 'knowledge.js'
OUT_JSON = BASE / 'data' / 'knowledge' / 'knowledge.json'

data = json.load(open(SRC, encoding='utf-8'))

# 章节代号与短名
def parse_title(title):
    m = re.match(r'(\d+)\.(.+)', title)
    if not m:
        return '00', title
    num = int(m.group(1))
    return ('%02d' % num), m.group(2).strip()

NOISE_PREFIX = ('习近平新时代中国特色社会主义思想概论', '教学课件', '教育部', '高等教育出版社', '全国高校')
# 判断是否为节标题：形如 一、二、三、... 或 1. 2. 或（一）（二）
SEC_RE = re.compile(r'^(?:[一二三四五六七八九十]+[、.]|[（(][一二三四五六七八九十\d]+[）)]|\d+[.、]\s*\S)')
def is_section(t):
    if len(t) > 42 or len(t) < 3:
        return False
    return bool(SEC_RE.match(t))

def clean_para(texts, minlen=28, maxlen=260):
    """把散碎文本合并成可读段落（PPT 文本块按视觉顺序，中文短句常被打散）"""
    buf = []
    out = []
    for t in texts:
        t = t.strip()
        if not t or any(t.startswith(p) for p in NOISE_PREFIX) or re.fullmatch(r'[\d\W]+', t):
            continue
        buf.append(t)
        joined = ''.join(buf)
        if len(joined) >= minlen:
            if len(joined) > maxlen:
                joined = joined[:maxlen]
            out.append(joined)
            buf = []
    if buf:
        joined = ''.join(buf)
        if len(joined) >= 12:
            out.append(joined[:maxlen])
    return out

# 核心概念词典（课程高频关键概念，用于在原文中标注与图谱连线）
CONCEPTS = [
    '习近平新时代中国特色社会主义思想','马克思主义中国化时代化','中国式现代化','新发展理念','高质量发展',
    '共同富裕','全过程人民民主','全面深化改革','全面依法治国','全面从严治党','社会主义文化强国',
    '社会主义核心价值观','文化自信','生态文明','总体国家安全观','人类命运共同体','新发展格局',
    '以人民为中心','党的全面领导','中华民族伟大复兴','初心使命','主要矛盾','新发展阶段',
    '科技自立自强','教育强国','人才强国','依法治国','一国两制','祖国完全统一','国防和军队现代化',
    '社会建设','保障和改善民生','改革开放','党的领导','人民当家作主','协商民主','基层群众自治',
    '共享发展','创新发展','协调发展','绿色发展','开放发展','两个确立','两个维护','四个意识','四个自信',
    '供给侧结构性改革','数字经济','乡村振兴','区域协调发展','碳达峰碳中和','绿水青山','网络强国'
]
# 概念所属章节（用于图谱归属，默认按关键词命中章节）
CONCEPT_CHAPTER_HINT = {
    '中国式现代化':2,'高质量发展':6,'新发展理念':6,'共同富裕':2,'全过程人民民主':8,
    '全面深化改革':5,'全面依法治国':9,'全面从严治党':17,'社会主义文化强国':10,'文化自信':10,
    '生态文明':12,'总体国家安全观':13,'人类命运共同体':16,'以人民为中心':4,'党的全面领导':3,
    '中华民族伟大复兴':1,'主要矛盾':1,'科技自立自强':7,'教育强国':7,'人才强国':7,
    '一国两制':15,'祖国完全统一':15,'国防和军队现代化':14,'保障和改善民生':11,'社会建设':11,
    '新发展格局':6,'供给侧结构性改革':6,'乡村振兴':11,'碳达峰碳中和':12,'绿水青山':12
}

chapters = []
passages = []
concept_hits = {}  # concept -> {chapter idx count}
concept_section = {}  # concept -> section string

for ci, c in enumerate(data):
    code, fulltitle = parse_title(c['title'])
    sections = []
    chapter_texts = []
    for s in c['slides']:
        texts = s['texts']
        chapter_texts.extend(texts)
        for t in texts:
            if is_section(t) and t not in sections:
                sections.append(t)
    # 段落：按每页聚合，保留可检索原文；每章保留信息量最高的片段，控制体积
    raw_paras = []
    for s in c['slides'][3:]:  # 跳过封面/目录
        paras = clean_para(s['texts'])
        for p in paras:
            if len(p) < 28:
                continue
            raw_paras.append((p, s['n']))
    def quality(item):
        p, _ = item
        # 含核心概念、长度适中（40-180）的片段优先
        score = sum(1 for con in CONCEPTS if con in p) * 3
        score += 2 if 40 <= len(p) <= 180 else 0
        score += min(len(p), 200) / 200
        return score
    raw_paras.sort(key=quality, reverse=True)
    chapter_paras = []
    for p, slideno in raw_paras[:55]:
        chapter_paras.append(p)
        passages.append({'ch': ci, 'code': code, 'title': fulltitle, 'slide': slideno, 'text': p})
    # 概念命中统计（在章节全文里找）
    joined = ''.join(chapter_texts)
    hits = []
    for con in CONCEPTS:
        cnt = joined.count(con)
        if cnt:
            hits.append(con)
            d = concept_hits.setdefault(con, {})
            d[ci] = d.get(ci, 0) + cnt
    # 章节要点：取前若干较长、信息量高的段落
    digest = sorted(chapter_paras, key=len, reverse=True)[:6]
    chapters.append({
        'code': code,
        'title': fulltitle,
        'sections': sections[:12],
        'concepts': sorted(hits, key=lambda x: -concept_hits[x].get(ci, 0))[:14],
        'digest': digest,
        'slideCount': len(c['slides'])
    })
    print(code, fulltitle, '| sections', len(sections), '| passages', len(chapter_paras), '| concepts', len(hits))

# 知识图谱节点：按概念在全书出现频次排序取 top，归属主要章节
graph_nodes = []
for con, chapcnt in concept_hits.items():
    total = sum(chapcnt.values())
    main_ch = max(chapcnt, key=chapcnt.get)
    if total < 2:
        continue
    graph_nodes.append({
        'id': con,
        'label': con,
        'chapter': main_ch,
        'weight': total,
        'chapters': sorted(chapcnt.keys())
    })
graph_nodes.sort(key=lambda x: -x['weight'])
graph_nodes = graph_nodes[:42]

# 关联：同章节共现的概念之间建边（限制每章内 top 概念两两相连，避免爆炸）
links = []
seen = set()
for ci, ch in enumerate(chapters):
    cs = [n['id'] for n in graph_nodes if ci in n['chapters']]
    cs = sorted(cs, key=lambda x: -concept_hits[x].get(ci, 0))[:6]
    for i in range(len(cs)):
        for j in range(i+1, len(cs)):
            key = tuple(sorted([cs[i], cs[j]]))
            if key in seen:
                continue
            seen.add(key)
            links.append({'source': cs[i], 'target': cs[j], 'chapter': ci})

kb = {
    'meta': {'source': '教育部高校思政课教指委《习近平新时代中国特色社会主义思想概论》教学课件（2023）',
             'chapters': len(chapters), 'slides': sum(c['slideCount'] for c in chapters),
             'passages': len(passages), 'graphNodes': len(graph_nodes), 'graphLinks': len(links)},
    'chapters': chapters,
    'passages': passages,
    'graphNodes': graph_nodes,
    'graphLinks': links
}

OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
OUT_JS.parent.mkdir(parents=True, exist_ok=True)
with OUT_JSON.open('w', encoding='utf-8') as f:
    json.dump(kb, f, ensure_ascii=False)
# 生成 JS：挂载到 window.KNOWLEDGE_BASE
js = '/* 习近平新时代中国特色社会主义思想概论·课件知识库（由教学课件PPT提取，供RAG检索与知识图谱使用） */\n'
js += 'window.KNOWLEDGE_BASE = ' + json.dumps(kb, ensure_ascii=False, separators=(',', ':')) + ';\n'
with open(OUT_JS, 'w', encoding='utf-8') as f:
    f.write(js)

print('=== KB META ===', json.dumps(kb['meta'], ensure_ascii=False))
print('JS SIZE:', OUT_JS.stat().st_size)
print('Graph nodes sample:', [n['label'] for n in graph_nodes[:15]])
