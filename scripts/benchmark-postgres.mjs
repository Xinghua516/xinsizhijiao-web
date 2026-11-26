import pg from 'pg';
import { config } from '../server/config.mjs';
import { closeDb, databaseSslOptions } from '../server/db.mjs';

const pool = new pg.Pool({
  ...(config.databaseUrl ? { connectionString: config.databaseUrl } : {
    host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
  }),
  ...(databaseSslOptions === undefined ? {} : { ssl: databaseSslOptions }),
  max: 1,
  connectionTimeoutMillis: 5000,
});
let client;
try {
  client = await pool.connect();
  await client.query('BEGIN');
  await client.query(`CREATE TEMP TABLE questions (
    id text PRIMARY KEY, tenant_id text NOT NULL, author_id text, course_id text, created_at timestamptz NOT NULL
  ) ON COMMIT DROP`);
  await client.query(`CREATE TEMP TABLE answers (
    id text PRIMARY KEY, question_id text NOT NULL, content text NOT NULL, created_at timestamptz NOT NULL
  ) ON COMMIT DROP`);
  await client.query(`INSERT INTO questions
    SELECT lpad(g::text, 8, '0'), 'demo',
      CASE WHEN g % 1000 = 0 THEN 'teacher-1' ELSE 'student-' || (g % 275)::text END,
      CASE WHEN g % 5 = 0 THEN 'course-999' ELSE 'course-' || (101 + g % 3)::text END,
      timestamptz '2026-01-01 00:00:00+00' + g * interval '1 second'
    FROM generate_series(1, 50000) AS g`);
  await client.query(`INSERT INTO answers
    SELECT q.id || '-' || n::text, q.id, 'answer-' || n::text, q.created_at + n * interval '1 minute'
    FROM questions q CROSS JOIN generate_series(1, 3) AS n`);
  await client.query('CREATE INDEX idx_questions_tenant_created ON questions(tenant_id, created_at DESC, id DESC)');
  await client.query('CREATE INDEX idx_questions_course ON questions(course_id)');
  await client.query('CREATE INDEX idx_questions_author ON questions(author_id)');
  await client.query('CREATE INDEX idx_answers_question_latest ON answers(question_id, created_at DESC, id DESC)');
  await client.query('ANALYZE questions');
  await client.query('ANALYZE answers');

  const { rows } = await client.query(`EXPLAIN (ANALYZE, BUFFERS, SUMMARY)
    SELECT q.*, a.content AS latest_answer_content, a.created_at AS latest_answer_created_at
    FROM (
      SELECT q.*
      FROM questions q
      WHERE q.tenant_id = 'demo'
        AND (q.author_id = 'teacher-1' OR q.course_id IN ('course-101', 'course-102', 'course-103'))
      ORDER BY q.created_at DESC, q.id DESC
      LIMIT 200
    ) q
    LEFT JOIN answers a ON a.id = (
      SELECT latest.id
      FROM answers latest
      WHERE latest.question_id = q.id
      ORDER BY latest.created_at DESC, latest.id DESC
      LIMIT 1
    )
    ORDER BY q.created_at DESC, q.id DESC`);

  console.log('PostgreSQL bootstrap question-query plan (50,000 questions / 150,000 answers; temporary fixture only):');
  console.log(rows.map((row) => row['QUERY PLAN']).join('\n'));
} catch (error) {
  console.error(`PostgreSQL benchmark failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (client) {
    try { await client.query('ROLLBACK'); } catch {}
    client.release();
  }
  await pool.end();
  await closeDb();
}