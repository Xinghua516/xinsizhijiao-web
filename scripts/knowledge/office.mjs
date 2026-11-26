import { closeSync, existsSync, fstatSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, posix } from 'node:path';
import { spawnSync } from 'node:child_process';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.bmp']);

export function sha256(input) {
  return createHash('sha256').update(input).digest('hex');
}

export function decodeXml(value) {
  return String(value || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function normalizeZipPath(value) {
  return String(value || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
}

export class ZipArchive {
  constructor(input) {
    this.ownedFd = false;
    this.buffer = null;
    if (Buffer.isBuffer(input)) {
      this.buffer = input;
      this.size = input.length;
    } else {
      this.fd = openSync(input, 'r');
      this.ownedFd = true;
      this.size = fstatSync(this.fd).size;
    }
    this.entries = new Map();
    this.readCentralDirectory();
  }

  readAt(offset, length) {
    if (this.buffer) return this.buffer.subarray(offset, offset + length);
    const buffer = Buffer.alloc(length);
    const bytes = readSync(this.fd, buffer, 0, length, offset);
    return bytes === length ? buffer : buffer.subarray(0, bytes);
  }

  readCentralDirectory() {
    const tailLength = Math.min(this.size, 65557);
    const tail = this.readAt(this.size - tailLength, tailLength);
    let end = -1;
    for (let index = tail.length - 22; index >= 0; index -= 1) {
      if (tail.readUInt32LE(index) === 0x06054b50) { end = index; break; }
    }
    if (end < 0) throw new Error('ZIP 文件缺少结束记录');
    const count = tail.readUInt16LE(end + 10);
    const centralSize = tail.readUInt32LE(end + 12);
    const centralOffset = tail.readUInt32LE(end + 16);
    const central = this.readAt(centralOffset, centralSize);
    let cursor = 0;
    for (let index = 0; index < count; index += 1) {
      if (cursor + 46 > central.length || central.readUInt32LE(cursor) !== 0x02014b50) {
        throw new Error('ZIP 中央目录格式无效');
      }
      const flags = central.readUInt16LE(cursor + 8);
      const method = central.readUInt16LE(cursor + 10);
      const compressedSize = central.readUInt32LE(cursor + 20);
      const size = central.readUInt32LE(cursor + 24);
      const nameLength = central.readUInt16LE(cursor + 28);
      const extraLength = central.readUInt16LE(cursor + 30);
      const commentLength = central.readUInt16LE(cursor + 32);
      const localOffset = central.readUInt32LE(cursor + 42);
      const name = normalizeZipPath(central.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8'));
      this.entries.set(name, { name, flags, method, compressedSize, size, localOffset });
      cursor += 46 + nameLength + extraLength + commentLength;
    }
  }

  has(name) {
    return this.entries.has(normalizeZipPath(name));
  }

  names() {
    return [...this.entries.keys()];
  }

  read(name) {
    const entry = this.entries.get(normalizeZipPath(name));
    if (!entry) throw new Error(`ZIP 中不存在 ${name}`);
    if (entry.flags & 1) throw new Error(`不支持加密 ZIP 条目 ${name}`);
    const header = this.readAt(entry.localOffset, 30);
    if (header.readUInt32LE(0) !== 0x04034b50) throw new Error(`ZIP 条目头无效 ${name}`);
    const nameLength = header.readUInt16LE(26);
    const extraLength = header.readUInt16LE(28);
    const start = entry.localOffset + 30 + nameLength + extraLength;
    const compressed = this.readAt(start, entry.compressedSize);
    let data;
    if (entry.method === 0) data = Buffer.from(compressed);
    else if (entry.method === 8) data = inflateRawSync(compressed);
    else throw new Error(`不支持的 ZIP 压缩方式 ${entry.method}：${name}`);
    if (data.length !== entry.size) throw new Error(`ZIP 条目大小不一致 ${name}`);
    return data;
  }

  readText(name) {
    return decodeXml(this.read(name).toString('utf8'));
  }

  close() {
    if (this.ownedFd) closeSync(this.fd);
    this.ownedFd = false;
    this.buffer = null;
    this.entries.clear();
  }
}

function xmlTextNodes(xml, tag) {
  const pattern = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  return [...String(xml).matchAll(pattern)].map((match) => decodeXml(match[1]));
}

function xmlParagraphs(xml, paragraphTag = 'a:p', textTag = 'a:t') {
  const pattern = new RegExp(`<${paragraphTag}\\b[^>]*>([\\s\\S]*?)<\\/${paragraphTag}>`, 'gi');
  return [...String(xml).matchAll(pattern)].map((match) => {
    const pieces = xmlTextNodes(match[1], textTag);
    return pieces.join('').replace(/\r/g, '').trim();
  }).filter(Boolean);
}

function resolvePart(sourcePart, target) {
  const clean = String(target || '').split('#')[0];
  if (!clean || /^[a-z]+:/i.test(clean)) return '';
  if (clean.startsWith('/')) return normalizeZipPath(clean);
  return normalizeZipPath(posix.normalize(posix.join(posix.dirname(sourcePart), clean)));
}

function relationships(archive, part) {
  const relName = posix.join(posix.dirname(part), '_rels', `${basename(part)}.rels`);
  if (!archive.has(relName)) return [];
  const xml = archive.readText(relName);
  return [...xml.matchAll(/<Relationship\b[^>]*>/gi)].map((match) => {
    const tag = match[0];
    const id = tag.match(/\bId="([^"]+)"/)?.[1] || '';
    const type = tag.match(/\bType="([^"]+)"/)?.[1] || '';
    const target = tag.match(/\bTarget="([^"]+)"/)?.[1] || '';
    const mode = tag.match(/\bTargetMode="([^"]+)"/)?.[1] || '';
    return { id, type, target: mode === 'External' ? '' : resolvePart(part, decodeXml(target)), typeName: type.split('/').pop() };
  });
}

