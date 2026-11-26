import { createHash, randomInt } from 'node:crypto';
import { config } from '../config.mjs';
import { all, get, newId, now, run, transaction } from '../db.mjs';
import { HttpError, hashPassword, publicUser } from '../auth.mjs';
import { assertRole } from './authorization.mjs';
import { providerInfo } from './ai.mjs';
import { tenantStorageUsage } from './storage-quota.mjs';

const identifier = /^[a-z_][a-z0-9_]*$/i;
const STUDENT_ACTIVATION_TTL_MS = 10 * 60 * 1000;
const sensitiveColumns = new Set(['password_hash', 'token_hash', 'code_hash']);
const protectedTables = new Set([
  'users', 'user_roles', 'sessions', 'schema_migrations', 'audit_logs', 'account_type_migration_archive',
  'ai_requests', 'access_requests', 'tenants', 'password_reset_tokens', 'news_items',
]);
// Generic row editing is intentionally much narrower than table browsing. Learning
// state, submissions, scores, files and membership data require their dedicated workflows.
const crudWritableTables = new Set(['knowledge_notes']);
// Raw SQL is a read-only convenience for content and dimension tables with a direct
// tenant_id column. New tables must be reviewed explicitly before being added here.
const sqlSelectTables = new Set([
  'knowledge_notes', 'knowledge_documents', 'materials', 'courses', 'classes', 'teaching_groups',
  'course_sessions', 'exams', 'questions', 'assignments', 'course_chapters', 'question_bank',
  'papers', 'fieldwork_routes', 'fieldwork_points',
]);
const quote = (name) => `"${String(name).replaceAll('"', '""')}"`;

const tenantRelations = {
  user_roles: (alias) => [`EXISTS (SELECT 1 FROM users scope_user WHERE scope_user.id = ${quote(alias)}.user_id AND scope_user.tenant_id = ?)`],
  sessions: (alias) => [`EXISTS (SELECT 1 FROM users scope_user WHERE scope_user.id = ${quote(alias)}.user_id AND scope_user.tenant_id = ?)`],
  course_members: (alias) => [
    `EXISTS (SELECT 1 FROM courses scope_course WHERE scope_course.id = ${quote(alias)}.course_id AND scope_course.tenant_id = ?)`,
    `EXISTS (SELECT 1 FROM users scope_user WHERE scope_user.id = ${quote(alias)}.user_id AND scope_user.tenant_id = ?)`,
  ],
  class_members: (alias) => [
    `EXISTS (SELECT 1 FROM classes scope_class WHERE scope_class.id = ${quote(alias)}.class_id AND scope_class.tenant_id = ?)`,
    `EXISTS (SELECT 1 FROM users scope_user WHERE scope_user.id = ${quote(alias)}.user_id AND scope_user.tenant_id = ?)`,
  ],
  teaching_group_classes: (alias) => [
    `EXISTS (SELECT 1 FROM teaching_groups scope_group WHERE scope_group.id = ${quote(alias)}.group_id AND scope_group.tenant_id = ?)`,
    `EXISTS (SELECT 1 FROM classes scope_class WHERE scope_class.id = ${quote(alias)}.class_id AND scope_class.tenant_id = ?)`,
  ],
  knowledge_links: (alias) => [
    `EXISTS (SELECT 1 FROM knowledge_notes scope_note WHERE scope_note.id = ${quote(alias)}.source_id AND scope_note.tenant_id = ?)`,
    `EXISTS (SELECT 1 FROM knowledge_notes scope_note WHERE scope_note.id = ${quote(alias)}.target_id AND scope_note.tenant_id = ?)`,
  ],
  knowledge_note_materials: (alias) => [
    `EXISTS (SELECT 1 FROM knowledge_notes scope_note WHERE scope_note.id = ${quote(alias)}.note_id AND scope_note.tenant_id = ?)`,
    `EXISTS (SELECT 1 FROM materials scope_material WHERE scope_material.id = ${quote(alias)}.material_id AND scope_material.tenant_id = ?)`,
  ],
  knowledge_note_sources: (alias) => [
    `EXISTS (SELECT 1 FROM knowledge_notes scope_note WHERE scope_note.id = ${quote(alias)}.note_id AND scope_note.tenant_id = ?)`,
  ],
  answers: (alias) => [
    `EXISTS (SELECT 1 FROM questions scope_question WHERE scope_question.id = ${quote(alias)}.question_id AND scope_question.tenant_id = ?)`,
    `EXISTS (SELECT 1 FROM users scope_user WHERE scope_user.id = ${quote(alias)}.teacher_id AND scope_user.tenant_id = ?)`,
  ],
  notification_jobs: (alias) => [
    `EXISTS (SELECT 1 FROM reminders scope_reminder WHERE scope_reminder.id = ${quote(alias)}.reminder_id AND scope_reminder.tenant_id = ?)`,
  ],
  chat_messages: (alias) => [
    `EXISTS (SELECT 1 FROM chat_sessions scope_session WHERE scope_session.id = ${quote(alias)}.session_id AND scope_session.tenant_id = ?)`,
  ],
  submissions: (alias) => [
    `EXISTS (SELECT 1 FROM assignments scope_assignment WHERE scope_assignment.id = ${quote(alias)}.assignment_id AND scope_assignment.tenant_id = ?)`,
    `EXISTS (SELECT 1 FROM users scope_user WHERE scope_user.id = ${quote(alias)}.user_id AND scope_user.tenant_id = ?)`,
  ],
  knowledge_passages: (alias) => [
    `EXISTS (SELECT 1 FROM knowledge_documents scope_document WHERE scope_document.id = ${quote(alias)}.document_id AND scope_document.tenant_id = ?)`,
  ],
};

function requireAdmin(user) {
  assertRole(user, ['admin']);
}

async function tableNames() {
  return (await all(`SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() ORDER BY tablename`)).map((row) => row.name);
}

async function tableInfo(table) {
  if (!identifier.test(table) || !(await tableNames()).includes(table)) throw new HttpError(404, '数据表不存在');
  return all(`SELECT c.column_name AS name, c.data_type AS type,
      (c.is_nullable = 'NO') AS "notNull", c.column_default AS "defaultValue",
      EXISTS (
        SELECT 1 FROM information_schema.key_column_usage kcu
        JOIN information_schema.table_constraints tc
          ON tc.constraint_schema = kcu.constraint_schema AND tc.constraint_name = kcu.constraint_name
          AND tc.table_schema = kcu.table_schema AND tc.table_name = kcu.table_name
        WHERE kcu.table_schema = c.table_schema AND kcu.table_name = c.table_name
          AND kcu.column_name = c.column_name AND tc.constraint_type = 'PRIMARY KEY'
      ) AS "primaryKey"
    FROM information_schema.columns c
    WHERE c.table_schema = current_schema() AND c.table_name = ?
    ORDER BY c.ordinal_position`, table);
}

function hasTenantScope(table, columns) {
  return table !== 'schema_migrations' && (table === 'tenants' || columns.some((column) => column.name === 'tenant_id') || Boolean(tenantRelations[table]));
}

async function tenantScope(table, columns = null, alias = 't') {
  columns ||= await tableInfo(table);
  if (table === 'schema_migrations') return null;
  if (table === 'tenants') {
    return { where: `${quote(alias)}.id = ?`, params: [undefined] };
  }
  if (columns.some((column) => column.name === 'tenant_id')) {
    return { where: `${quote(alias)}.tenant_id = ?`, params: [undefined] };
  }
  const relation = tenantRelations[table];
  if (!relation) throw new HttpError(403, '数据表未配置租户隔离，禁止访问');
  const conditions = relation(alias);
  return {
    where: conditions.join(' AND '),
    params: conditions.flatMap((condition) => condition.match(/\?/g) || []).map(() => undefined),
  };
}

