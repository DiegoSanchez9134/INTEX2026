'use strict';

const express = require('express');
const { randomUUID } = require('node:crypto');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');
const { getSignedUrl } = require('@aws-sdk/cloudfront-signer');

const imageExtensions = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp']
]);
const jpegSignature = Buffer.from('ffd8ff', 'hex');
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');

const readPhotoBody = express.raw({
  type: [...imageExtensions.keys()],
  limit: 5 * 1024 * 1024,
  inflate: false
});

function imageType(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) return null;
  if (bytes.subarray(0, 3).equals(jpegSignature)) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(pngSignature)) return 'image/png';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' &&
      bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function isDatabaseId(value) {
  if (typeof value !== 'string' && !Number.isSafeInteger(value)) return false;
  return /^[1-9]\d{0,18}$/.test(String(value)) && BigInt(value) <= 9223372036854775807n;
}

function hasPermission(connection, userId, permissionName) {
  return connection('public.user_role as ur')
    .join('public.role_permission as rp', 'rp.role_id', 'ur.role_id')
    .join('public.permission as perm', 'perm.permission_id', 'rp.permission_id')
    .whereRaw('?? = ?::bigint', ['ur.user_id', userId])
    .where('perm.permission_name', permissionName)
    .select('ur.user_id');
}

function editableReport(connection, reportId, userId) {
  return connection('public.field_report')
    .whereRaw('?? = ?::bigint', ['report_id', reportId])
    .whereRaw('?? = ?::bigint', ['user_id', userId])
    .whereExists(hasPermission(connection, userId, 'Edit own drafts'))
    .select('report_id', 'report_status');
}

function photoKeyPath(storageKey, reportId) {
  const prefix = `field-photos/${reportId}/`;
  if (!storageKey.startsWith(prefix)) return null;
  const parts = storageKey.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) return null;
  return parts.map(encodeURIComponent).join('/');
}

function photoError(status, message) {
  return Object.assign(new Error(message), { photoStatus: status });
}

