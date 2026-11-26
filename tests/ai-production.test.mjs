import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { config } from '../server/config.mjs';
import { HttpError } from '../server/auth.mjs';
import { closeDb } from '../server/db.mjs';
import { aiSearchKnowledge, analyzeKnowledge, analyzePaper, chat, generatePaper, providerInfo, reviewSubmission, suggestFollowUpQuestions } from '../server/services/ai.mjs';
import { shouldSearchWeb } from '../server/services/minimax-search.mjs';

const user = { id: 'test-user', tenantId: 'test-tenant', accountType: 'teacher' };
const paper = { single: [{ stem: '测试题干', options: ['A. 正确', 'B. 错误'], answer: 'A' }] };
const aiConfigKeys = [
  'nodeEnv', 'aiProvider', 'aiBaseUrl', 'aiApiKey', 'aiModel',
  'aiMaxTokens', 'aiTimeoutMs',
  'minimaxBaseUrl', 'minimaxApiHost', 'minimaxSearchUrl', 'minimaxApiKey', 'minimaxModel', 'minimaxEffort',
  'qoderAiEndpoint', 'qoderAiApiKey', 'qoderAiModel',
];

function useAiConfig(t, values) {
  const previous = Object.fromEntries(aiConfigKeys.map((key) => [key, config[key]]));
  Object.assign(config, values);
  t.after(() => Object.assign(config, previous));
}

function isAiNotConfigured(error) {
  assert.ok(error instanceof HttpError);
  assert.equal(error.status, 503);
  assert.equal(error.code, 'AI_NOT_CONFIGURED');
  return true;
}

function rejectDatabaseAndNetwork(t) {
  const calls = { database: 0, network: 0 };
  t.mock.method(pg.Pool.prototype, 'query', async () => {
    calls.database += 1;
    throw new Error('AI 未配置时不应访问数据库');
  });
  t.mock.method(globalThis, 'fetch', async () => {
    calls.network += 1;
    throw new Error('AI 未配置时不应访问模型服务');
  });
  return calls;
}

async function assertAllAiRequestsReject() {
  await assert.rejects(() => chat({ user, messages: [{ role: 'user', content: '测试问题' }] }), isAiNotConfigured);
  await assert.rejects(() => generatePaper({ user, course: '测试课程', term: '2026-2027', counts: { single: 1 } }), isAiNotConfigured);
  await assert.rejects(() => reviewSubmission({ user, submissionId: 'test-submission' }), isAiNotConfigured);
  await assert.rejects(() => analyzeKnowledge({ user, content: '测试知识点内容' }), isAiNotConfigured);
  await assert.rejects(() => analyzePaper({ user, paper }), isAiNotConfigured);
}

test.after(() => closeDb());

test('生产 auto 无真实凭据时所有 AI 请求明确返回 503', async (t) => {
  useAiConfig(t, {
    nodeEnv: 'production', aiProvider: 'auto',
    qoderAiEndpoint: '   ', qoderAiApiKey: '   ', aiApiKey: '   ', minimaxApiKey: '   ',
  });
  const calls = rejectDatabaseAndNetwork(t);
  await assertAllAiRequestsReject();
  assert.deepEqual(calls, { database: 0, network: 0 });
  const info = providerInfo();
  assert.equal(info.provider, 'demo');
  assert.equal(info.configured, false);
  assert.deepEqual(info.available, ['qoder', 'minimax', 'openai']);
});

test('生产显式 demo 被拒绝且不会产生回答、组卷或评分', async (t) => {
  useAiConfig(t, {
    nodeEnv: 'production', aiProvider: 'demo',
    qoderAiEndpoint: 'https://qoder.example.edu.cn/v1', qoderAiApiKey: 'unused-key', aiApiKey: 'unused-key',
  });
  const calls = rejectDatabaseAndNetwork(t);
  await assertAllAiRequestsReject();
  assert.deepEqual(calls, { database: 0, network: 0 });
  assert.equal(providerInfo().configured, false);
  assert.ok(!providerInfo().available.includes('demo'));
});

