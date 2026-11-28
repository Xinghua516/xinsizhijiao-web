import { access, chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectRoot } from './generate-runtime.mjs';

const requiredFiles = ['Dockerfile', '.dockerignore', 'compose.yaml', 'docker/entrypoint.sh'];

async function exists(file) {
  try {
    await access(path.join(projectRoot, file));
    return true;
  } catch {
    return false;
  }
}

export async function checkContainerDelivery() {
  const failures = [];
  for (const file of requiredFiles) {
    if (!(await exists(file))) failures.push(`容器交付缺少文件：${file}`);
  }
  if (failures.length) return failures;

  const [dockerfile, ignore, compose, entrypoint] = await Promise.all([
    readFile(path.join(projectRoot, 'Dockerfile'), 'utf8'),
    readFile(path.join(projectRoot, '.dockerignore'), 'utf8'),
    readFile(path.join(projectRoot, 'compose.yaml'), 'utf8'),
    readFile(path.join(projectRoot, 'docker/entrypoint.sh'), 'utf8'),
  ]);
  for (const token of ['FROM node:22-alpine AS build', 'FROM node:22-alpine AS runtime', 'USER node', 'HEALTHCHECK', 'ENTRYPOINT ["xinsizhijiao-entrypoint"]']) {
    if (!dockerfile.includes(token)) failures.push(`Dockerfile 缺少 ${token}`);
  }
  for (const token of ['COPY --chown=node:node server ./server', 'COPY --chown=node:node scripts ./scripts', 'COPY --chown=node:node data ./data', 'COPY --from=build --chown=node:node /app/dist ./dist']) {
    if (!dockerfile.includes(token)) failures.push(`Dockerfile 缺少运行时复制项：${token}`);
  }
  for (const pattern of ['node_modules/', '.env', 'motions/', 'archive/', 'backups/']) {
    if (!ignore.split(/\r?\n/).includes(pattern)) failures.push(`.dockerignore 未排除 ${pattern}`);
  }
  for (const token of ['NODE_ENV: production', 'env_file:', '.env.production', 'read_only: true', 'cap_drop:', 'no-new-privileges:true', 'KNOWLEDGE_HOST_PATH']) {
    if (!compose.includes(token)) failures.push(`compose.yaml 缺少 ${token}`);
  }
  if (/password\s*[:=]\s*[^\s$#{]/.test(compose + dockerfile)) failures.push('容器配置不得内置密码');
  const shell = spawnSync('sh', ['-n', path.join(projectRoot, 'docker/entrypoint.sh')], { encoding: 'utf8' });
  if (shell.status !== 0) failures.push(`docker/entrypoint.sh 语法错误：${shell.stderr.trim()}`);
  if (!entrypoint.includes('npm run db:migrate') || !entrypoint.includes('exec "$@"')) failures.push('容器入口必须执行迁移并传递启动命令');

  const temp = await mkdtemp(path.join(os.tmpdir(), 'xszj-container-check-'));
  try {
    const log = path.join(temp, 'calls.log');
    const fakeNpm = path.join(temp, 'npm');
    await writeFile(fakeNpm, `#!/bin/sh\nprintf '%s\\n' "$*" >> "$XSZJ_TEST_LOG"\n`, 'utf8');
    await chmod(fakeNpm, 0o755);
    const env = { ...process.env, PATH: temp + path.delimiter + process.env.PATH, XSZJ_TEST_LOG: log,
      INITIAL_ADMIN_EMAIL: 'admin@example.test', INITIAL_ADMIN_PASSWORD: 'test-only-password' };
    const started = spawnSync('sh', [path.join(projectRoot, 'docker/entrypoint.sh'), 'npm', 'start'], { env, encoding: 'utf8' });
    if (started.status !== 0) failures.push(`容器入口启动路径失败：${started.stderr.trim()}`);
    else {
      const calls = (await readFile(log, 'utf8')).trim().split(/\r?\n/);
      if (calls.join('|') !== 'run db:migrate|run db:bootstrap-admin|start') failures.push('容器入口迁移、管理员引导和启动顺序不正确');
    }
    const incomplete = spawnSync('sh', [path.join(projectRoot, 'docker/entrypoint.sh'), 'npm', 'start'], {
      env: { ...env, INITIAL_ADMIN_PASSWORD: '' }, encoding: 'utf8',
    });
    if (incomplete.status === 0 || !incomplete.stderr.includes('必须同时配置')) failures.push('容器入口必须拒绝不完整的首次管理员配置');
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  return failures;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const failures = await checkContainerDelivery();
  if (failures.length) {
    console.error(`检查失败（${failures.length} 项）：\n${failures.join('\n')}`);
    process.exitCode = 1;
  } else {
    console.log('容器交付静态检查通过：Dockerfile、Compose、入口与忽略规则完整。');
  }
}