// Mount after production authentication. req.user.user_id must come from a
// verified sign-in mapped to public.user_account, never from request input.
module.exports = function createPhotoRoutes(db) {
  const router = express.Router();
  const bucket = process.env.PHOTO_BUCKET;
  const bucketRegion = process.env.PHOTO_BUCKET_REGION || 'us-east-2';
  const appOrigin = process.env.PHOTO_APP_ORIGIN;
  const cdnHost = process.env.PHOTO_CDN_HOST;
  const keyPairId = process.env.PHOTO_PUBLIC_KEY_ID;
  const secretArn = process.env.PHOTO_SIGNING_KEY_SECRET_ARN;
  const s3 = new S3Client({ region: bucketRegion });
  const secrets = new SecretsManagerClient({ region: 'us-east-2' });

  async function requirePhotoUser(req, res, next) {
    res.set('Cache-Control', 'private, no-store');
    const userId = req.user?.user_id;
    if (!isDatabaseId(userId)) {
      return res.status(401).json({ error: 'Sign in to access field photos.' });
    }
    if (!db) throw photoError(503, 'The photo database is unavailable.');

    const account = await db('public.user_account')
      .whereRaw('?? = ?::bigint', ['user_id', userId])
      .where('account_status', 'Active')
      .first('user_id');
    if (!account) return res.status(403).json({ error: 'An active account is required.' });
    req.photoUserId = account.user_id;
    return next();
  }

  async function authorizeUpload(req, res, next) {
    const { reportId } = req.params;
    if (!isDatabaseId(reportId)) throw photoError(400, 'Invalid report ID.');
    if (!bucket || !appOrigin) throw photoError(503, 'Photo uploads are unavailable.');
    if (req.get('Origin') !== appOrigin) throw photoError(403, 'Upload origin is forbidden.');

    const report = await editableReport(db, reportId, req.photoUserId).first();
    if (!report) throw photoError(404, 'Editable report not found.');
    if (report.report_status !== 'Draft') {
      throw photoError(409, 'Photos can only be added to draft reports.');
    }
    return next();
  }

  router.post('/field-reports/:reportId/photos', requirePhotoUser, authorizeUpload, readPhotoBody,
    async (req, res) => {
      const { reportId } = req.params;
      const userId = req.photoUserId;
      const contentType = imageType(req.body);
      if (!contentType || !req.is(contentType)) {
        throw photoError(415, 'Send a JPEG, PNG, or WebP image as the request body.');
      }

      const fileName = `${randomUUID()}.${imageExtensions.get(contentType)}`;
      const storageKey = `field-photos/${reportId}/${fileName}`;
      await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: storageKey,
        Body: req.body,
        ContentType: contentType,
        CacheControl: 'private, no-store',
        IfNoneMatch: '*'
      }));

      let readyToCommit = false;
      let photo;
      try {
        photo = await db.transaction(async trx => {
          const report = await editableReport(trx, reportId, userId).forUpdate().first();
          if (!report) throw photoError(404, 'Editable report not found.');
          if (report.report_status !== 'Draft') {
            throw photoError(409, 'Photos can only be added to draft reports.');
          }

          const [asset] = await trx('public.media_asset').insert({
            file_name: fileName,
            storage_key: storageKey,
            file_type: contentType,
            uploaded_by: userId
          }).returning('media_id');
          const [linkedPhoto] = await trx('public.photo').insert({
            report_id: report.report_id,
            media_id: asset.media_id
          }).returning('photo_id');

          readyToCommit = true;
          return linkedPhoto;
        });
      } catch (error) {
        if (readyToCommit) {
          // A lost COMMIT response can leave committed rows. Preserve the object.
          console.error('Field photo transaction outcome uncertain:', storageKey, error.code || error.name);
        } else {
          try {
            await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: storageKey }));
          } catch (cleanupError) {
            console.error('Field photo cleanup failed:', storageKey, cleanupError.name);
          }
        }
        throw error;
      }

      const photoId = String(photo.photo_id);
      return res.status(201).json({ photoId, link: `/photos/${photoId}/link` });
    });

  router.get('/photos/:photoId/link', requirePhotoUser, async (req, res) => {
    const { photoId } = req.params;
    const userId = req.photoUserId;
    if (!isDatabaseId(photoId)) throw photoError(400, 'Invalid photo ID.');

    const photo = await db('public.photo as p')
      .join('public.field_report as fr', 'fr.report_id', 'p.report_id')
      .join('public.media_asset as ma', 'ma.media_id', 'p.media_id')
      .whereRaw('?? = ?::bigint', ['p.photo_id', photoId])
      .where(function () {
        this.whereRaw('?? = ?::bigint', ['fr.user_id', userId])
          .orWhere(function () {
            this.whereIn('fr.report_status', ['Submitted', 'Returned', 'Approved'])
              .whereExists(hasPermission(db, userId, 'Review reports'));
          });
      })
      .first('fr.report_id', 'ma.storage_key');

    const path = photo && photoKeyPath(photo.storage_key, photo.report_id);
    if (!path) throw photoError(404, 'Photo not found.');
    if (!keyPairId || !secretArn || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(cdnHost || '')) {
      throw photoError(503, 'Photo links are unavailable.');
    }

    const { SecretString: privateKey } = await secrets.send(new GetSecretValueCommand({ SecretId: secretArn }));
    if (!privateKey) throw photoError(503, 'The photo signing key is unavailable.');

    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const url = getSignedUrl({
      url: `https://${cdnHost}/${path}`,
      keyPairId,
      privateKey,
      dateLessThan: expiresAt
    });
    return res.json({ url, expiresAt });
  });

  router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.photoStatus) return res.status(error.photoStatus).json({ error: error.message });
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ error: 'The photo exceeds the 5 MiB upload limit.' });
    }
    if (error.status >= 400 && error.status < 500) {
      return res.status(error.status).json({ error: 'The photo request could not be read.' });
    }
    console.error('Field photo request failed:', error.code || error.name);
    return res.status(500).json({ error: 'The photo request failed.' });
  });

  return router;
};