test('生产显式真实 provider 缺少必要凭据时同样返回 503', async (t) => {
  useAiConfig(t, { nodeEnv: 'production', aiProvider: 'qoder', qoderAiEndpoint: '', qoderAiApiKey: '' });
  await assert.rejects(() => analyzePaper({ user, paper }), isAiNotConfigured);
  assert.equal(providerInfo().configured, false);

  config.aiProvider = 'openai';
  config.aiApiKey = '';
  await assert.rejects(() => analyzePaper({ user, paper }), isAiNotConfigured);
  assert.equal(providerInfo().configured, false);

  config.aiProvider = 'minimax';
  config.minimaxApiKey = '';
  await assert.rejects(() => analyzePaper({ user, paper }), isAiNotConfigured);
  assert.equal(providerInfo().configured, false);
});

test('providerInfo 只把具备必要凭据的真实 provider 标记为已配置', (t) => {
  useAiConfig(t, {
    nodeEnv: 'production', aiProvider: 'auto',
    qoderAiEndpoint: '', qoderAiApiKey: '', aiApiKey: '', minimaxApiKey: '',
  });
  config.qoderAiEndpoint = 'https://qoder.example.edu.cn/v1';
  config.qoderAiApiKey = 'qoder-key';
  assert.deepEqual(providerInfo(), {
    provider: 'qoder', model: config.qoderAiModel, configured: true, available: ['qoder', 'minimax', 'openai'], models: [],
  });

  config.qoderAiApiKey = '';
  config.aiApiKey = 'openai-key';
  assert.equal(providerInfo().provider, 'openai');
  assert.equal(providerInfo().configured, true);
});

test('minimax Token Plan 使用 Anthropic 消息协议并返回真实文本', async (t) => {
  useAiConfig(t, {
    nodeEnv: 'test', aiProvider: 'minimax',
    minimaxBaseUrl: 'https://api.minimax.cn/anthropic', minimaxApiKey: 'test-minimax-key',
    minimaxModel: 'MiniMax-M3.1-Flash', minimaxEffort: 'low', aiMaxTokens: 4096,
  });
  let captured = null;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    captured = { url, headers: options.headers, body: JSON.parse(options.body) };
    return {
      ok: true, status: 200,
      json: async () => ({
        content: [{ type: 'thinking', thinking: 'internal' }, { type: 'text', text: 'TOKEN_PLAN_OK' }],
        usage: { input_tokens: 10, output_tokens: 3 },
      }),
    };
  });
  t.mock.method(pg.Pool.prototype, 'query', async (sql) => {
    if (sql.includes('FROM app_meta')) return { rows: [], rowCount: 0 };
    if (sql.includes('SELECT c.id FROM courses')) return { rows: [], rowCount: 0 };
    if (sql.includes('INSERT INTO ai_requests') || sql.includes('INSERT INTO learning_events')) return { rows: [], rowCount: 1 };
    throw new Error(`测试未模拟的数据库查询：${sql}`);
  });

  const answer = await chat({ user, messages: [{ role: 'user', content: '测试 Token Plan' }] });
  assert.equal(captured.url, 'https://api.minimax.cn/anthropic/v1/messages');
  assert.equal(captured.headers.Authorization, 'Bearer test-minimax-key');
  assert.equal(captured.headers['anthropic-version'], '2023-06-01');
  assert.equal(captured.body.model, 'MiniMax-M3.1-Flash');
  assert.equal(captured.body.max_tokens, 4096);
  assert.equal(captured.body.output_config.effort, 'low');
  assert.equal(answer.provider, 'minimax');
  assert.equal(answer.content, 'TOKEN_PLAN_OK');
  assert.equal(answer.thinking, 'internal');
});

