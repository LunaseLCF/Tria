#!/usr/bin/env node
// Create the Neon schema and mirror the local SQLite data into the configured
// Neon branch. Set DATABASE_URL in the environment or in the project .env file.
const neon = require('../server/neon');

async function main() {
  if (!neon.enabled()) {
    console.error('DATABASE_URL is not configured. Add the Neon connection string to .env or the environment.');
    process.exit(1);
  }
  const args = new Set(process.argv.slice(2));
  if (args.has('--stats')) {
    const stats = await neon.neonStats();
    console.log('Neon row counts:', JSON.stringify(stats.counts));
    return;
  }
  const result = await neon.initNeon();
  console.log('Neon schema ready.');
  if (result && result.counts) console.log('Migrated row counts:', JSON.stringify(result.counts));
  const stats = await neon.neonStats();
  console.log('Neon row counts:', JSON.stringify(stats.counts));
}

main()
  .then(() => neon.close())
  .catch(err => {
    console.error('Neon setup failed:', err && err.message ? err.message : err);
    neon.close().finally(() => process.exit(1));
  });
