// Drain the queued photo deletions and report any failures for another cleanup run.
'use strict';

const path = require('node:path');
if (!process.env.NODE_ENV || process.env.NODE_ENV === 'development') require('dotenv').config({ path:path.join(__dirname,'..','.env.local'), quiet:true });
const { createDatabase } = require('../config/database');
const { createPhotoStorage } = require('../services/photo-storage');
const { drainPhotoCleanup } = require('../services/field-photo-cleanup');

async function main() {
  const db = createDatabase();
  if (!db) throw new Error('Database not configured.');
  try { const result=await drainPhotoCleanup(db,createPhotoStorage()); console.log('Photo cleanup:',result); if (result.failed) process.exitCode=1; }
  finally { await db.destroy(); }
}
main().catch(error => { console.error('Photo cleanup failed:',error.code || error.message); process.exitCode=1; });