function presentationSlideParts(archive) {
  const presentation = archive.readText('ppt/presentation.xml');
  const rels = new Map(relationships(archive, 'ppt/presentation.xml').map((rel) => [rel.id, rel.target]));
  const ordered = [...presentation.matchAll(/<p:sldId\b[^>]*\br:id="([^"]+)"/g)]
    .map((match) => rels.get(match[1])).filter(Boolean);
  if (ordered.length) return ordered;
  return archive.names().filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => Number(a.match(/slide(\d+)/i)?.[1]) - Number(b.match(/slide(\d+)/i)?.[1]));
}

function extractEmbeddedWorkbook(archive, part) {
  if (!part || !archive.has(part)) return '';
  try {
    return extractXlsx(archive.read(part));
  } catch {
    return '';
  }
}

function ocrImage(buffer, extension, cache) {
  const checksum = sha256(buffer);
  if (cache?.items?.[checksum] !== undefined) return cache.items[checksum];
  const directory = mkdtempSync(join(tmpdir(), 'xszj-ocr-'));
  const imagePath = join(directory, `slide${extension}`);
  const scriptPath = join(scriptDir, 'ocr.ps1');
  try {
    writeFileSync(imagePath, buffer);
    const result = spawnSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', scriptPath, '-ImagePath', imagePath, '-Language', 'zh-Hans-CN',
    ], { encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024 });
    if (result.status !== 0) throw new Error(result.stderr?.trim() || `OCR 退出码 ${result.status}`);
    const text = String(result.stdout || '').replace(/\r/g, '').trim();
    if (cache?.items) cache.items[checksum] = text;
    return text;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function extractPptx(path, { ocr = true, cache = null } = {}) {
  const archive = new ZipArchive(path);
  const stats = { slides: 0, textCharacters: 0, images: 0, ocrImages: 0, ocrCharacters: 0, charts: 0, workbooks: 0, notes: 0, errors: [] };
  try {
    const parts = presentationSlideParts(archive);
    const slides = parts.map((part, index) => {
      const texts = xmlParagraphs(archive.readText(part));
      const rels = relationships(archive, part);
      const extras = [];
      for (const rel of rels) {
        if (rel.typeName === 'chart' && archive.has(rel.target)) {
          const chart = archive.readText(rel.target);
          const labels = [...xmlTextNodes(chart, 'a:t'), ...xmlTextNodes(chart, 'c:v')];
          if (labels.length) extras.push(`[图表] ${labels.join(' / ')}`);
          stats.charts += 1;
        } else if (rel.typeName === 'diagramData' && archive.has(rel.target)) {
          const labels = xmlParagraphs(archive.readText(rel.target));
          if (labels.length) extras.push(`[图示] ${labels.join(' / ')}`);
        } else if (rel.typeName === 'package' && archive.has(rel.target)) {
          const workbook = extractEmbeddedWorkbook(archive, rel.target);
          if (workbook) extras.push(workbook);
          stats.workbooks += 1;
        } else if (rel.typeName === 'notesSlide' && archive.has(rel.target)) {
          const notes = xmlParagraphs(archive.readText(rel.target))
            .filter((text) => !/^(?:单击此处|slide\s*\d*|\d+)$/i.test(text));
          if (notes.length) extras.push(`[演讲者备注] ${notes.join('\n')}`);
          stats.notes += 1;
        }
      }
      const textLength = texts.join('').length;
      const images = rels.filter((rel) => rel.typeName === 'image' && archive.has(rel.target));
      stats.images += images.length;
      if (ocr && textLength < 32) {
        for (const image of images) {
          const extension = extname(image.target).toLowerCase();
          if (!IMAGE_EXTENSIONS.has(extension)) continue;
          try {
            const text = ocrImage(archive.read(image.target), extension, cache);
            if (text) {
              extras.push(`[图片OCR·待复核] ${text}`);
              stats.ocrImages += 1;
              stats.ocrCharacters += text.length;
            }
          } catch (error) {
            stats.errors.push(`第${index + 1}页图片 OCR 失败：${error.message}`);
          }
        }
      }
      const allTexts = [...texts, ...extras];
      stats.textCharacters += allTexts.join('').length;
      return { n: index + 1, texts: allTexts };
    });
    stats.slides = slides.length;
    return { slides, stats };
  } finally {
    archive.close();
  }
}

