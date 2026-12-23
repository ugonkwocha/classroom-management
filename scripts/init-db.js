#!/usr/bin/env node

const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { PrismaClient } = require('@prisma/client');

async function initializeDatabase() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const mode = process.env.DB_INIT_MODE || 'migrate';
  const prismaCli = path.resolve(__dirname, '../node_modules/prisma/build/index.js');
  if (mode === 'migrate') {
    execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], { stdio: 'inherit' });
    console.log('Database migrations applied successfully');
  } else if (mode === 'push' && process.env.NODE_ENV === 'development') {
    execFileSync(process.execPath, [prismaCli, 'db', 'push'], { stdio: 'inherit' });
  } else if (mode !== 'skip') {
    throw new Error('Use migrate or skip. Schema push is restricted to local development.');
  }

  // Skipping migrations must never skip the connection check.
  const db = new PrismaClient();
  try {
    await db.$queryRaw`SELECT 1`;
  } finally {
    await db.$disconnect();
  }
  if (process.env.RUN_DATABASE_SEED === 'true') {
    execFileSync(process.execPath, [path.join(__dirname, 'seed-admin.js')], { stdio: 'inherit' });
  }
  console.log('Database initialization phase complete.');
}

initializeDatabase().catch((error) => {
  console.error('Database initialization failed.', error.code || error.errorCode || error.message);
  process.exitCode = 1;
});
