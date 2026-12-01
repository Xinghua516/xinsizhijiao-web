import fs from 'node:fs';
import path from 'node:path';
import { config, projectRoot } from './config.mjs';
import { all, get, migrate, newId, now, run, transaction } from './db.mjs';
import { hashPassword } from './auth.mjs';

const readJson = (relative) => JSON.parse(fs.readFileSync(path.join(projectRoot, relative), 'utf8'));

async function upsertMeta(key, value, tenantId = 'default') {
  await run(`INSERT INTO app_meta(tenant_id, key, value_json, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(tenant_id, key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  tenantId, key, JSON.stringify(value), now());
}

function sessionDate(week, day) {
  const start = new Date('2026-09-07T00:00:00.000Z');
  start.setUTCDate(start.getUTCDate() + (week - 1) * 7 + day - 1);
  return start.toISOString().slice(0, 10);
}

function sessionTimes(period) {
  const map = {
    1: ['08:00', '09:40'],
    3: ['10:00', '11:40'],
    5: ['13:30', '15:10'],
    7: ['15:30', '17:10'],
  };
  return map[period] || ['08:00', '09:40'];
}

export async function seedDatabase({ force = false } = {}) {
  if (config.nodeEnv === 'production') throw new Error('生产环境禁止写入演示种子；请使用 db:bootstrap-admin 创建首个正式管理员。');
  await migrate();
  const meta = readJson('data/seed/meta.json');
  const demo = readJson('data/seed/demo.json');
  const students = readJson('data/teaching/students.json');
  const attendance = readJson('data/teaching/attendance.json');
  const knowledge = readJson('data/knowledge/knowledge.json');

  return await transaction(async () => {
    await run('SET CONSTRAINTS note_sources_passage_fk DEFERRED');
    await run(`INSERT INTO tenants(id, name, slug, is_demo) VALUES ('default', '默认学校', 'default', 0)
      ON CONFLICT(id) DO NOTHING`);
    if (force) await run("DELETE FROM tenants WHERE id = 'demo'");
    await run(`INSERT INTO tenants(id, name, slug, is_demo) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, slug = excluded.slug, is_demo = excluded.is_demo`,
    demo.tenant.id, demo.tenant.name, demo.tenant.slug, demo.tenant.is_demo ? 1 : 0);

    await run(`INSERT INTO users(id, tenant_id, email, name, dept, password_hash, account_type)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    demo.teacher.id, demo.tenant.id, demo.teacher.email, demo.teacher.name, demo.teacher.dept, hashPassword(demo.teacher.password), demo.teacher.roles.includes('admin') ? 'admin' : (demo.teacher.roles.includes('teacher') ? 'teacher' : 'student'));
    for (const role of demo.teacher.roles) await run('INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', demo.tenant.id, demo.teacher.id, role);
    await run(`INSERT INTO user_email_aliases(tenant_id, email, user_id) VALUES (?, ?, ?)
      ON CONFLICT (tenant_id, email) DO NOTHING`, demo.tenant.id, 'teacher@sxzj.edu.cn', demo.teacher.id);
    await run(`INSERT INTO users(id, tenant_id, email, name, dept, password_hash, account_type)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    demo.admin.id, demo.tenant.id, demo.admin.email, demo.admin.name, demo.admin.dept, hashPassword(demo.admin.password), demo.admin.roles.includes('admin') ? 'admin' : (demo.admin.roles.includes('teacher') ? 'teacher' : 'student'));
    for (const role of demo.admin.roles) await run('INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', demo.tenant.id, demo.admin.id, role);
    await run(`INSERT INTO users(id, tenant_id, email, name, dept, password_hash, account_type)
      VALUES (?, ?, ?, ?, ?, ?, 'student') ON CONFLICT(id) DO NOTHING`,
    demo.student.id, demo.tenant.id, demo.student.email, demo.student.name, demo.student.dept, hashPassword(demo.student.password));
    await run("INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, ?, 'student') ON CONFLICT DO NOTHING", demo.tenant.id, demo.student.id);

    for (const course of demo.courses) {
      await run(`INSERT INTO courses(id, tenant_id, owner_id, name, code, term, schedule, progress, start_date, total_weeks, review_week, exam_week)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
      course.id, demo.tenant.id, demo.teacher.id, course.name, course.code, course.term, course.schedule, course.progress,
      course.start_date || '2026-09-07', course.total_weeks || 16, course.review_week || 0, course.exam_week || 0);
      await run("INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES (?, ?, ?, 'teacher') ON CONFLICT DO NOTHING", demo.tenant.id, course.id, demo.teacher.id);
    }

    await run(`INSERT INTO colleges(id, tenant_id, name, code)
      SELECT 'college-' || substr(md5(u.tenant_id || ':' || btrim(u.dept)), 1, 24), u.tenant_id, btrim(u.dept), ''
      FROM users u WHERE u.tenant_id = ? AND btrim(u.dept) <> ''
      GROUP BY u.tenant_id, btrim(u.dept)
      ON CONFLICT (tenant_id, name) DO NOTHING`, demo.tenant.id);
    await run(`UPDATE users u SET college_id = c.id FROM colleges c
      WHERE u.tenant_id = ? AND c.tenant_id = u.tenant_id AND btrim(u.dept) = c.name AND u.college_id IS NULL`, demo.tenant.id);

    const classIds = new Map();
    const codes = [...new Set(students.map((student) => student.c))];
    for (const [index, code] of codes.entries()) {
      const id = `class-${String(index + 1).padStart(2, '0')}`;
      classIds.set(code, id);
      await run(`INSERT INTO classes(id, tenant_id, course_id, name, code) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING`, id, demo.tenant.id, 'course-101', `${code}班`, code);
    }

    const demoStudentClassId = classIds.values().next().value;
    await run("INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES (?, 'course-101', ?, 'student') ON CONFLICT DO NOTHING", demo.tenant.id, demo.student.id);
    if (demoStudentClassId) {
      await run('INSERT INTO class_members(tenant_id, class_id, user_id, student_no, course_id) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
        demo.tenant.id, demoStudentClassId, demo.student.id, 'DEMO-STUDENT', 'course-101');
    }

    for (const student of students) {
      const id = `student-${student.s}`;
      await run(`INSERT INTO users(id, tenant_id, email, name, dept, password_hash, account_type)
        VALUES (?, ?, ?, ?, ?, NULL, 'student') ON CONFLICT(id) DO NOTHING`,
      id, demo.tenant.id, `${student.s}@demo.xszj.local`, student.n, '');
      await run("INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, ?, 'student') ON CONFLICT DO NOTHING", demo.tenant.id, id);
      await run("INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES (?, 'course-101', ?, 'student') ON CONFLICT DO NOTHING", demo.tenant.id, id);
      await run('INSERT INTO class_members(tenant_id, class_id, user_id, student_no, course_id) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
        demo.tenant.id, classIds.get(student.c), id, student.s, 'course-101');
    }

    for (const group of meta.coursePlan.groups) {
      const groupId = `group-${group.id}`;
      await run(`INSERT INTO teaching_groups(id, tenant_id, course_id, name) VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING`, groupId, demo.tenant.id, 'course-101', group.name);
      for (const code of group.classes) {
        await run('INSERT INTO teaching_group_classes(tenant_id, group_id, class_id, course_id) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', demo.tenant.id, groupId, classIds.get(code), 'course-101');
      }
      const weekStart = Math.max(1, Number(group.weekStart) || 1);
      const weekEnd = Math.min(16, Number(group.weekEnd) || 16);
      for (let week = weekStart; week <= weekEnd; week += 1) {
        for (const [slot, label] of group.sessions.entries()) {
          const match = /周([一二三四五六日])(\d+)(?:-(\d+))?节/.exec(label);
          if (!match) continue;
          const day = '一二三四五六日'.indexOf(match[1]) + 1;
          const period = Number(match[2]);
          const [startTime, endTime] = sessionTimes(period);
          const date = sessionDate(week, day);
          const location = String(group.locations?.[slot] || '').trim();
          await run(`INSERT INTO course_sessions(id, tenant_id, course_id, group_id, starts_at, ends_at, location, type)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
          `session-${group.id}-${week}-${slot}`, demo.tenant.id, 'course-101', groupId,
          `${date}T${startTime}:00.000+08:00`, `${date}T${endTime}:00.000+08:00`, location, 'lesson');
        }
      }
    }

    for (const [code, classId] of classIds) {
      const early = code === '网络2401' || code === '网络2402';
      await run(`INSERT INTO exams(id, tenant_id, course_id, class_id, exam_at, label)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
      `exam-${classId}`, demo.tenant.id, 'course-101', classId,
      early ? '2026-11-30T08:00:00.000+08:00' : null,
      early ? '11月30日考试' : '12月28日后 · 时间待定');
    }

    for (const question of demo.questions) {
      const author = students[Number(question.id.split('-')[1]) % students.length];
      await run(`INSERT INTO questions(id, tenant_id, course_id, class_id, author_id, question, category, anonymous, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
      question.id, demo.tenant.id, 'course-101', classIds.get(author.c), `student-${author.s}`,
      question.question, question.category, question.anonymous ? 1 : 0, question.status, question.created_at);
      if (question.status === '已回答') {
        await run(`INSERT INTO answers(id, tenant_id, question_id, teacher_id, content) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(id) DO NOTHING`, `answer-${question.id}`, demo.tenant.id, question.id, demo.teacher.id,
          '建议结合统编教材相关章节梳理概念内涵，并在课堂讨论中进一步深化理解。');
        await run("UPDATE questions SET status = '已回答' WHERE id = ?", question.id);
      }
    }

    for (const material of demo.materials) {
      await run(`INSERT INTO materials(id, tenant_id, course_id, owner_id, title, chapter, angle, content, url, source, adopted, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
      material.id, demo.tenant.id, 'course-101', demo.teacher.id, material.title, material.chapter,
      material.angle, material.content, material.url, material.source, material.adopted ? 1 : 0, material.created_at);
    }

    for (const reminder of demo.reminders) {
      const recurrence = /每周/.test(reminder.schedule || '') ? 'weekly' : /每日/.test(reminder.schedule || '') ? 'daily' : '';
      await run(`INSERT INTO reminders(id, tenant_id, course_id, owner_id, kind, title, detail, enabled, schedule, recurrence)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
      reminder.id, demo.tenant.id, 'course-101', demo.teacher.id, reminder.kind,
      reminder.title, reminder.detail, reminder.enabled ? 1 : 0, reminder.schedule, recurrence);
    }

    for (const assignment of demo.assignments) {
      const firstClass = classIds.get(codes[0]);
      await run(`INSERT INTO assignments(id, tenant_id, course_id, class_id, title, chapter, requirements, due_at, rubric_json, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
      assignment.id, demo.tenant.id, 'course-101', firstClass, assignment.title, assignment.chapter,
      assignment.requirements, assignment.due_at, JSON.stringify(assignment.rubric), assignment.status);
      for (const [index, student] of students.slice(0, 4).entries()) {
        await run(`INSERT INTO submissions(id, tenant_id, assignment_id, user_id, content, status, score, feedback)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
        `submission-${index + 1}`, demo.tenant.id, assignment.id, `student-${student.s}`,
        '围绕共同富裕主题，结合课程理论与权威时政材料展开分析。',
        index < 2 ? 'reviewed' : 'needs_revision', index < 2 ? 92 - index * 4 : null,
        index < 2 ? '论证链条完整，材料结合充分。' : '建议补充理论框架并细化材料分析。');
      }
    }

    const importedAttendance = await get("SELECT id FROM attendance WHERE tenant_id = ? AND course_id = 'course-101' AND source_key <> '' LIMIT 1", demo.tenant.id);
    if (!importedAttendance) {
      for (const [index, record] of attendance.entries()) {
        await run(`INSERT INTO attendance(id, tenant_id, course_id, class_id, date, class_name, course_name, expected, present, absent_ids, remark)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
        `attendance-${index + 1}`, demo.tenant.id, 'course-101', classIds.get(record.c), record.d,
        `${record.c}班`, record.course, record.a, record.p, record.abs, record.r);
      }
    }

    const eventTypes = ['preview', 'question', 'debate', 'review', 'attendance'];
    const chapters = ['第二章 以中国式现代化全面推进中华民族伟大复兴', '第六章 推动高质量发展', '第四章 坚持以人民为中心'];
    for (const [studentIndex, student] of students.slice(0, 24).entries()) {
      for (let index = 0; index < 8; index += 1) {
        const date = new Date(Date.now() - (index + 1) * 86400000).toISOString();
        await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
        `event-${studentIndex}-${index}`, demo.tenant.id, 'course-101', `student-${student.s}`,
        eventTypes[(studentIndex + index) % eventTypes.length], chapters[(studentIndex + index) % chapters.length],
        JSON.stringify({ score: 60 + ((studentIndex * 7 + index * 11) % 35) }), date);
      }
    }
    for (let index = 0; index < 12; index += 1) {
      const date = new Date(Date.now() - (index + 1) * 86400000).toISOString();
      await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
      `event-demo-${index}`, demo.tenant.id, 'course-101', demo.teacher.id,
      eventTypes[index % eventTypes.length], chapters[index % chapters.length],
      JSON.stringify({ score: 72 + (index % 5) * 4 }), date);
    }

    const managedDocuments = knowledge.documents?.length ? knowledge.documents : [{
      id: 'kb-doc-2023', courseId: 'course-101', title: '习近平新时代中国特色社会主义思想概论统编课件',
      sourceType: 'courseware', sourceFile: knowledge.meta.source, version: '2023', checksum: 'seed-2023', passageCount: knowledge.passages.length,
    }];
    const managedIds = managedDocuments.map((document) => document.id);
    await run("UPDATE knowledge_documents SET status = 'archived' WHERE tenant_id = ? AND id = 'kb-doc-2023'", demo.tenant.id);
    for (const document of managedDocuments) {
      const sourceKey = document.sourceFile || document.title;
      const previous = await get('SELECT checksum FROM knowledge_documents WHERE id = ? AND tenant_id = ?', document.id, demo.tenant.id);
      await run(`INSERT INTO knowledge_documents(id, tenant_id, course_id, title, source, version, status, checksum, source_type, source_key)
        VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET title = excluded.title, source = excluded.source, version = excluded.version,
          status = 'active', checksum = excluded.checksum, source_type = excluded.source_type, source_key = excluded.source_key`,
      document.id, demo.tenant.id, document.courseId || 'course-101', document.title, document.sourceFile || document.title,
      document.version || '', document.checksum || '', document.sourceType || 'courseware', sourceKey);
      const documentPassages = knowledge.documents?.length ? knowledge.passages.filter((passage) => passage.documentId === document.id) : knowledge.passages;
      const currentCount = (await get('SELECT COUNT(*) AS count FROM knowledge_passages WHERE document_id = ?', document.id))?.count || 0;
      if (previous?.checksum === (document.checksum || '') && currentCount === documentPassages.length) continue;
      await run('DELETE FROM knowledge_passages WHERE document_id = ?', document.id);
      for (let offset = 0; offset < documentPassages.length; offset += 100) {
        const batch = documentPassages.slice(offset, offset + 100);
        const values = batch.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(',');
        const params = batch.flatMap((passage) => [
          passage.id, demo.tenant.id, document.id, passage.chapter || passage.title || '', passage.title || '', Number(passage.slide) || 0,
          passage.text, passage.section || '', passage.locator || '', passage.code || '', Number(passage.chunkIndex) || 0,
          passage.quality || 'source',
        ]);
        await run(`INSERT INTO knowledge_passages(id, tenant_id, document_id, chapter, title, slide, text, section, locator, chapter_code, chunk_index, quality)
          VALUES ${values}`, ...params);
      }
    }
    if (managedIds.length) {
      const placeholders = managedIds.map(() => '?').join(',');
      await run(`UPDATE knowledge_documents SET status = 'archived' WHERE tenant_id = ? AND id LIKE 'kb-src-%' AND id NOT IN (${placeholders})`, demo.tenant.id, ...managedIds);
    }

    // Current news is populated only by scripts/news/fetch.mjs, not fixed sample headlines.

    await run(`INSERT INTO chat_sessions(id, tenant_id, course_id, user_id, kind, title)
      VALUES ('chat-demo-qa', ?, 'course-101', ?, 'qa', '课程答疑')
      ON CONFLICT(id) DO NOTHING`, demo.tenant.id, demo.teacher.id);
    await run(`INSERT INTO chat_messages(id, tenant_id, session_id, role, content, sources_json) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING`, 'chat-msg-1', demo.tenant.id, 'chat-demo-qa', 'assistant',
      '你好！我是新思助教，可以帮你解答课程相关问题，也可以回答实践报告要求、提交规范等事务性问题。', '[]');
    await run(`INSERT INTO chat_sessions(id, tenant_id, course_id, user_id, kind, title)
      VALUES ('chat-demo-debate', ?, 'course-101', ?, 'debate', '共同富裕专题')
      ON CONFLICT(id) DO NOTHING`, demo.tenant.id, demo.teacher.id);
    await run(`INSERT INTO chat_messages(id, tenant_id, session_id, role, content, sources_json) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING`, 'chat-msg-2', demo.tenant.id, 'chat-demo-debate', 'assistant',
      '关于“效率与公平哪个更应优先”，请先用 2-3 句话说明你的初始立场和理由。', '[]');
    await run(`INSERT INTO chat_messages(id, tenant_id, session_id, role, content, sources_json) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING`, 'chat-msg-3', demo.tenant.id, 'chat-demo-debate', 'user',
      '我认为当前应该效率优先，因为只有先把“蛋糕”做大，才有条件谈分配公平。', '[]');

    const seedNotes = [
      { id:'note-modernization', title:'中国式现代化', folder:'第二章 以中国式现代化全面推进中华民族伟大复兴', tags:['核心概念','现代化'], content:'# 中国式现代化\n\n中国式现代化是人口规模巨大的现代化，是全体人民共同富裕的现代化。\n\n## 关联\n- [[高质量发展]]\n- [[以人民为中心]]\n\n## 课堂问题\n如何理解中国式现代化与西方现代化的根本区别？' },
      { id:'note-development', title:'高质量发展', folder:'第六章 推动高质量发展', tags:['核心概念','经济'], content:'# 高质量发展\n\n高质量发展是全面建设社会主义现代化国家的首要任务。\n\n## 关键关系\n- [[新发展理念]]\n- [[新质生产力]]\n- [[中国式现代化]]' },
      { id:'note-people', title:'以人民为中心', folder:'第四章 坚持以人民为中心', tags:['价值立场','人民'], content:'# 以人民为中心\n\n坚持人民至上，把实现人民对美好生活的向往作为现代化建设的出发点和落脚点。\n\n## 关联\n- [[共同富裕]]\n- [[中国式现代化]]' },
      { id:'note-new-productive-forces', title:'新质生产力', folder:'第六章 推动高质量发展', tags:['生产力','科技'], content:'# 新质生产力\n\n以科技创新为主导，推动产业深度转型升级，形成高效能、高质量的生产力。\n\n## 关联\n- [[高质量发展]]\n- [[教育科技人才]]' },
      { id:'note-common-prosperity', title:'共同富裕', folder:'第四章 坚持以人民为中心', tags:['共同富裕','分配'], content:'# 共同富裕\n\n共同富裕不是同步富裕，也不是平均主义，要在高质量发展中促进共同富裕。\n\n## 关联\n- [[以人民为中心]]\n- [[效率与公平]]' },
    ];
    for (const note of seedNotes) {
      await run(`INSERT INTO knowledge_notes(id, tenant_id, course_id, title, content_md, tags_json, folder, created_by)
        VALUES (?, ?, 'course-101', ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
      note.id, demo.tenant.id, note.title, note.content, JSON.stringify(note.tags), note.folder, demo.teacher.id);
    }
    const noteIdByTitle = new Map(seedNotes.map((note) => [note.title, note.id]));
    for (const note of knowledge.notes || []) {
      const existing = await get('SELECT id, updated_at, created_at FROM knowledge_notes WHERE tenant_id = ? AND course_id = ? AND title = ?', demo.tenant.id, 'course-101', note.title);
      let noteId = noteIdByTitle.get(note.title) || existing?.id;
      if (!noteId) {
        noteId = note.id;
        await run(`INSERT INTO knowledge_notes(id, tenant_id, course_id, title, content_md, tags_json, folder, created_by)
          VALUES (?, ?, 'course-101', ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
        noteId, demo.tenant.id, note.title, note.content, JSON.stringify(note.tags || []), note.folder || '课程知识库', demo.teacher.id);
      } else if ((noteId.startsWith('note-kb-') || seedNotes.some((item) => item.id === noteId)) && existing?.updated_at === existing?.created_at) {
        await run(`UPDATE knowledge_notes SET content_md = ?, tags_json = ?, folder = ? WHERE id = ? AND tenant_id = ?`,
        note.content, JSON.stringify(note.tags || []), note.folder || '课程知识库', noteId, demo.tenant.id);
      }
      noteIdByTitle.set(note.title, noteId);
      await run('DELETE FROM knowledge_note_sources WHERE note_id = ? AND managed = 1', noteId);
      for (const sourceId of note.sourcePassageIds || []) {
        const source = await get(`SELECT p.locator, p.title, d.title AS document_title FROM knowledge_passages p
          JOIN knowledge_documents d ON d.id = p.document_id
          WHERE p.id = ? AND d.tenant_id = ?`, sourceId, demo.tenant.id);
        if (!source) continue;
        await run(`INSERT INTO knowledge_note_sources(id, tenant_id, note_id, source_type, source_id, label, managed)
          VALUES (?, ?, ?, 'passage', ?, ?, 1) ON CONFLICT(note_id, source_type, source_id) DO UPDATE SET label = excluded.label, managed = 1`,
        newId(), demo.tenant.id, noteId, sourceId, `${source.document_title}·${source.locator || source.title}`);
      }
    }
    if (knowledge.notes?.length) {
      const titlePlaceholders = knowledge.notes.map(() => '?').join(',');
      await run(`DELETE FROM knowledge_notes WHERE tenant_id = ? AND id LIKE 'note-kb-%' AND updated_at = created_at
        AND title NOT IN (${titlePlaceholders})`, demo.tenant.id, ...knowledge.notes.map((note) => note.title));
    }
    const noteLinks = [
      ['note-modernization','note-development'], ['note-modernization','note-people'],
      ['note-development','note-new-productive-forces'], ['note-people','note-common-prosperity'],
    ];
    for (const [index, [source, target]] of noteLinks.entries()) await run(`INSERT INTO knowledge_links(id, tenant_id, source_id, target_id, label)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`, `note-link-${index + 1}`, demo.tenant.id, source, target, '相关概念');
    for (const link of Array.isArray(knowledge.noteLinks) ? knowledge.noteLinks : []) {
      const [source, target] = Array.isArray(link) ? link : [link?.source, link?.target];
      if (!source || !target) continue;
      const sourceId = noteIdByTitle.get(source);
      const targetId = noteIdByTitle.get(target);
      if (sourceId && targetId && sourceId !== targetId) {
        await run(`INSERT INTO knowledge_links(id, tenant_id, source_id, target_id, label) VALUES (?, ?, ?, ?, '双向链接')
          ON CONFLICT(source_id, target_id) DO UPDATE SET label = excluded.label`, newId(), demo.tenant.id, sourceId, targetId);
      }
    }
    await run(`INSERT INTO knowledge_note_materials(tenant_id, note_id, material_id) VALUES ('demo', 'note-development', 'material-301') ON CONFLICT DO NOTHING`);
    await run(`INSERT INTO knowledge_note_materials(tenant_id, note_id, material_id) VALUES ('demo', 'note-common-prosperity', 'material-302') ON CONFLICT DO NOTHING`);
    await run(`DELETE FROM knowledge_note_sources source WHERE source.tenant_id = ? AND source.source_type = 'passage'
      AND NOT EXISTS (SELECT 1 FROM knowledge_passages passage WHERE passage.tenant_id = source.tenant_id AND passage.id = source.source_id)`, demo.tenant.id);
    await run('SET CONSTRAINTS note_sources_passage_fk IMMEDIATE');

    await upsertMeta('courseChapters', meta.courseChapters);
    if (meta.schoolName) await upsertMeta('schoolName', meta.schoolName);
    if (meta.defaultRubric) await upsertMeta('defaultRubric', meta.defaultRubric);
    await upsertMeta('paperTypes', meta.paperTypes);
    await upsertMeta('authoritySources', meta.authoritySources);
    await upsertMeta('coursePlan', meta.coursePlan);
    await upsertMeta('debateTopics', [
      ['共同富裕专题', '效率与公平在当前阶段哪个更应优先？'],
      ['中国式现代化专题', '中国式现代化与西方现代化的根本区别是什么？'],
      ['高质量发展专题', '新质生产力是否会扩大发展差距？'],
    ]);
    await upsertMeta('suggestedQuestions', [
      '实践报告有什么要求？', '什么时候提交报告？', '中国式现代化的本质要求是什么？', '如何区分高质量发展与高速增长？',
    ]);
    await upsertMeta('previewQuestions', [      { key:'pq1', name:'基础理解题', items:[
        { q:'什么是高质量发展？它和高速增长有何不同？', tag:'基础 · 概念理解', selected:false },
        { q:'新发展理念包含哪五个方面？', tag:'基础 · 概念记忆', selected:false },
        { q:'为什么创新是引领发展的第一动力？', tag:'基础 · 原理理解', selected:false },
        { q:'高质量发展首要任务是什么？', tag:'基础 · 概念记忆', selected:false },
      ]},
      { key:'pq2', name:'时政关联题', items:[
        { q:'结合最近的新闻，高质量发展体现在哪些民生领域？', tag:'时政 · 材料分析', selected:false },
        { q:'“新质生产力”与高质量发展是什么关系？', tag:'时政 · 概念关联', selected:false },
        { q:'如何看待当前经济形势与高质量发展方向？', tag:'时政 · 综合分析', selected:false },
      ]},
      { key:'pq3', name:'思辨讨论题', items:[
        { q:'高质量发展会不会牺牲公平？', tag:'思辨 · 价值讨论', selected:false },
        { q:'为什么说高质量发展是全面建设社会主义现代化国家的首要任务？', tag:'思辨 · 理论论证', selected:false },
      ]},
    ]);
    await upsertMeta('knowledgeMeta', knowledge.meta);
    await upsertMeta('knowledgeChapters', knowledge.chapters);
    await upsertMeta('systemPrompts', {
      qa: '你是高校马克思主义学院课程教学智能体“新思助教”。回答须准确、正面、简洁，紧扣《习近平新时代中国特色社会主义思想概论》课程内容。涉及重要论述时注明出处但不得编造原文；不涉及具体政策数字时不要杜撰。若问题超出课程范围，说明情况并建议学生咨询老师。用中文回答，不输出 HTML 标签。',
      debate: '你是思政课“反驳式问答”思辨助教。针对学生的观点，用苏格拉底式追问引导其完善论证，每次回应2-4句话：先肯定合理之处，再提出一个基于理论或事实的反驳角度，最后抛出一个追问。立场须符合主流价值观，语言平和、有启发性。用中文回答，不输出HTML标签。',
      paper: '你是高校《习近平新时代中国特色社会主义思想概论》课程的命题教师。立场正确、表述规范，依据统编教材与权威论述，不编造具体统计数字、不杜撰领导人原文。严格输出 JSON。',
    });
    for (const row of await all("SELECT key, value_json FROM app_meta WHERE tenant_id = 'default'")) {
      await run(`INSERT INTO app_meta(tenant_id, key, value_json, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(tenant_id, key) DO NOTHING`, demo.tenant.id, row.key, row.value_json, now());
    }
    const attendanceCount = await get("SELECT COUNT(*) AS count FROM attendance WHERE tenant_id = ? AND course_id = 'course-101'", demo.tenant.id);
    return {
      tenant: demo.tenant.slug,
      students: students.length,
      classes: classIds.size,
      attendance: Number(attendanceCount?.count || 0),
      knowledgePassages: knowledge.passages.length,
      news: 0,
    };
  });
}