export function extractDocx(path) {
  const archive = new ZipArchive(path);
  try {
    const xml = archive.readText('word/document.xml');
    const body = xml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i)?.[1] || '';
    const blocks = [];
    const pattern = /<w:(p|tbl)\b[^>]*>[\s\S]*?<\/w:\1>/gi;
    for (const match of body.matchAll(pattern)) {
      const kind = match[1].toLowerCase();
      const block = match[0];
      if (kind === 'p') {
        const text = xmlParagraphs(block, 'w:p', 'w:t')[0] || '';
        if (!text) continue;
        const style = block.match(/<w:pStyle\s+w:val="([^"]+)"/i)?.[1] || '';
        blocks.push({ type: 'paragraph', text, style, index: blocks.length });
      } else {
        const rows = [...block.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/gi)].map((row) =>
          [...row[1].matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/gi)]
            .map((cell) => xmlParagraphs(cell[1], 'w:p', 'w:t').join(' ')).filter(Boolean).join(' | '));
        const text = rows.filter(Boolean).join('\n');
        if (text) blocks.push({ type: 'table', text, style: '', index: blocks.length });
      }
    }
    return { blocks, stats: { blocks: blocks.length, characters: blocks.reduce((sum, block) => sum + block.text.length, 0) } };
  } finally {
    archive.close();
  }
}

export function extractDoc(path) {
  const scriptPath = join(scriptDir, 'read-doc.ps1');
  let output = '';
  if (existsSync(scriptPath)) {
    const result = spawnSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', scriptPath, '-Path', path,
    ], { encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
    if (result.status === 0) output = String(result.stdout || '');
  }
  if (!output.trim()) {
    const fallback = spawnSync('antiword', [path], { encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
    if (fallback.status !== 0) throw new Error(fallback.stderr?.trim() || '无法读取旧版 DOC 文件');
    output = String(fallback.stdout || '');
  }
  const blocks = [];
  for (const raw of String(output).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const table = line.match(/^\[T\](.*)$/);
    const paragraph = line.match(/^\[P\](.*)$/);
    if (table) blocks.push({ type: 'table', text: table[1].trim(), style: '', index: blocks.length });
    else if (paragraph) blocks.push({ type: 'paragraph', text: paragraph[1].trim(), style: '', index: blocks.length });
    else if (!/^\[(?:END|ERROR)\]/.test(line)) blocks.push({ type: 'paragraph', text: line, style: '', index: blocks.length });
  }
  const meaningful = blocks.filter((block) => block.text);
  if (!meaningful.length) throw new Error('DOC 文件未提取到正文');
  return { blocks: meaningful, stats: { blocks: meaningful.length, characters: meaningful.reduce((sum, block) => sum + block.text.length, 0) } };
}

export function ocrPdf(path, cache = null) {
  const checksum = sha256(readFileSync(path));
  const cacheKey = `pdf2:${checksum}`;
  let output = cache?.items?.[cacheKey];
  if (output === undefined) {
    const result = spawnSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', join(scriptDir, 'pdf-ocr.ps1'), '-Path', path,
    ], { encoding: 'utf8', timeout: 300000, maxBuffer: 16 * 1024 * 1024 });
    if (result.status !== 0) throw new Error(result.stderr?.trim() || `PDF OCR 退出码 ${result.status}`);
    output = String(result.stdout || '');
    if (cache?.items) cache.items[cacheKey] = output;
  }
  const blocks = [];
  let page = 1;
  for (const raw of String(output).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    const marker = line.match(/^\[PAGE\](\d+)$/);
    if (marker) { page = Number(marker[1]); continue; }
    if (line) {
      const normalized = line.replace(/[〈〉]/g, (value) => value === '〈' ? '（' : '）');
      const pieces = normalized.split(/(?=（[一二三四五六七八九十]+）|[一二三四五六七八九十]+、)/)
        .flatMap((part) => part.match(/[^。！？；]+[。！？；]?/g) || [part]);
      for (const piece of pieces) {
        const text = piece.trim();
        if (text) blocks.push({ type: 'paragraph', text, style: '', index: blocks.length, page });
      }
    }
  }
  if (!blocks.length) throw new Error('PDF OCR 未识别到正文');
  return blocks;
}