test('联网检索只在需要实时外部信息时触发', () => {
  assert.equal(shouldSearchWeb('中国式现代化的本质要求是什么'), false);
  assert.equal(shouldSearchWeb('高质量发展包括哪些方面'), false);
  assert.equal(shouldSearchWeb('搜索今天教育领域的最新新闻'), true);
  assert.equal(shouldSearchWeb('查一下量子计算目前有什么进展'), true);
  assert.equal(shouldSearchWeb('2026年思政课建设有哪些新政策'), true);
});

test('MiniMax Token Plan 联网检索结果进入回答并保留真实思考链', async (t) => {
  useAiConfig(t, {
    nodeEnv: 'test', aiProvider: 'minimax',
    minimaxBaseUrl: 'https://api.minimax.cn/anthropic',
    minimaxSearchUrl: 'https://api.minimax.cn/v1/coding_plan/search',
    minimaxApiKey: 'test-minimax-key', minimaxModel: 'MiniMax-M3.1-Flash',
    minimaxEffort: 'medium', aiMaxTokens: 4096,
  });
  let searchRequest = null;
  let aiRequest = null;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).endsWith('/v1/coding_plan/search')) {
      searchRequest = { url: String(url), headers: options.headers, body: JSON.parse(options.body) };
      return {
        ok: true, status: 200,
        json: async () => ({
          organic: [
            { title: '量子计算研究取得新进展', link: 'https://news.example.edu/quantum', snippet: '研究团队完成新一轮量子计算原型机验证。', date: '2026/11/27 09:00:00' },
            { title: '无效链接', link: 'javascript:alert(1)', snippet: '应被过滤', date: '2026/11/27' },
            { title: '带凭据链接', link: 'https://user:pass@news.example.edu/private', snippet: '应被过滤', date: '2026/11/27' },
            { title: '量子计算研究取得新进展', link: 'https://news.example.edu/quantum', snippet: '重复结果', date: '2026/11/27' },
          ],
          base_resp: { status_code: 0, status_msg: 'success' },
        }),
      };
    }
    aiRequest = { url: String(url), body: JSON.parse(options.body) };
    return {
      ok: true, status: 200,
      json: async () => ({
        content: [
          { type: 'thinking', thinking: '需要先核对联网检索结果的日期，再给出结论。' },
          { type: 'text', text: '据联网检索，量子计算研究取得新进展。' },
        ],
        usage: { input_tokens: 40, output_tokens: 12 },
      }),
    };
  });
  t.mock.method(pg.Pool.prototype, 'query', async (sql) => {
    if (sql.includes('INSERT INTO ai_requests') || sql.includes('INSERT INTO learning_events')) return { rows: [], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });

  const answer = await chat({ user, messages: [{ role: 'user', content: '查一下量子计算目前有什么进展' }] });
  assert.match(searchRequest.body.q, /量子计算/);
  assert.match(searchRequest.body.q, /\d{4}年/);
  assert.equal(searchRequest.headers.Authorization, 'Bearer test-minimax-key');
  assert.ok(aiRequest.body.system.includes('【联网检索结果·真实网页】'));
  assert.ok(aiRequest.body.system.includes('量子计算研究取得新进展'));
  assert.ok(!aiRequest.body.system.includes('javascript:alert(1)'));
  assert.ok(!aiRequest.body.system.includes('user:pass@news.example.edu'));
  assert.equal(aiRequest.body.system.match(/量子计算研究取得新进展/g).length, 1);
  assert.equal(answer.content, '据联网检索，量子计算研究取得新进展。');
  assert.equal(answer.thinking, '需要先核对联网检索结果的日期，再给出结论。');
  assert.equal(answer.webSearch.used, true);
  const webSource = answer.sources.find((source) => source && source.kind === 'web');
  assert.equal(webSource.url, 'https://news.example.edu/quantum');
  assert.match(webSource.label, /量子计算研究取得新进展/);
});

