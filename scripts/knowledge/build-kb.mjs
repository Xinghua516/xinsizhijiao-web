import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { basename, extname, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { ZipArchive, extractDoc, extractDocx, extractPptx, ocrPdf, sha256 } from './office.mjs';

const projectRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const coursewareDir = join(projectRoot, 'motions', '【20230831】《习近平新时代中国特色社会主义思想概论》教学课件');
const materialsDir = join(projectRoot, 'archive', '课程资料');
const reportsDir = join(projectRoot, 'motions', '报告');
const dataDir = join(projectRoot, 'data', 'knowledge');
const outputPath = join(dataDir, 'knowledge.json');
const reportPath = join(dataDir, 'build-report.json');
const cachePath = join(dataDir, 'ocr-cache.json');
const maxChunkLength = 720;

const sourceLabels = {
  courseware: '教学课件', textbook: '教材', syllabus: '课程标准', question: '学生问题', teaching_reference: '教学参考',
};
const chapterNumbers = {
  '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10,
  '十一': 11, '十二': 12, '十三': 13, '十四': 14, '十五': 15, '十六': 16, '十七': 17,
};
const concepts = [
  '习近平新时代中国特色社会主义思想', '马克思主义中国化时代化', '两个结合', '中国式现代化', '新时代', '新的飞跃',
  '新发展理念', '高质量发展', '新质生产力', '共同富裕', '全过程人民民主', '全面深化改革', '全面依法治国',
  '全面从严治党', '社会主义文化强国', '社会主义核心价值观', '文化自信', '生态文明', '两山理念', '总体国家安全观',
  '人类命运共同体', '新发展格局', '以人民为中心', '党的全面领导', '中华民族伟大复兴', '初心使命', '主要矛盾',
  '新发展阶段', '科技自立自强', '教育强国', '人才强国', '依法治国', '一国两制', '祖国完全统一', '国防和军队现代化',
  '社会建设', '保障和改善民生', '改革开放', '党的领导', '人民当家作主', '协商民主', '基层群众自治', '共享发展',
  '创新发展', '协调发展', '绿色发展', '开放发展', '两个确立', '两个维护', '四个意识', '四个自信', '十个明确',
  '十四个坚持', '十三个方面成就', '供给侧结构性改革', '数字经济', '乡村振兴', '区域协调发展', '碳达峰碳中和',
  '绿水青山', '网络强国', '总体布局', '战略布局', '国家安全', '乡村振兴', '八八战略', '千万工程',
];
const chapterKeywords = [
  ['马克思主义中国化时代化', '两个结合', '新的飞跃', '时代背景'], ['新时代', '中国特色社会主义', '社会主要矛盾', '新的历史方位'],
  ['中国式现代化', '中华民族伟大复兴', '现代化', '共同富裕'], ['党的全面领导', '党的领导', '两个确立', '两个维护'],
  ['以人民为中心', '人民至上', '美好生活'], ['全面深化改革', '改革开放', '市场经济', '改革'],
  ['高质量发展', '新发展理念', '新质生产力', '新发展格局'], ['教育', '科技', '人才', '自立自强'],
  ['全过程人民民主', '人民当家作主', '协商民主', '基层群众自治'], ['全面依法治国', '法治', '宪法', '法律'],
  ['社会主义文化强国', '文化自信', '社会主义核心价值观', '文化'], ['保障和改善民生', '社会建设', '乡村振兴', '民生'],
  ['生态文明', '绿水青山', '两山理念', '绿色转型', '碳达峰碳中和'], ['总体国家安全观', '国家安全', '风险挑战'],
  ['国防', '军队', '人民军队'], ['一国两制', '祖国完全统一', '台湾', '港澳'], ['人类命运共同体', '全球治理', '一带一路', '世界'],
  ['全面从严治党', '党的建设', '自我革命', '反腐败'],
];

function naturalCompare(a, b) {
  return a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' });
}

function stableId(prefix, value) {
  return `${prefix}-${sha256(value).slice(0, 16)}`;
}

function cleanText(value) {
  return String(value || '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\r/g, '')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, '$1')
    .replace(/\s*([，。；：！？、])\s*/g, '$1')
    .replace(/[（(]\s*/g, (value) => value[0])
    .replace(/\s*[）)]/g, (value) => value.trim().slice(-1))
    .trim();
}

function isNoise(value) {
  const text = cleanText(value);
  if (!text) return true;
  if (/^[—–-]?\s*\d{1,3}\s*[—–-]?$/.test(text)) return true;
  if (/^(?:I|II|III|IV|V|VI)$/i.test(text)) return true;
  if (/^(?:教学课件|高等教育出版社|教育部|全国高校|单击这里|单击此处|Slide\s*\d*)$/i.test(text)) return true;
  if (/^习近平新时代中国特色社会主义思想概论$/.test(text) && text.length < 20) return true;
  return false;
}

function parseCoursewareTitle(filename) {
  const match = basename(filename, '.pptx').match(/^(\d+)\.(.+)$/);
  return match ? { code: match[1].padStart(2, '0'), title: match[2].trim(), ch: Number(match[1]) } : { code: '00', title: basename(filename, '.pptx'), ch: 0 };
}

function chapterFromText(value) {
  const text = cleanText(value);
  if (/^导\s*论/.test(text)) return 0;
  const chapter = text.match(/^第([一二三四五六七八九十]+)章/);
  if (chapter && chapterNumbers[chapter[1]] !== undefined) return chapterNumbers[chapter[1]];
  if (/^结\s*语/.test(text)) return 17;
  return null;
}

function sectionFromText(value) {
  const text = cleanText(value);
  if (text.length > 90 || text.length < 2) return '';
  if (/^(?:[一二三四五六七八九十]+、|（[一二三四五六七八九十]+）|\([一二三四五六七八九十]+\)|第[一二三四五六七八九十]+节)/.test(text)) return text;
  return '';
}

function splitLongText(text, limit = maxChunkLength) {
  const sentences = String(text).match(/[^。！？；]+[。！？；]?/g) || [String(text)];
  const chunks = [];
  let current = '';
  for (const sentence of sentences) {
    if (current && current.length + sentence.length > limit) {
      chunks.push(current.trim());
      current = '';
    }
    if (sentence.length <= limit) {
      current += sentence;
      continue;
    }
    const pieces = sentence.match(new RegExp(`[^，、]{1,${Math.max(80, Math.floor(limit / 2))}}[，、]?`, 'g')) || [sentence];
    for (const piece of pieces) {
      if (current && current.length + piece.length > limit) {
        chunks.push(current.trim());
        current = '';
      }
      current += piece;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

function chunkText(value) {
  const text = cleanText(value);
  if (!text) return [];
  if (text.length <= maxChunkLength) return [text];
  return splitLongText(text);
}

function listFiles(directory, extensions) {
  if (!existsSync(directory)) return [];
  const output = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (!entry.name.startsWith('~$') && extensions.includes(extname(entry.name).toLowerCase())) output.push(path);
    }
  };
  walk(directory);
  return output.sort(naturalCompare);
}

function loadOcrCache() {
  if (!existsSync(cachePath)) return { version: 1, language: 'zh-Hans-CN', items: {} };
  try {
    const cache = JSON.parse(readFileSync(cachePath, 'utf8'));
    return cache.version === 1 && cache.items ? cache : { version: 1, language: 'zh-Hans-CN', items: {} };
  } catch {
    return { version: 1, language: 'zh-Hans-CN', items: {} };
  }
}

function createDocument(path, sourceType, title, version, order, displayPath = relative(projectRoot, path).replace(/\\/g, '/')) {
  return {
    id: stableId('kb-src', `${sourceType}|${displayPath}`), courseId: 'course-101', title, sourceType,
    sourceFile: displayPath, version, checksum: sha256(readFileSync(path)), status: 'active', order,
    passageCount: 0, slideCount: 0, blockCount: 0, warnings: [],
  };
}

const chapters = [];
const passages = [];
const documents = [];
const questions = [];
const warnings = [];
const ocrCache = loadOcrCache();
let documentOrder = 0;
let ocrImageCount = 0;

function addPassage(document, payload) {
  const text = cleanText(payload.text);
  if (!text || text.length < 12) return null;
  const chunkIndex = Number(payload.chunkIndex) || 0;
  const locator = payload.locator || `片段${chunkIndex + 1}`;
  const id = stableId('kp', `${document.id}|${locator}|${chunkIndex}`);
  const passage = {
    id, documentId: document.id, sourceType: document.sourceType, ch: payload.ch, code: payload.code,
    title: payload.title, chapter: payload.title, section: payload.section || '', slide: Number(payload.slide) || 0,
    locator, chunkIndex, text, quality: payload.quality || 'source',
  };
  passages.push(passage);
  document.passageCount += 1;
  return passage;
}

function addBlocksAsPassages(document, blocks, options = {}) {
  let ch = options.ch ?? 0;
  let chapter = chapters[ch];
  let section = options.section || '课程要求';
  let page = options.page || 0;
  let buffer = [];
  const flush = () => {
    if (!buffer.length) return;
    const text = buffer.map((item) => item.text).join('\n');
    const chunks = chunkText(text);
    const first = buffer[0];
    const last = buffer[buffer.length - 1];
    chunks.forEach((value, index) => {
      const location = page ? `第${page}页·${section}·段${first.index + 1}${last.index !== first.index ? `–${last.index + 1}` : ''}` : `${section}·段${first.index + 1}${last.index !== first.index ? `–${last.index + 1}` : ''}`;
      addPassage(document, {
        ch, code: chapter.code, title: chapter.title, section, locator: `${location}${chunks.length > 1 ? `·片段${index + 1}` : ''}`,
        text: value, chunkIndex: index, quality: options.quality || 'source',
      });
    });
    buffer = [];
  };
  for (const rawBlock of blocks) {
    const lines = rawBlock.type === 'table' ? rawBlock.text.split(/\n+/) : [rawBlock.text];
    for (const rawLine of lines) {
      const line = cleanText(rawLine);
      if (!line || isNoise(line)) continue;
      const pageMarker = line.match(/^[—–-]?\s*(\d{1,3})\s*[—–-]?$/);
      if (pageMarker) { flush(); page = Number(pageMarker[1]); continue; }
      const tableChapter = rawBlock.type === 'table' ? line.match(/(?:^|\|\s*)(导论|第[一二三四五六七八九十]+章)/)?.[1] : '';
      const nextChapter = chapterFromText(tableChapter || line);
      const nextSection = sectionFromText(line);
      if (nextChapter !== null || nextSection) {
        flush();
        if (nextChapter !== null) {
          ch = nextChapter;
          chapter = chapters[ch];
          section = nextChapter === 17 && /^结\s*语/.test(line) ? '结语' : chapters[ch].title;
        }
        if (nextSection) section = nextSection;
        chapter.sections.push(section);
        continue;
      }
      buffer.push({ ...rawBlock, text: line, index: rawBlock.index });
      if (buffer.reduce((sum, item) => sum + item.text.length, 0) >= 620) flush();
    }
  }
  flush();
}

function buildCourseware() {
  const files = listFiles(coursewareDir, ['.pptx']);
  for (const path of files) {
    const parsed = parseCoursewareTitle(path);
    const document = createDocument(path, 'courseware', parsed.title, '2023', documentOrder++);
    documents.push(document);
    const result = extractPptx(path, { ocr: true, cache: ocrCache });
    document.slideCount = result.stats.slides;
    ocrImageCount += result.stats.ocrImages;
    document.warnings.push(...result.stats.errors);
    for (const slide of result.slides) {
      const texts = slide.texts.map(cleanText).filter((text) => text && !isNoise(text));
      if (!texts.length) continue;
      const heading = texts.find((text) => text.length <= 42 && !/^(?:第[一二三四五六七八九十]+章|导\s*论)/.test(text)) || chapters[parsed.ch].title;
      if (sectionFromText(heading)) chapters[parsed.ch].sections.push(heading);
      const body = texts.join('\n');
      const chunks = chunkText(body);
      chunks.forEach((text, index) => addPassage(document, {
        ch: parsed.ch, code: parsed.code, title: parsed.title, section: heading, slide: slide.n,
        locator: `第${slide.n}页${chunks.length > 1 ? `·片段${index + 1}` : ''}`, text, chunkIndex: index,
        quality: text.includes('[图片OCR·待复核]') ? 'ocr' : 'source',
      }));
    }
    document.warnings.push(`幻灯片 ${result.stats.slides} 页；文本 ${result.stats.textCharacters} 字；图片 OCR ${result.stats.ocrImages} 张`);
  }
}

function filterSyllabusBlocks(blocks) {
  const tableIndex = blocks.findIndex((block) => block.type === 'table' && /课程名称\s*\|\s*习近平新时代中国特色社会主义思想概论/.test(block.text));
  if (tableIndex < 0) return blocks;
  let start = tableIndex;
  for (let index = tableIndex - 1; index >= Math.max(0, tableIndex - 30); index -= 1) {
    if (/^课程标准$/.test(cleanText(blocks[index].text))) { start = index; break; }
  }
  let end = blocks.length;
  for (let index = tableIndex + 1; index < blocks.length; index += 1) {
    if (/^《[^》]+》课程标准/.test(cleanText(blocks[index].text))) { end = index; break; }
  }
  return blocks.slice(start, end);
}

function buildTextbookAndSyllabi() {
  const textbookPath = join(materialsDir, '習近平新时代中国特色社会主义思想概论教材.docx');
  const textbook = createDocument(textbookPath, 'textbook', '习近平新时代中国特色社会主义思想概论教材', '统编教材', documentOrder++);
  documents.push(textbook);
  const textbookResult = extractDocx(textbookPath);
  textbook.blockCount = textbookResult.stats.blocks;
  addBlocksAsPassages(textbook, textbookResult.blocks, { section: '导论' });

  const syllabusFiles = [
    join(materialsDir, '《习近平新时代中国特色社会主义思想概论》职业本科（专升本）课程标准26年春季.docx'),
    join(materialsDir, '《习近平新时代中国特色社会主义思想概论》专科课程标准26年春季.doc'),
  ];
  for (const path of syllabusFiles) {
    const title = basename(path).includes('职业本科') ? '职业本科（专升本）课程标准' : '专科课程标准';
    const document = createDocument(path, 'syllabus', title, '2026春', documentOrder++);
    documents.push(document);
    const result = extname(path) === '.docx' ? extractDocx(path) : extractDoc(path);
    const blocks = extname(path) === '.docx' ? filterSyllabusBlocks(result.blocks) : result.blocks;
    document.blockCount = blocks.length;
    addBlocksAsPassages(document, blocks, { section: '课程要求' });
  }
}

function buildQuestions() {
  const path = join(materialsDir, '【全书】学生问题清单《习近平新时代中国特色社会主义思想概论》.doc');
  const document = createDocument(path, 'question', '全书学生问题清单', '2026', documentOrder++);
  documents.push(document);
  const result = extractDoc(path);
  document.blockCount = result.blocks.length;
  let ch = 0;
  let current = null;
  const finish = () => {
    if (!current) return;
    const text = [current.text, current.guidance].filter(Boolean).join('\n教学引导：');
    const passage = addPassage(document, {
      ch, code: chapters[ch].code, title: chapters[ch].title, section: '学生常见问题', locator: `问题${current.number}`,
      text, quality: 'source',
    });
    questions.push({ number: current.number, ch, text: current.text, guidance: current.guidance, passageId: passage?.id || '' });
    current = null;
  };
  for (const block of result.blocks) {
    const line = cleanText(block.text);
    const nextChapter = chapterFromText(line);
    if (nextChapter !== null) { finish(); ch = nextChapter; continue; }
    const match = line.match(/^(\d+)[.、．]\s*(.+)$/);
    if (match) {
      finish();
      current = { number: Number(match[1]), text: match[2].trim(), guidance: '' };
    } else if (current && /^（.*）$/.test(line)) {
      current.guidance = line.replace(/^（|）$/g, '');
    }
  }
  finish();
}

function deidentifyReportText(value) {
  let text = cleanText(value);
  if (/学\s*号|小组组长|组\s*员|年级班级|专\s*业|姓\s*名/.test(text) && text.length < 180) return '';
  text = text.replace(/\b1[3-9]\d{9}\b/g, '[手机号已脱敏]')
    .replace(/\b\d{11,12}\b/g, '[学号已脱敏]')
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[邮箱已脱敏]')
    .replace(/(?:姓名|学号|联系电话)\s*[:：]\s*[^\s|]+/g, '[个人信息已脱敏]');
  return text;
}

function reportTitle(blocks) {
  const lead = cleanText(blocks[0]?.text || '').split(/小组组长|摘要|关键词|组员/)[0].trim();
  const candidates = blocks.slice(0, 18).map((block) => cleanText(block.text))
    .filter((text) => text && !/\d{8,}|学号|小组组长|组员|年级班级|专业|学院|课程实践调研作业|二〇二/.test(text));
  const main = lead.includes('习近平') && lead.length >= 12 ? lead :
    candidates.find((text) => text.includes('习近平') && text.length >= 12 && text.length <= 110) ||
    candidates.find((text) => text.length >= 8 && text.length <= 60 && !/^——|^—/.test(text)) || '课程教学实践参考';
  const subtitle = candidates.find((text) => /^(?:——|—)/.test(text) && text.length <= 90);
  const normalizedMain = main.replace(/实践一基于/g, '实践——基于');
  return subtitle ? `${normalizedMain}${subtitle}` : normalizedMain;
}

function reportBody(blocks) {
  const start = blocks.findIndex((block) => /^(?:[一二三四五六七八九十]+、|（[一二三四五六七八九十]+）)/.test(cleanText(block.text)) || /（一）/.test(cleanText(block.text)));
  return blocks.slice(start >= 0 ? start : Math.min(12, blocks.length)).map((block) => ({
    ...block, text: deidentifyReportText(block.text),
  })).filter((block) => block.text);
}

function reportChapter(text) {
  let best = 0;
  let bestScore = 0;
  chapterKeywords.forEach((keywords, index) => {
    const score = keywords.reduce((sum, keyword) => sum + (text.includes(keyword) ? text.split(keyword).length - 1 : 0), 0);
    if (score > bestScore) { bestScore = score; best = index; }
  });
  return bestScore ? best : 0;
}

function extractPdf(path) {
  const directory = mkdtempSync(join(tmpdir(), 'xszj-pdf-'));
  const output = join(directory, 'report.txt');
  try {
    const result = spawnSync('pdftotext', ['-layout', path, output], { encoding: 'utf8', timeout: 120000 });
    if (result.status !== 0) throw new Error(result.stderr?.trim() || 'PDF 文本提取失败');
    const text = readFileSync(output, 'utf8');
    const chineseCharacters = (text.match(/[\u4e00-\u9fff]/g) || []).length;
    if (chineseCharacters / Math.max(text.length, 1) < 0.08) return ocrPdf(path, ocrCache);
    return text.split(/\r?\n+/).map((line, index) => ({ type: 'paragraph', text: line.trim(), style: '', index })).filter((block) => block.text);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function addReport(path, displayPath, blocks, originalChecksum) {
  const body = reportBody(blocks);
  if (!body.length) return;
  const title = reportTitle(blocks);
  const safePath = `motions/报告/教学参考-${sha256(originalChecksum).slice(0, 10)}${extname(displayPath)}`;
  const document = createDocument(path, 'teaching_reference', `教学参考·${title}`, '2026', documentOrder++, safePath);
  document.checksum = originalChecksum;
  document.blockCount = body.length;
  document.warnings.push('学生姓名、学号等身份信息已脱敏；内容仅作教学案例参考');
  if (document.sourceFile.toLowerCase().endsWith('.pdf')) document.warnings.push('PDF 中文内容采用本地 OCR 识别，存在少量识别误差，已标记待复核');
  documents.push(document);
  const fullText = body.map((block) => block.text).join('\n');
  const ch = reportChapter(fullText);
  let section = '综合实践参考';
  let buffer = [];
  const flush = () => {
    if (!buffer.length) return;
    const text = buffer.map((item) => item.text).join('\n');
    chunkText(text).forEach((value, index) => addPassage(document, {
      ch, code: chapters[ch].code, title: chapters[ch].title, section,
      locator: `${buffer[0].page ? `第${buffer[0].page}页·` : ''}${section}·段${buffer[0].index + 1}${buffer.length > 1 ? `–${buffer[buffer.length - 1].index + 1}` : ''}${index ? `·片段${index + 1}` : ''}`,
      text: value, chunkIndex: index, quality: document.sourceFile.toLowerCase().endsWith('.pdf') ? 'ocr-deidentified' : 'deidentified',
    }));
    buffer = [];
  };
  for (const block of body) {
    const nextSection = sectionFromText(block.text);
    if (nextSection) { flush(); section = nextSection; chapters[ch].sections.push(section); continue; }
    buffer.push(block);
    if (buffer.reduce((sum, item) => sum + item.text.length, 0) >= 620) flush();
  }
  flush();
}

function buildReports() {
  for (const path of listFiles(reportsDir, ['.docx', '.doc', '.pdf', '.zip', '.rar'])) {
    const extension = extname(path).toLowerCase();
    const displayPath = relative(projectRoot, path).replace(/\\/g, '/');
    if (extension === '.rar') {
      warnings.push(`${displayPath}：当前环境无 RAR 读取器，未纳入`);
      continue;
    }
    if (extension === '.zip') {
      const archive = new ZipArchive(path);
      try {
        for (const entry of archive.names().filter((name) => /\.(docx|pdf)$/i.test(name))) {
          try {
            const buffer = archive.read(entry);
            const checksum = sha256(buffer);
            const safePath = `motions/报告/压缩包教学参考-${checksum.slice(0, 10)}${extname(entry)}`;
            if (extname(entry).toLowerCase() === '.docx') addReport(path, safePath, extractDocx(buffer).blocks, checksum);
            else {
              const directory = mkdtempSync(join(tmpdir(), 'xszj-pdf-zip-'));
              const pdfPath = join(directory, 'report.pdf');
              try { writeFileSync(pdfPath, buffer); addReport(path, safePath, extractPdf(pdfPath), checksum); }
              finally { rmSync(directory, { recursive: true, force: true }); }
            }
          } catch (error) {
            warnings.push(`${displayPath}/${entry}：${error.message}`);
          }
        }
      } finally { archive.close(); }
      continue;
    }
    try {
      const checksum = sha256(readFileSync(path));
      const blocks = extension === '.docx' ? extractDocx(path).blocks : extension === '.doc' ? extractDoc(path).blocks : extractPdf(path);
      addReport(path, displayPath, blocks, checksum);
    } catch (error) {
      warnings.push(`${displayPath}：${error.message}`);
    }
  }
}

function citation(passage) {
  const document = documents.find((item) => item.id === passage.documentId);
  return `${sourceLabels[passage.sourceType] || '课程资料'}·${document?.title || passage.title}·${passage.locator}`;
}

function buildConceptsAndGraph() {
  const hits = new Map(concepts.map((concept) => [concept, { count: 0, chapters: new Map(), passages: [] }]));
  const headingCounts = new Map();
  for (const chapter of chapters) {
    for (const section of chapter.sections) {
      const normalized = section.replace(/^(?:[一二三四五六七八九十]+、|（[一二三四五六七八九十]+）|第[一二三四五六七八九十]+节)\s*/, '').trim();
      if (normalized.length >= 3 && normalized.length <= 22) headingCounts.set(normalized, (headingCounts.get(normalized) || 0) + 1);
    }
  }
  for (const [heading, count] of headingCounts) if (count >= 2) hits.set(heading, { count: 0, chapters: new Map(), passages: [] });
  for (const passage of passages) {
    const found = [];
    for (const [concept, hit] of hits) {
      const count = passage.text.split(concept).length - 1;
      if (!count) continue;
      hit.count += count;
      hit.chapters.set(passage.ch, (hit.chapters.get(passage.ch) || 0) + count);
      hit.passages.push(passage.id);
      found.push(concept);
    }
    passage.concepts = found;
  }
  const nodes = [...hits.entries()].filter(([, hit]) => hit.count >= 2)
    .map(([label, hit]) => ({ id: label, label, chapter: [...hit.chapters.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 0, weight: hit.count, chapters: [...hit.chapters.keys()].sort((a, b) => a - b) }))
    .sort((a, b) => b.weight - a.weight || a.label.localeCompare(b.label, 'zh-CN')).slice(0, 120);
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edgeWeights = new Map();
  for (const passage of passages) {
    const found = passage.concepts.filter((concept) => nodeIds.has(concept)).slice(0, 10);
    for (let i = 0; i < found.length; i += 1) {
      for (let j = i + 1; j < found.length; j += 1) {
        const pair = [found[i], found[j]].sort();
        const key = pair.join('|');
        edgeWeights.set(key, (edgeWeights.get(key) || 0) + 1);
      }
    }
  }
  const links = [...edgeWeights.entries()].map(([key, weight]) => {
    const [source, target] = key.split('|');
    return { source, target, weight };
  }).filter((link) => link.weight >= 2).sort((a, b) => b.weight - a.weight).slice(0, 500);
  const degree = new Map();
  for (const link of links) {
    degree.set(link.source, (degree.get(link.source) || 0) + 1);
    degree.set(link.target, (degree.get(link.target) || 0) + 1);
  }
  for (const node of nodes) node.weight += (degree.get(node.id) || 0) * 3;
  for (const chapter of chapters) {
    chapter.sections = [...new Set(chapter.sections.map(cleanText).filter((section) => section.replace(/^(?:[一二三四五六七八九十]+、|（[一二三四五六七八九十]+）|第[一二三四五六七八九十]+节)\s*/, '').replace(/[（()]/g, '').replace(/[）)]/g, '').trim().length >= 3))];
    chapter.concepts = nodes.filter((node) => node.chapters.includes(Number(chapter.code)))
      .sort((a, b) => b.weight - a.weight).slice(0, 20).map((node) => node.label);
    const candidates = passages.filter((passage) => passage.ch === Number(chapter.code) && !passage.quality.startsWith('ocr') && passage.text.length >= 60 && passage.text.length <= 620 &&
      !/教育部全国高校|高等教育出版社|教学创新中心/.test(passage.text) && !(passage.sourceType === 'courseware' && passage.slide <= 3));
    const picked = [];
    for (const type of ['textbook', 'courseware', 'syllabus', 'teaching_reference', 'question']) {
      const item = candidates.find((passage) => passage.sourceType === type);
      if (item) picked.push(item);
    }
    chapter.digest = picked.slice(0, 6).map((passage) => passage.text);
    chapter.digestSources = picked.slice(0, 6).map(citation);
  }
  return { nodes, links };
}

function buildNotes(graph) {
  const notes = [];
  const noteLinks = [];
  const addNote = (title, folder, tags, content, sourcePassages, relatedTitles = []) => {
    const note = { id: stableId('note-kb', title), title, folder, tags, content, sourcePassageIds: [...new Set(sourcePassages)].slice(0, 12), relatedTitles: [...new Set(relatedTitles)] };
    notes.push(note);
    for (const target of note.relatedTitles) if (target !== title) noteLinks.push([title, target]);
    return note;
  };
  for (const chapter of chapters) {
    const chapterPassages = passages.filter((passage) => passage.ch === Number(chapter.code));
    const picks = chapter.digestSources.map((_, index) => chapterPassages.find((passage) => citation(passage) === chapter.digestSources[index])).filter(Boolean);
    const chapterQuestions = questions.filter((question) => question.ch === Number(chapter.code));
    const content = [
      `# ${chapter.title}`,
      '## 节目录', ...chapter.sections.map((section) => `- ${section}`),
      '## 核心概念', ...chapter.concepts.map((concept) => `- [[${concept}]]`),
      '## 教材与课件要点', ...picks.map((passage) => `> ${passage.text}\n>\n> 来源：${citation(passage)}`),
      '## 学生常见问题', ...chapterQuestions.map((question) => `- ${question.text}`),
    ].join('\n\n');
    addNote(chapter.title, chapter.title, ['章节', '教材', '课件'], content, picks.map((passage) => passage.id), chapter.concepts.slice(0, 8));
  }
  for (const node of graph.nodes.slice(0, 70)) {
    const sourcePassages = passages.filter((passage) => passage.concepts?.includes(node.label) && !passage.quality.startsWith('ocr'))
      .sort((a, b) => {
        const score = (passage) => {
          const count = passage.text.split(node.label).length - 1;
          const source = { textbook: 0, courseware: 1, syllabus: 2, teaching_reference: 3, question: 4 }[passage.sourceType] || 5;
          return count * 10 + (passage.section?.includes(node.label) ? 8 : 0) + (passage.title.includes(node.label) ? 5 : 0) +
            (passage.text.slice(0, 120).includes(node.label) ? 4 : 0) - source;
        };
        return score(b) - score(a) || a.id.localeCompare(b.id);
      }).slice(0, 5);
    const related = graph.links.filter((link) => link.source === node.label || link.target === node.label)
      .map((link) => link.source === node.label ? link.target : link.source).slice(0, 8);
    const content = [
      `# ${node.label}`,
      '## 概念内容', ...sourcePassages.map((passage) => `> ${passage.text}\n>\n> 来源：${citation(passage)}`),
      '## 关联概念', ...related.map((title) => `- [[${title}]]`),
    ].join('\n\n');
    addNote(node.label, chapters[node.chapter]?.title || '核心概念', ['核心概念', '教材', '课件'], content, sourcePassages.map((passage) => passage.id), related);
  }
  for (const chapter of chapters) {
    const items = questions.filter((question) => question.ch === Number(chapter.code));
    if (!items.length) continue;
    const content = [`# ${chapter.title} · 学生常见问题`, ...items.map((question) => `## ${question.number}. ${question.text}\n\n教学引导：${question.guidance || '结合教材与课堂讨论展开'}`)].join('\n\n');
    addNote(`${chapter.title} · 学生常见问题`, chapter.title, ['学生问题', '课堂讨论'], content, items.map((question) => question.passageId));
  }
  for (const document of documents.filter((item) => item.sourceType === 'syllabus')) {
    const sourcePassages = passages.filter((passage) => passage.documentId === document.id && /目标|考核|学时|课程内容|教学要求/.test(passage.section)).slice(0, 10);
    const fallback = passages.filter((passage) => passage.documentId === document.id).slice(0, 10);
    const picks = sourcePassages.length ? sourcePassages : fallback;
    const content = [`# ${document.title}`, ...picks.map((passage) => `> ${passage.text}\n>\n> 来源：${citation(passage)}`)].join('\n\n');
    addNote(document.title, '课程建设', ['课程标准', '教学目标', '考核评价'], content, picks.map((passage) => passage.id));
  }
  const uniqueLinks = [...new Map(noteLinks.map(([source, target]) => [`${source}|${target}`, { source, target }])).values()];
  return { notes, noteLinks: uniqueLinks };
}

function main() {
  const coursewareFiles = listFiles(coursewareDir, ['.pptx']);
  for (let index = 0; index < coursewareFiles.length; index += 1) {
    const parsed = parseCoursewareTitle(coursewareFiles[index]);
    chapters.push({ code: parsed.code, title: parsed.title, sections: [], concepts: [], digest: [], digestSources: [], slideCount: 0 });
  }
  if (chapters.length !== 18) throw new Error(` expected 18 courseware files, found ${chapters.length}`.trim());
  buildCourseware();
  buildTextbookAndSyllabi();
  buildQuestions();
  buildReports();
  const graph = buildConceptsAndGraph();
  const { notes, noteLinks } = buildNotes(graph);
  for (const chapter of chapters) chapter.slideCount = documents.filter((document) => document.sourceType === 'courseware' && document.title === chapter.title).reduce((sum, document) => sum + document.slideCount, 0);
  const meta = {
    source: '统编教材、18份教学课件、职业本科与专科课程标准、68题学生问题清单、脱敏教学参考报告',
    chapters: chapters.length, slides: chapters.reduce((sum, chapter) => sum + chapter.slideCount, 0), passages: passages.length,
    documents: documents.length, questions: questions.length, reports: documents.filter((document) => document.sourceType === 'teaching_reference').length,
    notes: notes.length, graphNodes: graph.nodes.length, graphLinks: graph.links.length,
    ocrImages: ocrImageCount, builder: 'node-office-v2',
  };
  const knowledge = { meta, chapters, passages, documents: documents.map(({ warnings: ignored, ...document }) => document), notes, noteLinks, graphNodes: graph.nodes, graphLinks: graph.links };
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(knowledge, null, 2)}\n`);
  writeFileSync(cachePath, `${JSON.stringify(ocrCache, null, 2)}\n`);
  const report = {
    builder: meta.builder,
    totals: meta,
    sources: documents.map((document) => ({ id: document.id, type: document.sourceType, title: document.title, sourceFile: document.sourceFile, checksum: document.checksum, slides: document.slideCount, blocks: document.blockCount, passages: document.passageCount, warnings: document.warnings })),
    excluded: [
      { path: 'motions/学生名单', reason: '学生身份信息，不属于知识库正文' },
      { path: 'motions/签到', reason: '考勤流水，不属于知识库正文' },
    ],
    warnings,
  };
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(meta, null, 2));
  if (warnings.length) console.log(`Warnings: ${warnings.length}`);
}

main();