export function extractXlsxRows(input) {
  const archive = new ZipArchive(input);
  try {
    const shared = [];
    if (archive.has('xl/sharedStrings.xml')) {
      const xml = archive.readText('xl/sharedStrings.xml');
      for (const item of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gi)) {
        shared.push(xmlTextNodes(item[1], 't').join(''));
      }
    }
    const workbook = archive.readText('xl/workbook.xml');
    const rels = new Map(relationships(archive, 'xl/workbook.xml').map((rel) => [rel.id, rel.target]));
    const sheets = [...workbook.matchAll(/<sheet\b[^>]*\bname="([^"]+)"[^>]*\br:id="([^"]+)"/g)].map((match) => ({
      name: decodeXml(match[1]), part: rels.get(match[2]),
    })).filter((sheet) => sheet.part && archive.has(sheet.part));
    return sheets.map((sheet) => {
      const xml = archive.readText(sheet.part);
      const rows = [];
      for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi)) {
        const values = [];
        for (const cell of row[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)) {
          const reference = cell[1].match(/\br="([A-Z]+)\d+"/i)?.[1]?.toUpperCase() || 'A';
          const type = cell[1].match(/\bt="([^"]+)"/)?.[1] || '';
          const raw = xmlTextNodes(cell[2], 'v')[0] ?? xmlTextNodes(cell[2], 't').join('');
          let value = raw;
          if (type === 's' && raw) value = shared[Number(raw)] || raw;
          if (type === 'inlineStr') value = xmlTextNodes(cell[2], 't').join('');
          let column = 0;
          for (const char of reference) column = column * 26 + char.charCodeAt(0) - 64;
          values[column - 1] = value;
        }
        rows.push(Array.from({ length: values.length }, (_, index) => values[index] ?? ''));
      }
      return { name: sheet.name, rows };
    });
  } finally {
    archive.close();
  }
}

export function extractXlsx(buffer) {
  const archive = new ZipArchive(buffer);
  try {
    const shared = [];
    if (archive.has('xl/sharedStrings.xml')) {
      const xml = archive.readText('xl/sharedStrings.xml');
      for (const item of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gi)) {
        shared.push(xmlTextNodes(item[1], 't').join(''));
      }
    }
    const sheets = archive.names().filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
      .sort((a, b) => Number(a.match(/sheet(\d+)/i)?.[1]) - Number(b.match(/sheet(\d+)/i)?.[1]));
    const lines = [];
    for (const sheet of sheets) {
      const xml = archive.readText(sheet);
      const rows = [];
      for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi)) {
        const cells = [];
        for (const cell of row[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)) {
          const attrs = cell[1];
          const reference = attrs.match(/\br="([^"]+)"/)?.[1] || '';
          const type = attrs.match(/\bt="([^"]+)"/)?.[1] || '';
          const raw = xmlTextNodes(cell[2], 'v')[0] ?? xmlTextNodes(cell[2], 't').join('');
          let value = raw;
          if (type === 's' && raw) value = shared[Number(raw)] || raw;
          if (type === 'inlineStr') value = xmlTextNodes(cell[2], 't').join('');
          if (value) cells.push(`${reference}=${value}`);
        }
        if (cells.length) rows.push(cells.join('；'));
      }
      if (rows.length) lines.push(`[嵌入工作表·${sheet}] ${rows.join(' / ')}`);
    }
    return lines.join('\n');
  } finally {
    archive.close();
  }
}