function scopedParams(scope, tenantId) {
  return scope ? scope.params.map(() => tenantId) : [];
}

function redactRow(row) {
  if (!row || typeof row !== 'object') return row;
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [
    key, sensitiveColumns.has(key.toLowerCase()) ? '***' : value,
  ]));
}

async function audit(user, action, entity, entityId, detail = {}) {
  await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)`, newId(), user.tenantId, user.id, action, entity, entityId, JSON.stringify(detail));
}

export async function adminTables(user) {
  requireAdmin(user);
  return Promise.all((await tableNames()).map(async (table) => {
    const columns = await tableInfo(table);
    const scope = await tenantScope(table, columns);
    const where = scope ? ` WHERE ${scope.where}` : '';
    return {
      name: table,
      count: (await get(`SELECT COUNT(*) AS count FROM ${quote(table)} AS t${where}`, ...scopedParams(scope, user.tenantId)))?.count || 0,
      columns,
      primaryKeys: columns.filter((column) => column.primaryKey).map((column) => column.name),
      protected: protectedTables.has(table) || !crudWritableTables.has(table),
    };
  }));
}

export async function adminTableRows(user, table, { limit = 50, offset = 0, query = '' } = {}) {
  requireAdmin(user);
  const columns = await tableInfo(table);
  const scope = await tenantScope(table, columns);
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  let sql = `SELECT t.* FROM ${quote(table)} AS t`;
  const conditions = [];
  const params = [];
  if (scope) {
    conditions.push(scope.where);
    params.push(...scopedParams(scope, user.tenantId));
  }
  if (query) {
    const textColumns = columns.filter((column) => /TEXT|CHAR|CLOB/i.test(column.type)).slice(0, 4).map((column) => column.name);
    if (textColumns.length) {
      conditions.push(`(${textColumns.map((column) => `t.${quote(column)} LIKE ?`).join(' OR ')})`);
      textColumns.forEach(() => params.push(`%${query}%`));
    }
  }
  if (conditions.length) sql += ` WHERE ${conditions.join(' AND ')}`;
  sql += ' LIMIT ? OFFSET ?';
  params.push(safeLimit, safeOffset);
  const rows = (await all(sql, ...params)).map(redactRow);
  return { table, columns, rows, limit: safeLimit, offset: safeOffset };
}

async function assertWritableTable(table) {
  if (!identifier.test(table)) throw new HttpError(404, '数据表不存在');
  if (!crudWritableTables.has(table)) {
    throw new HttpError(403, '该数据表禁止通用写入，请使用对应的业务管理或专用流程', 'CRUD_TABLE_NOT_WRITABLE');
  }
  if (!(await tableNames()).includes(table)) throw new HttpError(404, '数据表不存在');
}

async function assertReferencesInTenant(user, table, payload) {
  const foreignKeys = await all(`SELECT target.relname AS parent, target_ns.nspname AS parent_schema,
      array_agg(src_col.attname::text ORDER BY k.ord) AS source_columns,
      array_agg(dst_col.attname::text ORDER BY k.ord) AS target_columns
    FROM pg_catalog.pg_constraint fk
    JOIN pg_catalog.pg_class source ON source.oid = fk.conrelid
    JOIN pg_catalog.pg_namespace source_ns ON source_ns.oid = source.relnamespace
    JOIN pg_catalog.pg_class target ON target.oid = fk.confrelid
    JOIN pg_catalog.pg_namespace target_ns ON target_ns.oid = target.relnamespace
    CROSS JOIN LATERAL unnest(fk.conkey, fk.confkey) WITH ORDINALITY AS k(src_num, dst_num, ord)
    JOIN pg_catalog.pg_attribute src_col ON src_col.attrelid = source.oid AND src_col.attnum = k.src_num
    JOIN pg_catalog.pg_attribute dst_col ON dst_col.attrelid = target.oid AND dst_col.attnum = k.dst_num
    WHERE fk.contype = 'f' AND source_ns.nspname = current_schema() AND source.relname = ?
    GROUP BY fk.oid, target.relname, target_ns.nspname`, table);
  const { schema } = await get('SELECT current_schema() AS schema');
  for (const { parent, parent_schema, source_columns, target_columns } of foreignKeys) {
    const pairs = source_columns.map((column, i) => ({ column, target: target_columns[i], value: payload[column] }));
    // MATCH SIMPLE permits a null component. Unchanged components are checked by PostgreSQL on UPDATE.
    if (pairs.some(({ value }) => value === null)) continue;
    const provided = pairs.filter(({ value }) => value !== undefined);
    if (!provided.length || (pairs.length > 1 && provided.every(({ column }) => column === 'tenant_id'))) continue;
    if (parent_schema !== schema) throw new HttpError(403, '禁止跨 schema 修改关联数据');
    const parentScope = await tenantScope(parent);
    if (!parentScope) continue;
    const where = provided.map(({ target }) => `t.${quote(target)} = ?`);
    const row = await get(`SELECT 1 AS ok FROM ${quote(parent)} AS t WHERE ${where.join(' AND ')} AND ${parentScope.where}`,
      ...provided.map(({ value }) => value), ...scopedParams(parentScope, user.tenantId));
    if (!row) throw new HttpError(400, '关联数据不存在或不属于当前租户');
  }
}

export async function adminCreateRow(user, table, payload) {
  requireAdmin(user);
  await assertWritableTable(table);
  const info = await tableInfo(table);
  const primaryKeys = info.filter((column) => column.primaryKey).map((column) => column.name);
  payload = payload && typeof payload === 'object' && !Array.isArray(payload) ? { ...payload } : {};
  if (primaryKeys.length === 1 && (payload[primaryKeys[0]] === undefined || String(payload[primaryKeys[0]]).trim() === '')) {
    payload[primaryKeys[0]] = newId();
  }
  if (info.some((column) => column.name === 'tenant_id')) payload.tenant_id = user.tenantId;
  const columns = info.filter((column) => payload[column.name] !== undefined);
  if (!columns.length) throw new HttpError(400, '没有可写入字段');
  await assertReferencesInTenant(user, table, payload);
  await transaction(async () => {
    await run(`INSERT INTO ${quote(table)} (${columns.map((column) => quote(column.name)).join(',')}) VALUES (${columns.map(() => '?').join(',')})`,
    ...columns.map((column) => payload[column.name]));
    await audit(user, 'admin_create', table, String(payload[primaryKeys[0]] ?? ''), payload);
  });
  return { ok: true };
}

export async function adminUpdateRow(user, table, keys, payload) {
  requireAdmin(user);
  await assertWritableTable(table);
  const info = await tableInfo(table);
  const keyNames = info.filter((column) => column.primaryKey).map((column) => column.name);
  if (!keyNames.length || keyNames.some((key) => keys?.[key] === undefined)) throw new HttpError(400, '缺少主键');
  payload = payload && typeof payload === 'object' && !Array.isArray(payload) ? { ...payload } : {};
  if (info.some((column) => column.name === 'tenant_id')) {
    if (payload.tenant_id !== undefined && String(payload.tenant_id) !== String(user.tenantId)) {
      throw new HttpError(400, '不能修改数据所属租户');
    }
    delete payload.tenant_id;
  }
  const columns = info.filter((column) => payload[column.name] !== undefined && !column.primaryKey);
  if (!columns.length) throw new HttpError(400, '没有可更新字段');
  await assertReferencesInTenant(user, table, payload);
  const scope = await tenantScope(table, info);
  const where = [scope?.where, ...keyNames.map((key) => `t.${quote(key)} = ?`)].filter(Boolean).join(' AND ');
  await transaction(async () => {
    const result = await run(`UPDATE ${quote(table)} AS t SET ${columns.map((column) => `${quote(column.name)} = ?`).join(',')} WHERE ${where}`,
    ...columns.map((column) => payload[column.name]), ...scopedParams(scope, user.tenantId), ...keyNames.map((key) => keys[key]));
    if (!result.changes) throw new HttpError(404, '数据不存在或不属于当前租户');
    await audit(user, 'admin_update', table, JSON.stringify(keys), payload);
  });
  return { ok: true };
}

export async function adminDeleteRow(user, table, keys) {
  requireAdmin(user);
  await assertWritableTable(table);
  const info = await tableInfo(table);
  const keyNames = info.filter((column) => column.primaryKey).map((column) => column.name);
  if (!keyNames.length || keyNames.some((key) => keys?.[key] === undefined)) throw new HttpError(400, '缺少主键');
  const scope = await tenantScope(table, info);
  const where = [scope?.where, ...keyNames.map((key) => `t.${quote(key)} = ?`)].filter(Boolean).join(' AND ');
  await transaction(async () => {
    const result = await run(`DELETE FROM ${quote(table)} AS t WHERE ${where}`,
    ...scopedParams(scope, user.tenantId), ...keyNames.map((key) => keys[key]));
    if (!result.changes) throw new HttpError(404, '数据不存在或不属于当前租户');
    await audit(user, 'admin_delete', table, JSON.stringify(keys));
  });
  return { ok: true };
}

function parseParams(params) {
  if (params === undefined || params === null || params === '') return [];
  if (Array.isArray(params)) return params;
  try {
    const parsed = JSON.parse(String(params));
    if (!Array.isArray(parsed)) throw new Error('参数必须是 JSON 数组');
    return parsed;
  } catch (error) {
    throw new HttpError(400, `SQL 参数错误：${error.message}`);
  }
}

const sqlReservedWords = new Set([
  'select', 'from', 'where', 'as', 'distinct', 'all', 'and', 'or', 'join', 'union', 'group', 'by',
  'order', 'limit', 'offset', 'asc', 'desc', 'nulls', 'first', 'last', 'is', 'not', 'in', 'like',
  'ilike', 'insert', 'update', 'delete', 'values', 'set', 'into', 'on', 'using', 'cross', 'left',
  'right', 'full', 'inner', 'outer', 'natural', 'lateral', 'with', 'recursive', 'case', 'when',
  'then', 'else', 'end', 'cast', 'collate', 'for', 'having', 'returning', 'interval', 'true',
  'false', 'null', 'exists', 'any', 'some', 'between', 'similar', 'to', 'escape', 'window', 'over',
  'fetch',
]);

function sqlNotAllowed() {
  return new HttpError(403, 'SQL 查询不在允许范围内：仅允许单条白名单单表的简单 SELECT，必须包含当前租户条件；数据表写入请使用行级 CRUD', 'SQL_QUERY_NOT_ALLOWED');
}

function tokenizeSimpleSelect(statement) {
  const tokens = [];
  let index = 0;
  let parameterOrdinal = 0;
  while (index < statement.length) {
    const char = statement[index];
    if (/\s/.test(char)) { index += 1; continue; }
    if (char === "'" || char === '"') {
      const delimiter = char;
      let value = '';
      index += 1;
      let closed = false;
      while (index < statement.length) {
        const current = statement[index];
        if (current === delimiter) {
          if (statement[index + 1] === delimiter) {
            value += delimiter;
            index += 2;
          } else {
            index += 1;
            closed = true;
            break;
          }
        } else {
          value += current;
          index += 1;
        }
      }
      if (!closed) throw new Error('未闭合的 SQL 引号');
      tokens.push(delimiter === "'"
        ? { type: 'string', value }
        : { type: 'identifier', value, quoted: true });
      continue;
    }
    if (/[a-z_]/i.test(char)) {
      const match = statement.slice(index).match(/^[a-z_][a-z0-9_]*/i);
      tokens.push({ type: 'identifier', value: match[0].toLowerCase() });
      index += match[0].length;
      continue;
    }
    if (/\d/.test(char) || (char === '.' && /\d/.test(statement[index + 1] || ''))) {
      const match = statement.slice(index).match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i);
      tokens.push({ type: 'number', value: match[0] });
      index += match[0].length;
      continue;
    }
    if (char === '?') {
      tokens.push({ type: 'param', ordinal: parameterOrdinal++ });
      index += 1;
      continue;
    }
    const pair = statement.slice(index, index + 2);
    if (['<>', '!=', '<=', '>='].includes(pair)) {
      tokens.push({ type: 'symbol', value: pair });
      index += 2;
      continue;
    }
    if (['=', '<', '>', ',', '.', '*', '(', ')'].includes(char)) {
      tokens.push({ type: 'symbol', value: char });
      index += 1;
      continue;
    }
    throw new Error('不支持的 SQL 字符');
  }
  tokens.push({ type: 'eof' });
  return { tokens, parameterCount: parameterOrdinal };
}

function parseSimpleSelect(statement) {
  const { tokens, parameterCount } = tokenizeSimpleSelect(statement);
  let index = 0;
  const peek = () => tokens[index];
  const matchWord = (word) => {
    if (peek().type !== 'identifier' || peek().value !== word) return false;
    index += 1;
    return true;
  };
  const expectWord = (word) => {
    if (!matchWord(word)) throw new Error(`缺少 ${word}`);
  };
  const matchSymbol = (symbol) => {
    if (peek().type !== 'symbol' || peek().value !== symbol) return false;
    index += 1;
    return true;
  };
  const expectSymbol = (symbol) => {
    if (!matchSymbol(symbol)) throw new Error(`缺少 ${symbol}`);
  };
  const parseIdentifier = () => {
    const token = tokens[index++];
    if (token.type !== 'identifier' || !identifier.test(token.value) ||
        (token.quoted && token.value !== token.value.toLowerCase())) {
      throw new Error('标识符不合法');
    }
    return token.value;
  };
  const parseAlias = () => {
    if (matchWord('as')) return parseIdentifier();
    if (peek().type === 'identifier' && (!peek().quoted && sqlReservedWords.has(peek().value))) return null;
    if (peek().type === 'identifier') return parseIdentifier();
    return null;
  };
  const parseColumnRef = (allowStar = false) => {
    if (allowStar && matchSymbol('*')) return { star: true };
    const qualifier = parseIdentifier();
    if (matchSymbol('.')) {
      if (allowStar && matchSymbol('*')) return { qualifier, star: true };
      return { qualifier, column: parseIdentifier() };
    }
    return { column: qualifier };
  };
  const parseLiteral = () => {
    const token = peek();
    if (!['string', 'number', 'param'].includes(token.type) &&
        !(token.type === 'identifier' && ['null', 'true', 'false'].includes(token.value))) {
      throw new Error('需要字面量或参数');
    }
    index += 1;
    return token;
  };

  expectWord('select');
  if (matchWord('distinct') || matchWord('all')) { /* optional set qualifier */ }
  const selections = [];
  do {
    const selection = parseColumnRef(true);
    selection.alias = parseAlias();
    selections.push(selection);
  } while (matchSymbol(','));
  expectWord('from');
  const table = parseIdentifier();
  const alias = parseAlias() || table;
  const predicates = [];
  if (matchWord('where')) {
    do {
      const left = parseColumnRef();
      let operator;
      let right = null;
      let negated = false;
      if (matchWord('is')) {
        if (matchWord('not')) negated = true;
        expectWord('null');
        operator = negated ? 'is not' : 'is';
      } else {
        if (matchWord('not')) negated = true;
        if (matchWord('in')) {
          expectSymbol('(');
          const values = [parseLiteral()];
          while (matchSymbol(',')) values.push(parseLiteral());
          expectSymbol(')');
          operator = negated ? 'not in' : 'in';
          right = { kind: 'list', values };
        } else if (matchWord('like') || matchWord('ilike')) {
          operator = `${negated ? 'not ' : ''}${tokens[index - 1].value}`;
          right = { kind: 'literal', token: parseLiteral() };
        } else {
          if (negated || peek().type !== 'symbol' || !['=', '<>', '!=', '<', '<=', '>', '>='].includes(peek().value)) {
            throw new Error('不支持的 WHERE 条件');
          }
          operator = tokens[index++].value;
          if (peek().type === 'identifier' && !['null', 'true', 'false'].includes(peek().value)) {
            right = { kind: 'column', ref: parseColumnRef() };
          } else {
            right = { kind: 'literal', token: parseLiteral() };
          }
        }
      }
      predicates.push({ left, operator, right });
    } while (matchWord('and'));
  }
  const orderBy = [];
  if (matchWord('order')) {
    expectWord('by');
    do {
      const ref = parseColumnRef();
      if (matchWord('asc') || matchWord('desc')) { /* optional direction */ }
      if (matchWord('nulls')) {
        if (!matchWord('first') && !matchWord('last')) throw new Error('NULLS 排序方向不合法');
      }
      orderBy.push(ref);
    } while (matchSymbol(','));
  }
  let limit = null;
  let offset = null;
  if (matchWord('limit')) limit = parseLiteral();
  if (matchWord('offset')) {
    if (!limit) throw new Error('OFFSET 必须与 LIMIT 同用');
    offset = parseLiteral();
  }
  if (peek().type !== 'eof') throw new Error('存在不允许的 SQL 语法');
  return { table, alias, selections, predicates, orderBy, limit, offset, parameterCount };
}

async function assertSafeTenantSelect(user, statement, values) {
  let parsed;
  try {
    parsed = parseSimpleSelect(statement);
  } catch {
    throw sqlNotAllowed();
  }
  if (!sqlSelectTables.has(parsed.table)) throw sqlNotAllowed();
  if (parsed.parameterCount !== values.length) throw sqlNotAllowed();
  if (typeof user.tenantId !== 'string' || !user.tenantId) throw sqlNotAllowed();

  const info = await tableInfo(parsed.table);
  const columns = new Map(info.filter((column) => !sensitiveColumns.has(column.name.toLowerCase()))
    .map((column) => [column.name, column]));
  if (!columns.has('tenant_id')) throw sqlNotAllowed();
  const resolveColumn = (ref) => {
    if (ref.star || (ref.qualifier && ref.qualifier !== parsed.alias) || !columns.has(ref.column)) throw sqlNotAllowed();
    return ref.column;
  };
  for (const selection of parsed.selections) {
    if (!selection.star) resolveColumn(selection);
    else if (selection.qualifier && selection.qualifier !== parsed.alias) throw sqlNotAllowed();
    else if (info.some((column) => sensitiveColumns.has(column.name.toLowerCase()))) throw sqlNotAllowed();
  }
  for (const predicate of parsed.predicates) {
    resolveColumn(predicate.left);
    if (predicate.right?.kind === 'column') resolveColumn(predicate.right.ref);
    if (predicate.right?.kind === 'list') {
      for (const value of predicate.right.values) {
        if (!['string', 'number', 'param'].includes(value.type) &&
            !(value.type === 'identifier' && ['null', 'true', 'false'].includes(value.value))) throw sqlNotAllowed();
      }
    }
  }
  for (const ref of parsed.orderBy) resolveColumn(ref);

  const matchesCurrentTenant = (token) => {
    if (token.type === 'string') return token.value === user.tenantId;
    return token.type === 'param' && typeof values[token.ordinal] === 'string' && values[token.ordinal] === user.tenantId;
  };
  const hasExactTenantScope = parsed.predicates.some(({ left, operator, right }) =>
    resolveColumn(left) === 'tenant_id' && operator === '=' && right?.kind === 'literal' && matchesCurrentTenant(right.token));
  if (!hasExactTenantScope) throw sqlNotAllowed();

  const validateBound = (token, maximum) => {
    if (!token || !['number', 'param'].includes(token.type)) throw sqlNotAllowed();
    const value = token.type === 'param' ? values[token.ordinal] : Number(token.value);
    if (!Number.isSafeInteger(value) || value < 0 || value > maximum) throw sqlNotAllowed();
  };
  if (parsed.limit) validateBound(parsed.limit, 200);
  if (parsed.offset) validateBound(parsed.offset, Number.MAX_SAFE_INTEGER);
  return { ...parsed, executableSql: parsed.limit ? statement : `${statement} LIMIT 200` };
}

export async function adminExecuteSql(user, { sql, params } = {}) {
  requireAdmin(user);
  const statement = String(sql || '').trim();
  if (!statement) throw new HttpError(400, 'SQL 不能为空');
  if (statement.length > 20000) throw new HttpError(400, 'SQL 过长');
  if (/--|\/\*/.test(statement) || /;/.test(statement.replace(/;\s*$/, ''))) throw sqlNotAllowed();
  const normalized = statement.replace(/;\s*$/, '').trim();
  const values = parseParams(params);
  if (values.some((value) => value !== null && !['string', 'number', 'boolean'].includes(typeof value))) {
    throw new HttpError(400, 'SQL 参数必须是标量');
  }
  if (normalized.split(/\s+/)[0].toUpperCase() !== 'SELECT') throw sqlNotAllowed();
  const safeQuery = await assertSafeTenantSelect(user, normalized, values);
  try {
    const rows = (await all(safeQuery.executableSql, ...values)).slice(0, 200).map(redactRow);
    await audit(user, 'admin_sql_select', 'sql', '', { sql: normalized });
    return { kind: 'select', rows, rowCount: rows.length, truncated: rows.length >= 200 };
  } catch (error) {
    await audit(user, 'admin_sql_error', 'sql', '', { sql: normalized, error: error.message });
    throw new HttpError(400, `SQL 执行失败：${error.message}`);
  }
}

export async function adminUsers(user) {
  requireAdmin(user);
  return await all(`SELECT u.id, u.name, u.email, u.dept, u.college_id AS "collegeId",
    COALESCE(c.name, NULLIF(u.dept, '')) AS "collegeName",
    u.student_no AS "studentNo", u.account_type AS "accountType",
    u.status, u.created_at AS "createdAt", (u.password_hash IS NULL) AS "activationRequired" FROM users u
    LEFT JOIN colleges c ON c.id = u.college_id AND c.tenant_id = u.tenant_id
    WHERE u.tenant_id = ? ORDER BY u.created_at DESC, u.id DESC`, user.tenantId);
}

const ONLINE_WINDOW_MS = 2 * 60 * 1000;
const IDLE_WINDOW_MS = 30 * 60 * 1000;

export async function adminOnlineUsers(user, { connectedUserIds = [] } = {}) {
  requireAdmin(user);
  const timestamp = now();
  const nowMs = Date.parse(timestamp);
  const idleCutoff = new Date(nowMs - IDLE_WINDOW_MS).toISOString();
  const [rows, activeSessionRow] = await Promise.all([all(`SELECT u.id, u.name, u.email, u.account_type AS "accountType", u.status,
      COALESCE(c.name, NULLIF(u.dept, '')) AS "collegeName",
      MAX(s.last_seen_at) AS "lastSeenAt",
      MAX(s.created_at) AS "lastLoginAt",
      COUNT(s.id)::int AS "sessionCount",
      MAX(s.client_ip) FILTER (WHERE s.client_ip <> '') AS "clientIp",
      MAX(s.user_agent) FILTER (WHERE s.user_agent <> '') AS "userAgent"
    FROM users u
    LEFT JOIN sessions s ON s.user_id = u.id AND s.tenant_id = u.tenant_id AND s.expires_at > ?
    LEFT JOIN colleges c ON c.id = u.college_id AND c.tenant_id = u.tenant_id
    WHERE u.tenant_id = ?
    GROUP BY u.id, c.name
    ORDER BY MAX(s.last_seen_at) DESC NULLS LAST, u.name`, timestamp, user.tenantId),
  get('SELECT COUNT(*)::int AS count FROM sessions WHERE tenant_id = ? AND expires_at > ? AND last_seen_at > ?',
    user.tenantId, timestamp, idleCutoff)]);
  const connected = new Set((connectedUserIds || []).map((value) => String(value)));
  const items = rows.map((row) => {
    const lastSeenMs = row.lastSeenAt ? Date.parse(row.lastSeenAt) : Number.NaN;
    const liveConnected = connected.has(String(row.id));
    const elapsed = Number.isFinite(lastSeenMs) ? nowMs - lastSeenMs : Number.POSITIVE_INFINITY;
    const state = liveConnected || elapsed <= ONLINE_WINDOW_MS ? 'online' : elapsed <= IDLE_WINDOW_MS ? 'idle' : 'offline';
    return {
      ...row,
      sessionCount: Number(row.sessionCount) || 0,
      connected: liveConnected,
      state,
      isOnline: state === 'online',
    };
  });
  const countByType = (list) => list.reduce((acc, item) => {
    acc[item.accountType] = (acc[item.accountType] || 0) + 1;
    return acc;
  }, {});
  const onlineItems = items.filter((item) => item.isOnline);
  return {
    generatedAt: timestamp,
    windowSeconds: ONLINE_WINDOW_MS / 1000,
    idleWindowSeconds: IDLE_WINDOW_MS / 1000,
    summary: {
      totalUsers: items.length,
      onlineUsers: onlineItems.length,
      connectedUsers: items.filter((item) => item.connected).length,
      activeSessions: Number(activeSessionRow?.count) || 0,
      byType: countByType(items),
      onlineByType: countByType(onlineItems),
    },
    items,
  };
}

export async function adminColleges(user) {
  requireAdmin(user);
  return await all(`SELECT c.id, c.name, c.code, c.status, c.created_at AS "createdAt", c.updated_at AS "updatedAt",
    COUNT(u.id)::int AS "userCount"
    FROM colleges c LEFT JOIN users u ON u.college_id = c.id AND u.tenant_id = c.tenant_id
    WHERE c.tenant_id = ? GROUP BY c.id ORDER BY c.status, c.name`, user.tenantId);
}

function collegeValidation(message) {
  return new HttpError(422, message, 'INVALID_COLLEGE');
}

async function collegeInput(user, payload, { partial = false } = {}) {
  const name = payload.name !== undefined ? String(payload.name).trim() : undefined;
  const code = payload.code !== undefined ? String(payload.code).trim() : undefined;
  const status = payload.status !== undefined ? String(payload.status) : undefined;
  if (!partial && !name) throw collegeValidation('学院名称不能为空');
  if (name !== undefined && (!name || name.length > 120)) throw collegeValidation('学院名称须为 1–120 个字符');
  if (code !== undefined && code.length > 40) throw collegeValidation('学院代码不能超过 40 个字符');
  if (status !== undefined && !['active', 'disabled'].includes(status)) throw collegeValidation('学院状态无效');
  return { name, code, status };
}

export async function adminCreateCollege(user, payload = {}) {
  requireAdmin(user);
  const data = await collegeInput(user, payload);
  const id = newId();
  const timestamp = now();
  try {
    await transaction(async () => {
      await run(`INSERT INTO colleges(id, tenant_id, name, code, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`, id, user.tenantId, data.name, data.code || '', data.status || 'active', timestamp, timestamp);
      await audit(user, 'admin_college_create', 'colleges', id, data);
    });
  } catch (error) {
    if (error?.code === '23505') throw new HttpError(409, '学院名称已存在', 'COLLEGE_ALREADY_EXISTS');
    throw error;
  }
  return await get('SELECT id, name, code, status FROM colleges WHERE id = ? AND tenant_id = ?', id, user.tenantId);
}

export async function adminUpdateCollege(user, id, payload = {}) {
  requireAdmin(user);
  const data = await collegeInput(user, payload, { partial: true });
  try {
    return await transaction(async () => {
      const target = await get('SELECT * FROM colleges WHERE id = ? AND tenant_id = ? FOR UPDATE', id, user.tenantId);
      if (!target) throw new HttpError(404, '学院不存在');
      const name = data.name ?? target.name;
      const code = data.code ?? target.code;
      const status = data.status ?? target.status;
      await run('UPDATE colleges SET name = ?, code = ?, status = ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
        name, code, status, now(), id, user.tenantId);
      if (name !== target.name) await run('UPDATE users SET dept = ? WHERE tenant_id = ? AND college_id = ?', name, user.tenantId, id);
      await audit(user, 'admin_college_update', 'colleges', id, { name, code, status });
      return await get('SELECT id, name, code, status FROM colleges WHERE id = ? AND tenant_id = ?', id, user.tenantId);
    });
  } catch (error) {
    if (error?.code === '23505') throw new HttpError(409, '学院名称已存在', 'COLLEGE_ALREADY_EXISTS');
    throw error;
  }
}

export async function adminDeleteCollege(user, id) {
  requireAdmin(user);
  return await transaction(async () => {
    const target = await get('SELECT * FROM colleges WHERE id = ? AND tenant_id = ? FOR UPDATE', id, user.tenantId);
    if (!target) throw new HttpError(404, '学院不存在');
    await run("UPDATE users SET college_id = NULL, dept = '' WHERE tenant_id = ? AND college_id = ?", user.tenantId, id);
    await run('DELETE FROM colleges WHERE id = ? AND tenant_id = ?', id, user.tenantId);
    await audit(user, 'admin_college_delete', 'colleges', id, { name: target.name });
    return { id };
  });
}

function studentActivationHash(code) {
  return createHash('sha256').update(code).digest('hex');
}

export async function createStudentActivation(user, studentUserId) {
  requireAdmin(user);
  const id = typeof studentUserId === 'string' ? studentUserId.trim() : '';
  if (!id || id.length > 200) throw new HttpError(404, '学生账号不存在');

  return await transaction(async () => {
    const target = await get(`SELECT id, password_hash FROM users
      WHERE id = ? AND tenant_id = ? AND account_type = 'student' FOR UPDATE`, id, user.tenantId);
    if (!target) throw new HttpError(404, '学生账号不存在');
    if (target.password_hash !== null) throw new HttpError(409, '该学生账号已设置密码，无需激活', 'ACCOUNT_ALREADY_ACTIVATED');
    await run("DELETE FROM password_reset_tokens WHERE tenant_id = ? AND user_id = ? AND purpose = 'activation'", user.tenantId, id);

    const timestamp = now();
    const expiresAt = new Date(new Date(timestamp).getTime() + STUDENT_ACTIVATION_TTL_MS).toISOString();
    let activationCode;
    // The shared table enforces global hash uniqueness. Serialize equal hashes and retry collisions.
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const candidate = String(randomInt(10_000_000, 100_000_000));
      const candidateHash = studentActivationHash(candidate);
      await get('SELECT pg_advisory_xact_lock(hashtext(?))', candidateHash);
      if (await get('SELECT id FROM password_reset_tokens WHERE token_hash = ?', candidateHash)) continue;
      await run(`INSERT INTO password_reset_tokens(id, tenant_id, user_id, token_hash, expires_at, consumed_at, created_at, purpose)
        VALUES (?, ?, ?, ?, ?, NULL, ?, 'activation')`, newId(), user.tenantId, id, candidateHash, expiresAt, timestamp);
      activationCode = candidate;
      break;
    }
    if (!activationCode) throw new HttpError(503, '激活码生成失败，请稍后重试', 'ACTIVATION_CODE_GENERATION_FAILED');
    await audit(user, 'admin_student_activation_create', 'users', id, { expiresAt, purpose: 'activation' });
    return { activationCode, expiresAt };
  });
}

function accountValidation(message) {
  return new HttpError(422, message, 'VALIDATION_ERROR');
}

function normalizeStudentNo(value, { required = false } = {}) {
  if (typeof value !== 'string') throw accountValidation('学号必须是文本');
  const studentNo = value.trim();
  if (!studentNo && required) throw accountValidation('学生账号学号不能为空');
  if (studentNo && (Array.from(studentNo).length > 64 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(studentNo))) {
    throw accountValidation('学号须为 1 至 64 位可读文本，不能包含控制字符');
  }
  return studentNo;
}

function studentNumberConflict(error) {
  if (error?.code === '23505' && error?.constraint === 'users_tenant_student_no_unique') {
    return new HttpError(409, '该学号已存在', 'STUDENT_NUMBER_ALREADY_EXISTS');
  }
  return error;
}

export async function adminCreateUser(user, payload = {}) {
  requireAdmin(user);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw accountValidation('账号字段无效');
  const allowedFields = new Set(['name', 'email', 'dept', 'collegeId', 'accountType', 'password', 'studentNo']);
  if (Object.keys(payload).some((field) => !allowedFields.has(field))) throw accountValidation('包含不支持的账号字段');
  if (typeof payload.email !== 'string' || typeof payload.name !== 'string' ||
      typeof payload.accountType !== 'string' || (payload.password !== undefined && typeof payload.password !== 'string') ||
      (payload.dept !== undefined && typeof payload.dept !== 'string') ||
      (payload.collegeId !== undefined && typeof payload.collegeId !== 'string') ||
      (payload.studentNo !== undefined && typeof payload.studentNo !== 'string')) {
    throw accountValidation('账号字段类型无效');
  }
  const email = payload.email.trim().toLowerCase();
  const name = payload.name.trim();
  let dept = (payload.dept || '').trim();
  const accountType = payload.accountType;
  const password = payload.password || '';
  const collegeId = String(payload.collegeId || '').trim();
  if (collegeId) {
    const college = await get('SELECT id, name FROM colleges WHERE id = ? AND tenant_id = ? AND status = ?', collegeId, user.tenantId, 'active');
    if (!college) throw accountValidation('所选学院不存在或已停用');
    dept = college.name;
  }
  if (email.length > 254 || !/^\S+@\S+\.\S+$/.test(email)) throw accountValidation('邮箱格式不正确');
  if (!name || name.length > 100) throw accountValidation('姓名不能为空且不能超过 100 个字符');
  if (dept.length > 200) throw accountValidation('部门名称不能超过 200 个字符');
  if (!['student', 'teacher', 'admin'].includes(accountType)) throw accountValidation('账号类型无效');
  const studentNo = accountType === 'student' ? normalizeStudentNo(payload.studentNo, { required: true }) : '';
  if (accountType !== 'student' && String(payload.studentNo || '').trim()) {
    throw accountValidation('教师和管理员账号无需填写学号');
  }
  const activationRequired = accountType === 'student' && !password;
  if (!activationRequired && (password.length < 8 || password.length > 1024)) {
    throw accountValidation('初始密码长度必须为 8 至 1024 个字符');
  }
  const passwordHash = activationRequired ? null : hashPassword(password);
  const id = newId();
  try {
    return await transaction(async () => {
      const duplicate = await get('SELECT id FROM users WHERE tenant_id = ? AND lower(email) = lower(?)', user.tenantId, email);
      if (duplicate) throw new HttpError(409, '该邮箱已存在', 'EMAIL_ALREADY_EXISTS');
      await run('INSERT INTO users(id, tenant_id, email, name, dept, college_id, password_hash, account_type, student_no) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, user.tenantId, email, name, dept, collegeId || null, passwordHash, accountType, studentNo);
      await run('INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, ?, ?)', user.tenantId, id, accountType);
      await audit(user, 'admin_user_create', 'users', id, { email, accountType, studentNo, collegeId });
      return { ...await publicUser(await get('SELECT * FROM users WHERE id = ? AND tenant_id = ?', id, user.tenantId)), collegeId, collegeName: dept };
    });
  } catch (error) {
    throw studentNumberConflict(error);
  }
}

export async function adminUpdateUser(user, id, payload = {}) {
  requireAdmin(user);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw accountValidation('账号字段无效');
  const allowedFields = new Set(['name', 'dept', 'collegeId', 'status', 'accountType', 'roles', 'studentNo']);
  if (Object.keys(payload).some((field) => !allowedFields.has(field))) throw accountValidation('包含不支持的账号字段');
  for (const field of ['name', 'dept', 'collegeId', 'status', 'accountType', 'studentNo']) {
    if (payload[field] !== undefined && typeof payload[field] !== 'string') throw accountValidation('账号字段类型无效');
  }
  try {
    return await transaction(async () => {
      const target = await get('SELECT * FROM users WHERE id = ? AND tenant_id = ? FOR UPDATE', id, user.tenantId);
      if (!target) throw new HttpError(404, '用户不存在');
      const name = payload.name !== undefined ? payload.name.trim() : target.name;
      let dept = payload.dept !== undefined ? payload.dept.trim() : target.dept;
      const collegeId = payload.collegeId !== undefined ? String(payload.collegeId).trim() : (target.college_id || '');
      if (payload.collegeId !== undefined && collegeId) {
        const college = await get('SELECT id, name FROM colleges WHERE id = ? AND tenant_id = ? AND status = ?', collegeId, user.tenantId, 'active');
        if (!college) throw accountValidation('所选学院不存在或已停用');
        dept = college.name;
      }
      if (payload.collegeId !== undefined && !collegeId) dept = '';
      const status = payload.status !== undefined ? payload.status : target.status;
      const accountType = payload.accountType !== undefined ? payload.accountType : target.account_type;
      const studentNo = accountType === 'student'
        ? normalizeStudentNo(payload.studentNo ?? target.student_no, { required: true }) : '';
      if (accountType !== 'student' && String(payload.studentNo || '').trim()) {
        throw accountValidation('教师和管理员账号无需填写学号');
      }
      if (!name || name.length > 100) throw accountValidation('姓名不能为空且不能超过 100 个字符');
      if (dept.length > 200) throw accountValidation('部门名称不能超过 200 个字符');
      if (!['active', 'disabled'].includes(status)) throw accountValidation('用户状态无效');
      if (!['student', 'teacher', 'admin'].includes(accountType)) throw accountValidation('账号类型无效');
      if (payload.roles !== undefined && (!Array.isArray(payload.roles) || payload.roles.length !== 1 || payload.roles[0] !== accountType)) {
        throw accountValidation('兼容角色字段必须且只能与 accountType 单值一致');
      }
      if (id === user.id && (status === 'disabled' || accountType !== 'admin')) {
        throw accountValidation('不能禁用自己或移除自己的管理员身份');
      }

      if (accountType !== target.account_type) {
        if (!target.password_hash && accountType !== 'student') {
          throw new HttpError(409, '请先完成学生账号激活并设置密码，再变更账号类型', 'ACCOUNT_ACTIVATION_REQUIRED');
        }
        const memberships = await get(`SELECT COUNT(*)::int AS count FROM course_members
          WHERE tenant_id = ? AND user_id = ?`, user.tenantId, id);
        if (memberships.count) throw new HttpError(409, '账号已关联课程，请先移除其课程成员关系再变更账号类型', 'ACCOUNT_TYPE_HAS_COURSE_MEMBERSHIPS');
        const dependencies = await get(`SELECT
          EXISTS (SELECT 1 FROM courses WHERE tenant_id = ? AND owner_id = ?) AS owns_course,
          EXISTS (SELECT 1 FROM exam_roster WHERE tenant_id = ? AND student_user_id = ?)
            OR EXISTS (SELECT 1 FROM grades WHERE tenant_id = ? AND user_id = ?)
            OR EXISTS (SELECT 1 FROM submissions WHERE tenant_id = ? AND user_id = ?)
            OR EXISTS (SELECT 1 FROM remedial_tasks WHERE tenant_id = ? AND student_user_id = ?)
            OR EXISTS (SELECT 1 FROM preclass_responses WHERE tenant_id = ? AND student_user_id = ?)
            OR EXISTS (SELECT 1 FROM fieldwork_selections WHERE tenant_id = ? AND student_user_id = ?)
            OR EXISTS (SELECT 1 FROM fieldwork_submissions WHERE tenant_id = ? AND student_user_id = ?)
            OR EXISTS (SELECT 1 FROM attendance_records WHERE tenant_id = ? AND user_id = ?) AS has_student_history`,
        user.tenantId, id, user.tenantId, id, user.tenantId, id, user.tenantId, id,
        user.tenantId, id, user.tenantId, id, user.tenantId, id, user.tenantId, id, user.tenantId, id);
        if ((dependencies.has_student_history && accountType !== 'student') || (accountType === 'student' && dependencies.owns_course)) {
          throw new HttpError(409, '账号类型变更与学生专项档案或课程所有权冲突，请保留原账号及其历史数据', 'ACCOUNT_TYPE_HAS_BUSINESS_HISTORY');
        }
      }

      // The compatibility role row is a one-to-one projection of users.account_type.
      // Delete before changing account_type so the composite FK remains valid.
      await run('DELETE FROM user_roles WHERE tenant_id = ? AND user_id = ?', user.tenantId, id);
      await run('UPDATE users SET name = ?, dept = ?, college_id = ?, status = ?, account_type = ?, student_no = ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
        name, dept, collegeId || null, status, accountType, studentNo, now(), id, user.tenantId);
      if (accountType === 'student') {
        await run("UPDATE course_members SET student_no = ? WHERE tenant_id = ? AND user_id = ? AND role = 'student'",
          studentNo, user.tenantId, id);
        await run('UPDATE class_members SET student_no = ? WHERE tenant_id = ? AND user_id = ?', studentNo, user.tenantId, id);
      }
      await run('INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, ?, ?)', user.tenantId, id, accountType);
      if (status === 'disabled' || accountType !== target.account_type) {
        await run('DELETE FROM sessions WHERE tenant_id = ? AND user_id = ?', user.tenantId, id);
      }
      await audit(user, 'admin_user_update', 'users', id, { name, dept, collegeId, status, accountType, studentNo });
      return { ...redactRow(await get('SELECT * FROM users WHERE id = ? AND tenant_id = ?', id, user.tenantId)), collegeId, collegeName: dept };
    });
  } catch (error) {
    throw studentNumberConflict(error);
  }
}
export async function adminResetPassword(user, id, password) {
  requireAdmin(user);
  if (typeof password !== 'string' || password.length < 8 || password.length > 1024) throw accountValidation('密码长度必须为 8 至 1024 个字符');
  return await transaction(async () => {
    const target = await get('SELECT id FROM users WHERE id = ? AND tenant_id = ? FOR UPDATE', id, user.tenantId);
    if (!target) throw new HttpError(404, '用户不存在');
    await run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ? AND tenant_id = ?', hashPassword(password), now(), id, user.tenantId);
    await run('DELETE FROM sessions WHERE tenant_id = ? AND user_id = ?', user.tenantId, id);
    await run('DELETE FROM password_reset_tokens WHERE tenant_id = ? AND user_id = ?', user.tenantId, id);
    await audit(user, 'admin_password_reset', 'users', id);
    return { ok: true };
  });
}

export async function adminDeleteUser(user, id) {
  requireAdmin(user);
  if (!id || String(id) === String(user.id)) throw new HttpError(409, '不能删除当前登录账号', 'CANNOT_DELETE_SELF');
  try {
    return await transaction(async () => {
      const target = await get('SELECT id, name, email, account_type FROM users WHERE id = ? AND tenant_id = ? FOR UPDATE', id, user.tenantId);
      if (!target) throw new HttpError(404, '账号不存在');
      if (target.account_type === 'admin') {
        const others = await get("SELECT COUNT(*)::int AS count FROM users WHERE tenant_id = ? AND account_type = 'admin' AND status = 'active' AND id <> ?", user.tenantId, id);
        if (Number(others?.count) === 0) throw new HttpError(409, '不能删除租户最后一个可用管理员', 'LAST_ADMIN');
      }
      await run('DELETE FROM sessions WHERE tenant_id = ? AND user_id = ?', user.tenantId, id);
      await run('DELETE FROM user_roles WHERE tenant_id = ? AND user_id = ?', user.tenantId, id);
      await run('DELETE FROM users WHERE id = ? AND tenant_id = ?', id, user.tenantId);
      await audit(user, 'admin_user_delete', 'users', id, { name: target.name, email: target.email, accountType: target.account_type });
      return { ok: true, id };
    });
  } catch (error) {
    if (['23503', '23001'].includes(String(error.code))) {
      const detail = String(error.detail || '');
      const table = error.table
        || (detail.match(/referenced from table "([^"]+)"/) || [])[1]
        || (detail.match(/被表 "([^"]+)" 引用/) || [])[1]
        || '业务表';
      throw new HttpError(409, `该账号仍被${table}中的业务记录引用，不能物理删除；请改用禁用账号`, 'ACCOUNT_HAS_BUSINESS_HISTORY');
    }
    throw error;
  }
}

export async function adminAiSettings(user) {
  requireAdmin(user);
  const row = await get(`SELECT value_json FROM app_meta WHERE tenant_id = ? AND key = 'aiModel'`, user.tenantId);
  let saved = '';
  try { saved = row ? JSON.parse(row.value_json) : ''; } catch { saved = ''; }
  const model = config.minimaxModels.includes(saved) ? saved : config.minimaxModel;
  return { model, models: [...config.minimaxModels], defaultModel: config.minimaxModel, provider: providerInfo() };
}

export async function adminUpdateAiSettings(user, payload = {}) {
  requireAdmin(user);
  const model = String(payload.model || '').trim();
  if (!config.minimaxModels.includes(model)) {
    throw new HttpError(422, '不支持的模型，请从平台提供的选项中选择', 'INVALID_AI_MODEL');
  }
  await run(`INSERT INTO app_meta(tenant_id, key, value_json, updated_at) VALUES (?, 'aiModel', ?, ?)
    ON CONFLICT(tenant_id, key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  user.tenantId, JSON.stringify(model), now());
  await audit(user, 'update', 'app_meta', 'aiModel', { model });
  return adminAiSettings(user);
}

