import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const projectRoot = fileURLToPath(new URL('../', import.meta.url));

export function renderRealData(students, attendance) {
  return [
    `/* 真实教学数据：${students.length}名学生 + ${attendance.length}条考勤；学号与虚拟姓名已脱敏，仅供演示模式本地渲染 */`,
    `const REAL_STUDENTS = ${JSON.stringify(students)};`,
    `const REAL_ATTENDANCE = ${JSON.stringify(attendance)};`,
    '',
  ].join('\n');
}

export function renderKnowledge(knowledge) {
  return '/* 习近平新时代中国特色社会主义思想概论·课件知识库（由教学课件PPT提取，供RAG检索与知识图谱使用） */\n' +
    `window.KNOWLEDGE_BASE = ${JSON.stringify(knowledge)};\n`;
}

export async function generateRuntimeData() {
  const [students, attendance, knowledge] = await Promise.all([
    readFile(new URL('../data/teaching/students.json', import.meta.url), 'utf8'),
    readFile(new URL('../data/teaching/attendance.json', import.meta.url), 'utf8'),
    readFile(new URL('../data/knowledge/knowledge.json', import.meta.url), 'utf8'),
  ]);

  const outputs = [
    ['data/generated/realdata.js', renderRealData(JSON.parse(students), JSON.parse(attendance))],
    ['data/generated/knowledge.js', renderKnowledge(JSON.parse(knowledge))],
  ];

  await mkdir(new URL('../data/generated/', import.meta.url), { recursive: true });
  await Promise.all(outputs.map(([path, content]) => writeFile(new URL(`../${path}`, import.meta.url), content)));
  console.log(`已生成 ${outputs.length} 个非公开数据资源：${outputs.map(([path]) => path).join('、')}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await generateRuntimeData();
}