test('知识库 AI 检索只返回当前课程真实知识点与关键词', async (t) => {
  useAiConfig(t, {
    nodeEnv: 'test', aiProvider: 'minimax',
    minimaxBaseUrl: 'https://api.minimax.cn/anthropic', minimaxApiKey: 'test-minimax-key',
    minimaxModel: 'MiniMax-M3.1-Flash', minimaxEffort: 'medium', aiMaxTokens: 4096,
  });
  let captured = null;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    captured = { url: String(url), body: JSON.parse(options.body) };
    return {
      ok: true, status: 200,
      json: async () => ({
        content: [{ type: 'text', text: '{"noteIds":["note-1","missing-note"],"keywords":["新质生产力","科技创新"],"summary":"聚焦新质生产力的科技创新内涵。"}' }],
        usage: { input_tokens: 50, output_tokens: 20 },
      }),
    };
  });
  t.mock.method(pg.Pool.prototype, 'query', async (sql) => {
    if (sql.includes('SELECT c.id FROM courses')) return { rows: [{ id: 'course-101' }], rowCount: 1 };
    if (sql.includes('FROM knowledge_notes n')) return { rows: [{
      id: 'note-1', course_id: 'course-101', title: '新质生产力', content_md: '# 新质生产力\n以科技创新为主导。',
      tags_json: '["生产力","科技"]', folder: '第六章 推动高质量发展', created_by: 'test-user',
      created_at: '2026-11-28T00:00:00.000Z', updated_at: '2026-11-28T00:00:00.000Z',
    }], rowCount: 1 };
    if (sql.includes('FROM app_meta') || sql.includes('INSERT INTO ai_requests')) return { rows: [], rowCount: 1 };
    throw new Error(`测试未模拟的数据库查询：${sql}`);
  });
  const result = await aiSearchKnowledge({ user, query: '哪里讲了新质生产力与科技创新的关系', courseId: 'course-101' });
  assert.equal(captured.url, 'https://api.minimax.cn/anthropic/v1/messages');
  assert.ok(captured.body.messages[0].content[0].text.includes('新质生产力'));
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].id, 'note-1');
  assert.deepEqual(result.keywords, ['新质生产力', '科技创新']);
  assert.match(result.summary, /新质生产力/);
  assert.equal(result.provider, 'minimax');
});

test('会话追问建议按当前对话生成并清理编号与重复项', async (t) => {
  useAiConfig(t, {
    nodeEnv: 'test', aiProvider: 'minimax',
    minimaxBaseUrl: 'https://api.minimax.cn/anthropic', minimaxApiKey: 'test-minimax-key',
    minimaxModel: 'MiniMax-M3.1-Flash', minimaxEffort: 'medium', aiMaxTokens: 4096,
  });
  let captured = null;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    captured = { url, body: JSON.parse(options.body) };
    return {
      ok: true, status: 200,
      json: async () => ({
        content: [{ type: 'text', text: '1. 高质量发展包括哪些方面？\n2. 高质量发展包括哪些方面？\n3. 新质生产力如何形成？\n- 怎样理解新发展理念？\n4. “四唯”现象会造成哪些负面影响？' }],
        usage: { input_tokens: 20, output_tokens: 8 },
      }),
    };
  });
  t.mock.method(pg.Pool.prototype, 'query', async (sql) => {
    if (sql.includes('FROM app_meta')) return { rows: [], rowCount: 0 };
    if (sql.includes('INSERT INTO ai_requests')) return { rows: [], rowCount: 1 };
    throw new Error(`测试未模拟的数据库查询：${sql}`);
  });

  const items = await suggestFollowUpQuestions({
    user,
    fallback: ['默认追问？'],
    messages: [
      { role: 'user', content: '什么是高质量发展' },
      { role: 'assistant', content: '高质量发展是全面建设社会主义现代化国家的首要任务。' },
    ],
  });
  assert.deepEqual(items, [
    '高质量发展包括哪些方面？',
    '新质生产力如何形成？',
    '怎样理解新发展理念？',
    '“四唯”现象会造成哪些负面影响？',
  ]);
  assert.equal(captured.url, 'https://api.minimax.cn/anthropic/v1/messages');
  assert.equal(captured.body.output_config.effort, 'low');
  assert.equal(captured.body.max_tokens, 400);
  assert.ok(captured.body.system.includes('追问建议生成器'));
  const transcript = captured.body.messages[0].content[0].text;
  assert.ok(transcript.includes('什么是高质量发展'));
  assert.ok(transcript.includes('高质量发展是全面建设社会主义现代化国家的首要任务'));
});