export async function adminPlatformSettings(user) {
  requireAdmin(user);
  const rows = await all(`SELECT key, value_json FROM app_meta
    WHERE tenant_id = ? AND key IN ('schoolName', 'defaultRubric', 'storageQuotaBytes')`, user.tenantId);
  const values = Object.fromEntries(rows.map((row) => [row.key, JSON.parse(row.value_json)]));
  return { schoolName: String(values.schoolName || ''), defaultRubric: values.defaultRubric || {},
    storageQuotaBytes: Number(values.storageQuotaBytes) || config.tenantStorageQuotaBytes };
}

export async function adminUpdatePlatformSettings(user, payload = {}) {
  requireAdmin(user);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw accountValidation('设置内容格式无效');
  const allowed = new Set(['schoolName', 'defaultRubric', 'storageQuotaBytes']);
  if (Object.keys(payload).some((key) => !allowed.has(key))) throw accountValidation('包含不支持的平台设置');
  const schoolName = payload.schoolName === undefined ? null : String(payload.schoolName || '').trim();
  if (schoolName !== null && (!schoolName || schoolName.length > 120)) throw accountValidation('学校名称须为 1 至 120 个字符');
  let defaultRubric = null;
  if (payload.defaultRubric !== undefined) {
    if (!payload.defaultRubric || typeof payload.defaultRubric !== 'object' || Array.isArray(payload.defaultRubric)) throw accountValidation('评分配置格式无效');
    const entries = Object.entries(payload.defaultRubric);
    if (!entries.length || entries.length > 12) throw accountValidation('评分维度须为 1 至 12 项');
    defaultRubric = {};
    for (const [name, value] of entries) {
      const label = String(name || '').trim();
      const score = Number(value);
      if (!label || label.length > 80 || !Number.isFinite(score) || score < 0 || score > 100) throw accountValidation('评分维度名称或分值无效');
      defaultRubric[label] = score;
    }
    if (Math.abs(Object.values(defaultRubric).reduce((sum, value) => sum + value, 0) - 100) > 0.001) throw accountValidation('评分维度合计必须为 100%');
  }
  const storageQuotaBytes = payload.storageQuotaBytes === undefined ? null : Number(payload.storageQuotaBytes);
  if (storageQuotaBytes !== null && (!Number.isSafeInteger(storageQuotaBytes) || storageQuotaBytes < 1024 * 1024 || storageQuotaBytes > 1024 ** 4)) {
    throw accountValidation('存储配额必须是 1 MiB 至 1 TiB 之间的整数字节数');
  }
  return await transaction(async () => {
    if (schoolName !== null) await run(`INSERT INTO app_meta(tenant_id, key, value_json, updated_at) VALUES (?, 'schoolName', ?, ?)
      ON CONFLICT(tenant_id, key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`, user.tenantId, JSON.stringify(schoolName), now());
    if (defaultRubric !== null) await run(`INSERT INTO app_meta(tenant_id, key, value_json, updated_at) VALUES (?, 'defaultRubric', ?, ?)
      ON CONFLICT(tenant_id, key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`, user.tenantId, JSON.stringify(defaultRubric), now());
    if (storageQuotaBytes !== null) await run(`INSERT INTO app_meta(tenant_id, key, value_json, updated_at) VALUES (?, 'storageQuotaBytes', ?, ?)
      ON CONFLICT(tenant_id, key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`, user.tenantId, JSON.stringify(storageQuotaBytes), now());
    await audit(user, 'update', 'app_meta', 'platform-settings', { schoolName: schoolName !== null, defaultRubric: defaultRubric !== null, storageQuotaBytes: storageQuotaBytes !== null });
    return await adminPlatformSettings(user);
  });
}

