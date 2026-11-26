import { migrate, closeDb, withDatabaseContext } from '../server/db.mjs';
import { bootstrapProductionAdmin, databaseSummary, openDatabaseInfo, seedDatabase, resetDemoData } from '../server/seed.mjs';

const command = process.argv[2];
const force = process.argv.includes('--yes') || process.argv.includes('--force');

try {
  await withDatabaseContext({ bypassRls: true }, async () => {
  if (command === 'migrate') {
    console.log('迁移完成：', await migrate());
  } else if (command === 'bootstrap-admin') {
    console.log('正式管理员引导：', await bootstrapProductionAdmin({
      email: process.env.INITIAL_ADMIN_EMAIL, password: process.env.INITIAL_ADMIN_PASSWORD,
      name: process.env.INITIAL_ADMIN_NAME || '系统管理员',
    }));
  } else if (command === 'seed') {
    console.log('种子数据：', await seedDatabase());
  } else if (command === 'reset') {
    if (!force) throw new Error('演示数据重置需要 --yes 确认');
    console.log('演示数据已重置：', await resetDemoData());
  } else if (command === 'status') {
    console.log(JSON.stringify(await openDatabaseInfo(), null, 2));
  } else {
    console.log('用法：npm run db:migrate | db:bootstrap-admin | db:seed | db:reset | db:status');
    console.log('当前统计：', await databaseSummary());
  }
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await closeDb();
}