export async function databaseSummary() {
  const tables = ['tenants', 'users', 'courses', 'classes', 'questions', 'materials', 'attendance', 'attendance_records', 'learning_events', 'knowledge_passages', 'knowledge_notes', 'news_items'];
  const counts = await Promise.all(tables.map(async (table) => [table, Number((await get(`SELECT COUNT(*) AS count FROM ${table}`))?.count || 0)]));
  return Object.fromEntries(counts);
}

export async function hasDemoData() {
  return Boolean(await get("SELECT id FROM tenants WHERE id = 'demo'"));
}

export async function appliedMigrations() {
  return await all('SELECT version, name, applied_at FROM schema_migrations ORDER BY version');
}

export async function resetDemoData() {
  return seedDatabase({ force: true });
}

async function assertSchemaCurrent() {
  const state = await get("SELECT to_regclass('schema_migrations') IS NOT NULL AS exists");
  if (!state?.exists) throw new Error('生产数据库尚未初始化；请先运行 npm run db:migrate。');
  const applied = new Set((await all('SELECT version FROM schema_migrations')).map((row) => row.version));
  const files = fs.readdirSync(path.join(projectRoot, 'server', 'migrations')).filter((file) => file.endsWith('.sql')).sort();
  const known = new Set(files.map((file) => file.split('_')[0]));
  const unknown = [...applied].filter((version) => !known.has(version));
  if (unknown.length) throw new Error('数据库包含当前代码不认识的迁移版本：' + unknown.join(', ') + '。请先协调发布版本。');
  const pending = files.filter((file) => !applied.has(file.split('_')[0]));
  if (pending.length) throw new Error(`生产数据库存在未执行迁移：${pending.join(', ')}。请在发布流程运行 npm run db:migrate。`);
}