test('教师会话追问建议使用教学助手语境', async (t) => {
  useAiConfig(t, {
    nodeEnv: 'test', aiProvider: 'minimax',
    minimaxBaseUrl: 'https://api.minimax.cn/anthropic', minimaxApiKey: 'test-minimax-key',
    minimaxModel: 'MiniMax-M3.1-Flash', minimaxEffort: 'medium',
  });
  let captured = null;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    captured = { url, body: JSON.parse(options.body) };
    return {
      ok: true, status: 200,
      json: async () => ({
        content: [{ type: 'text', text: '导入案例能否贴近学生专业？\n递进问题如何设置认知台阶？\n课堂讨论怎样避免观点单一？\n如何检测导入目标达成？' }],
        usage: { input_tokens: 15, output_tokens: 8 },
      }),
    };
  });
  t.mock.method(pg.Pool.prototype, 'query', async (sql) => {
    if (sql.includes('FROM app_meta')) return { rows: [], rowCount: 0 };
    if (sql.includes('INSERT INTO ai_requests')) return { rows: [], rowCount: 1 };
    throw new Error(`测试未模拟的数据库查询：${sql}`);
  });

  const items = await suggestFollowUpQuestions({
    user,
    audience: 'teacher',
    fallback: ['怎样设计课堂导入？'],
    messages: [
      { role: 'user', content: '为第六章设计课堂导入' },
      { role: 'assistant', content: '可以从时政案例切入。' },
    ],
  });
  assert.deepEqual(items, [
    '导入案例能否贴近学生专业？',
    '递进问题如何设置认知台阶？',
    '课堂讨论怎样避免观点单一？',
    '如何检测导入目标达成？',
  ]);
  assert.ok(captured.body.system.includes('AI教研'));
  assert.ok(captured.body.system.includes('教学设计'));
  const transcript = captured.body.messages[0].content[0].text;
  assert.ok(transcript.startsWith('教师：'));
  assert.ok(transcript.includes('AI教研：可以从时政案例切入'));
});

test('非生产显式 demo 仍可生成回答和组卷', async (t) => {
  useAiConfig(t, {
    nodeEnv: 'test', aiProvider: 'demo',
    qoderAiEndpoint: '', qoderAiApiKey: '', aiApiKey: '',
  });
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('demo 不应访问网络'); });
  t.mock.method(pg.Pool.prototype, 'query', async (sql) => {
    if (sql.includes('FROM app_meta')) {
      return { rows: [
        { key: 'systemPrompts', value_json: '{}' },
        { key: 'paperTypes', value_json: JSON.stringify([{ key: 'single', name: '单选题', field: 'options' }]) },
      ], rowCount: 2 };
    }
    if (sql.includes('SELECT c.id FROM courses')) return { rows: [], rowCount: 0 };
    if (sql.includes('INSERT INTO ai_requests') || sql.includes('INSERT INTO learning_events')) return { rows: [], rowCount: 1 };
    throw new Error(`测试未模拟的数据库查询：${sql}`);
  });

  const info = providerInfo();
  assert.equal(info.provider, 'demo');
  assert.equal(info.configured, true);
  assert.ok(info.available.includes('demo'));

  const answer = await chat({ user, messages: [{ role: 'user', content: '中国式现代化的本质要求是什么' }] });
  assert.equal(answer.provider, 'demo');
  assert.ok(answer.content.length > 0);

  const generated = await generatePaper({ user, course: '中国式现代化', term: '2026-2027', counts: { single: 1 } });
  assert.equal(generated.provider, 'demo');
  assert.equal(generated.data.single.length, 1);
  assert.ok(generated.data.single[0].stem);
  assert.ok(generated.data.single[0].answer);
});
