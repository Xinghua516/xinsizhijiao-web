# -*- coding: utf-8 -*-
"""从教学课件 PPTX 提取结构化文本：章节 -> 幻灯片 -> 文本块。
PPTX 为 zip 格式，直接解析 ppt/slides/slideN.xml 中的 a:t 文本，避免依赖 python-pptx。"""
import argparse, json, re, zipfile, xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_SRC = ROOT / 'data' / 'knowledge' / 'raw'
DEFAULT_OUT = ROOT / 'data' / 'knowledge' / 'ppt_text.json'
NS = {'a': 'http://schemas.openxmlformats.org/drawingml/2006/main'}

def slide_num(name):
    m = re.search(r'slide(\d+)\.xml$', name)
    return int(m.group(1)) if m else 0

def extract_pptx(path):
    slides = []
    with zipfile.ZipFile(path) as z:
        names = [n for n in z.namelist() if re.match(r'ppt/slides/slide\d+\.xml$', n)]
        names.sort(key=slide_num)
        for n in names:
            try:
                root = ET.fromstring(z.read(n))
            except Exception:
                continue
            texts = []
            for t in root.iter('{http://schemas.openxmlformats.org/drawingml/2006/main}t'):
                s = (t.text or '').strip()
                if s:
                    texts.append(s)
            if texts:
                slides.append({'n': slide_num(n), 'texts': texts})
    return slides

def main():
    parser = argparse.ArgumentParser(description='从教学课件 PPTX 提取章节、幻灯片和文本块')
    parser.add_argument('--input', type=Path, default=DEFAULT_SRC, help='原始 PPTX 所在目录')
    parser.add_argument('--output', type=Path, default=DEFAULT_OUT, help='输出 JSON 路径')
    args = parser.parse_args()
    src = args.input.resolve()
    out = args.output.resolve()
    if not src.is_dir():
        raise SystemExit(f'课件目录不存在：{src}')
    files = [f for f in src.iterdir() if f.is_file() and f.suffix.lower() == '.pptx' and not f.name.startswith('~$')]
    files.sort(key=lambda f: f.name)
    if not files:
        raise SystemExit(f'目录中没有 PPTX 文件：{src}')
    chapters = []
    for path in files:
        print('Extracting:', path.name, flush=True)
        slides = extract_pptx(path)
        chapters.append({
            'file': path.name,
            'title': path.stem,
            'slides': slides
        })
        print('  slides:', len(slides), 'texts:', sum(len(s['texts']) for s in slides), flush=True)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open('w', encoding='utf-8') as fp:
        json.dump(chapters, fp, ensure_ascii=False)
    print('TOTAL chapters:', len(chapters), '->', out, flush=True)
    print('FILE SIZE:', out.stat().st_size, flush=True)

if __name__ == '__main__':
    main()