export async function bootstrapProductionAdmin({ email, password, name = '系统管理员' } = {}) {
  if (config.nodeEnv !== 'production') throw new Error('首个生产管理员引导仅允许 NODE_ENV=production。');
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(normalizedEmail)) throw new Error('INITIAL_ADMIN_EMAIL 格式无效。');
  if (String(password || '').length < 16) throw new Error('INITIAL_ADMIN_PASSWORD 至少需要 16 个字符。');
  await assertSchemaCurrent();
  return await transaction(async () => {
    await run(`INSERT INTO tenants(id, name, slug, is_demo) VALUES ('default', '默认学校', 'default', 0) ON CONFLICT (id) DO NOTHING`);
    const tenant = await get("SELECT is_demo FROM tenants WHERE id = 'default'");
    if (!tenant || tenant.is_demo) throw new Error('default 租户不是正式租户，拒绝创建正式管理员。');
    await run('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', 'production-admin:' + normalizedEmail);
    const existing = await get('SELECT id, tenant_id, account_type FROM users WHERE lower(email) = lower(?)', normalizedEmail);
    if (existing) {
      if (existing.tenant_id !== 'default' || existing.account_type !== 'admin') {
        throw new Error('该邮箱已被其他账号占用，不会自动提升现有账号权限。');
      }
      return { created: false, userId: existing.id };
    }
    const userId = newId();
    await run(`INSERT INTO users(id, tenant_id, email, name, dept, password_hash, status, account_type)
      VALUES (?, 'default', ?, ?, '', ?, 'active', 'admin')`, userId, normalizedEmail, String(name).trim().slice(0, 120) || '系统管理员', hashPassword(password));
    await run("INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, ?, 'admin')", 'default', userId);
    await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
      VALUES (?, 'default', ?, 'bootstrap', 'users', ?, '{"role":"admin"}')`, newId(), userId, userId);
    return { created: true, userId };
  });
}

export async function ensureDatabase() {
  if (config.nodeEnv === 'production') {
    await assertSchemaCurrent();
    const demoTenant = await get('SELECT id FROM tenants WHERE is_demo = 1 LIMIT 1');
    if (demoTenant) throw new Error('生产数据库仍有演示租户/账号；请在部署前备份并完成显式演示数据清理。');
    const ready = await get(`SELECT u.id FROM users u
      WHERE u.tenant_id = 'default' AND u.status = 'active' AND u.account_type = 'admin' LIMIT 1`);
    if (!ready) throw new Error('生产环境尚无正式管理员；请先设置 INITIAL_ADMIN_EMAIL / INITIAL_ADMIN_PASSWORD 并运行 npm run db:bootstrap-admin。');
    return [];
  }
  const applied = await migrate();
  if (!await hasDemoData()) await seedDatabase();
  return applied;
}

export async function openDatabaseInfo() {
  const connection = await get('SELECT current_database() AS database, current_user AS user, version() AS version');
  const initialized = await get("SELECT to_regclass('schema_migrations') IS NOT NULL AS initialized");
  return {
    ...connection,
    summary: initialized?.initialized ? await databaseSummary() : {},
    migrations: initialized?.initialized ? await appliedMigrations() : [],
  };
}
