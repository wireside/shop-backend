const { runner } = require('node-pg-migrate');
const { postgresConfig } = require('../src/database/postgres-config.ts');

async function migrate() {
  await runner({
    databaseUrl: postgresConfig(),
    dir: 'migrations',
    migrationsTable: 'pgmigrations',
    direction: 'up',
    schema: 'public',
    schemaIsDefault: true,
    checkOrder: true,
    singleTransaction: true,
  });
}

migrate().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