export async function adminOverview(user) {
  requireAdmin(user);
  const [users, aiRequests, aiErrors, auditLogs, pendingAccessRequests, onlineUsers, storage, failedMedia, storageBackends,
    notificationJobs, scoreBatches, scoreCorrections, publishedExams, exams, quota] = await Promise.all([
    get('SELECT COUNT(*) AS count FROM users WHERE tenant_id = ?', user.tenantId),
    get('SELECT COUNT(*) AS count FROM ai_requests WHERE tenant_id = ?', user.tenantId),
    get("SELECT COUNT(*) AS count FROM ai_requests WHERE tenant_id = ? AND status = 'error'", user.tenantId),
    get('SELECT COUNT(*) AS count FROM audit_logs WHERE tenant_id = ?', user.tenantId),
    get("SELECT COUNT(*) AS count FROM access_requests WHERE tenant_id = ? AND status = 'pending'", user.tenantId),
    get('SELECT COUNT(DISTINCT user_id) AS count FROM sessions WHERE tenant_id = ? AND expires_at > ? AND last_seen_at > ?',
      user.tenantId, now(), new Date(Date.now() - 2 * 60 * 1000).toISOString()),
    get("SELECT COUNT(*)::int AS count, COALESCE(SUM(size), 0)::bigint AS bytes FROM files WHERE tenant_id = ? AND status = 'ready'", user.tenantId),
    get("SELECT COUNT(*)::int AS count FROM media_assets WHERE tenant_id = ? AND ingest_status = 'failed'", user.tenantId),
    all("SELECT storage_backend, COUNT(*)::int AS count, COALESCE(SUM(size), 0)::bigint AS bytes FROM files WHERE tenant_id = ? AND status = 'ready' GROUP BY storage_backend ORDER BY storage_backend", user.tenantId),
    all('SELECT status, COUNT(*)::int AS count FROM notification_jobs WHERE tenant_id = ? GROUP BY status ORDER BY status', user.tenantId),
    all('SELECT status, COUNT(*)::int AS count FROM exam_score_import_batches WHERE tenant_id = ? GROUP BY status ORDER BY status', user.tenantId),
    get('SELECT COUNT(*)::int AS count FROM exam_score_corrections WHERE tenant_id = ?', user.tenantId),
    get('SELECT COUNT(*)::int AS count FROM exams WHERE tenant_id = ? AND results_published_at IS NOT NULL', user.tenantId),
    all('SELECT id, label, results_published_at FROM exams WHERE tenant_id = ? ORDER BY COALESCE(exam_at, created_at) DESC, id DESC LIMIT 20', user.tenantId),
    tenantStorageUsage(user.tenantId),
  ]);
  const countByStatus = (rows) => Object.fromEntries(rows.map((row) => [row.status, Number(row.count) || 0]));
  return {
    provider: providerInfo(),
    users: Number(users?.count) || 0,
    aiRequests: Number(aiRequests?.count) || 0,
    aiErrors: Number(aiErrors?.count) || 0,
    auditLogs: Number(auditLogs?.count) || 0,
    pendingAccessRequests: Number(pendingAccessRequests?.count) || 0,
    onlineUsers: Number(onlineUsers?.count) || 0,
    sqlWriteEnabled: config.adminSqlWriteEnabled,
    governance: {
      storage: {
        files: Number(storage?.count) || 0,
        bytes: Number(storage?.bytes) || 0,
        usedBytes: quota.usedBytes,
        reservedFiles: quota.reservedFiles,
        limitBytes: quota.limitBytes,
        failedMedia: Number(failedMedia?.count) || 0,
        byBackend: storageBackends.map((row) => ({ backend: row.storage_backend, files: Number(row.count) || 0, bytes: Number(row.bytes) || 0 })),
      },
      notifications: { jobsByStatus: countByStatus(notificationJobs) },
      grades: {
        batchesByStatus: countByStatus(scoreBatches),
        corrections: Number(scoreCorrections?.count) || 0,
        publishedExams: Number(publishedExams?.count) || 0,
        exams: exams.map((exam) => ({ id: exam.id, label: exam.label, publishedAt: exam.results_published_at })),
      },
    },
  };
}
