'use strict';

const { syncPhotoKey } = require('./photo-storage');

// Negative IDs distinguish photo IDs from legacy attachment IDs in existing
// offline snapshots. The photo table remains the source of truth.
async function listPhotos(db, reportId) {
  const rows = await db('photo as p').join('media_asset as m', 'm.media_id', 'p.media_id')
    .where('p.report_id', reportId).select('p.photo_id', 'm.file_name').orderBy('p.photo_id');
  return rows.map(row => ({ attachment_id: -row.photo_id, photo_id: row.photo_id, kind: 'photo', file_name: row.file_name }));
}

async function insertPhoto(trx, storage, reportId, actor, operationId, fileIndex, file) {
  const storageKey = syncPhotoKey(reportId, operationId, fileIndex);
  await storage.upload({ key: storageKey, body: file.content, contentType: file.content_type, verifyExisting: true });
  const [asset] = await trx('media_asset').insert({ file_name: file.file_name, storage_key: storageKey, file_type: file.content_type, uploaded_by: actor.id }).returning('media_id');
  await trx('photo').insert({ report_id: reportId, media_id: asset.media_id });
}

async function removePhotos(trx, reportId, photoIds) {
  if (!photoIds.length) return;
  const rows = await trx('photo as p').join('media_asset as m', 'm.media_id', 'p.media_id')
    .where('p.report_id', reportId).whereIn('p.photo_id', photoIds).select('p.photo_id', 'm.storage_key');
  if (!rows.length) return;
  await trx('photo').where('report_id', reportId).whereIn('photo_id', rows.map(row => row.photo_id)).delete();
  await trx('field_photo_cleanup').insert(rows.map(row => ({ storage_key: row.storage_key }))).onConflict('storage_key').ignore();
}

module.exports = { listPhotos, insertPhoto, removePhotos };
