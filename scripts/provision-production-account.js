// Interactive operator command. Passwords never appear in argv, environment,
// shell history, terminal echo, or application logs.
const readline = require('node:readline/promises');
const { Writable } = require('node:stream');
const { createDatabase } = require('../config/database');
const { createAccount, resetPassword, assignProject } = require('../services/provision-accounts');

async function main() {
  const action = process.argv[2];
  if (process.argv.length !== 3 || !['create', 'reset-password', 'assign-project'].includes(action)) throw new Error('Usage: node scripts/provision-production-account.js create|reset-password|assign-project (all values are prompted).');
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.AUTH_PROVISIONING !== 'true' || process.env.NODE_ENV !== 'production') throw new Error('Use an interactive terminal with NODE_ENV=production and AUTH_PROVISIONING=true.');
  let muted = false;
  const output = new Writable({ write(chunk, _encoding, done) { if (!muted) process.stdout.write(chunk); done(); } });
  output.isTTY = true;
  const prompt = readline.createInterface({ input: process.stdin, output, terminal: true });
  let db;
  async function secret(label) {
    process.stdout.write(label);
    muted = true;
    try { return await prompt.question(''); }
    finally { muted = false; process.stdout.write('\n'); }
  }
  try {
    if (await prompt.question('Type the database name to confirm the target: ') !== process.env.DATABASE_NAME) throw new Error('Database confirmation did not match.');
    const email = await prompt.question(action === 'assign-project' ? 'Worker email: ' : 'Account email: ');
    let values;
    if (action === 'assign-project') values = { workerEmail: email, projectId: Number(await prompt.question('Existing project ID with a published form: ')), actorEmail: await prompt.question('Authorizing administrator email: ') };
    else {
      values = { email };
      if (action === 'create') Object.assign(values, { firstName: await prompt.question('First name: '), lastName: await prompt.question('Last name: '), role: await prompt.question('Role (admin/worker/reviewer): ') });
      values.password = await secret('Unique password (15–128 characters, hidden): ');
      if (values.password !== await secret('Confirm password (hidden): ')) throw new Error('Passwords did not match.');
    }
    db = createDatabase(process.env);
    if (!db) throw new Error('Explicit database configuration is required.');
    if (action === 'create') await createAccount(db, values);
    else if (action === 'reset-password') await resetPassword(db, email, values.password);
    else await assignProject(db, values);
    console.log('Production account operation completed.');
  } finally { prompt.close(); if (db) await db.destroy(); }
}
main().catch(error => {
  // Database errors may contain bindings, including a password hash. Never log them.
  console.error(error.code ? `Provisioning failed (${error.code}). No credentials were logged.` : error.message);
  process.exitCode = 1;
});
