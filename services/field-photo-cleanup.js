'use strict';

// Process only committed outbox rows. Retire unreferenced media rows first;
// PostgreSQL foreign keys keep media used by other features from being removed.
async function cleanupKey(db, storage, key) {
  if (!/^field-photos\/[1-9]\d*\/[^/]+$/.test(key)) throw new Error('Invalid queued photo key.');
  try {
    const ready = await db.transaction(async trx => {
      const item = await trx('field_photo_cleanup').where('storage_key',key).forUpdate().first();
      if (!item) return false;
      const inUse = await trx('photo as p').join('media_asset as m','m.media_id','p.media_id').where('m.storage_key',key).first('p.photo_id');
      if (inUse) return false;
      await trx('media_asset').where('storage_key',key).delete();
      return true;
    });
    if (!ready) return false;
  } catch (error) {
    if (error.code === '23503') return false;
    throw error;
  }
  return db.transaction(async trx => {
    const item = await trx('field_photo_cleanup').where('storage_key',key).forUpdate().first();
    if (!item || await trx('media_asset').where('storage_key',key).first('media_id')) return false;
    await storage.remove(key);
    await trx('field_photo_cleanup').where('storage_key',key).delete();
    return true;
  });
}

async function drainPhotoCleanup(db, storage, limit = 100) {
  const items = await db('field_photo_cleanup').select('storage_key').orderByRaw('COALESCE(last_attempted_at, queued_at), queued_at').limit(limit);
  let deleted = 0, failed = 0;
  for (const item of items) {
    try {
      await db('field_photo_cleanup').where('storage_key',item.storage_key).update({last_attempted_at:db.fn.now()});
      if (await cleanupKey(db,storage,item.storage_key)) deleted++;
    } catch (error) { failed++; console.error('Photo cleanup item failed:',error.code || error.name); }
  }
  return { examined:items.length, deleted, failed };
}
module.exports = { cleanupKey, drainPhotoCleanup };
