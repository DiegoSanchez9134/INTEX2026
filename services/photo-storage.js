'use strict';

const { createHash } = require('node:crypto');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');
const { getSignedUrl } = require('@aws-sdk/cloudfront-signer');

function photoError(status, message) {
  return Object.assign(new Error(message), { photoStatus: status });
}

function photoKeyPath(storageKey, reportId) {
  if (typeof storageKey !== 'string' || !storageKey.startsWith(`field-photos/${reportId}/`)) return null;
  const parts = storageKey.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) return null;
  return parts.map(encodeURIComponent).join('/');
}

// The report ID must be reserved durably before this key is used for a new
// offline report. The UUID and file index come from its immutable sync job.
function syncPhotoKey(reportId, operationId, fileIndex) {
  if (!/^[1-9]\d*$/.test(String(reportId)) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operationId || '') || !Number.isSafeInteger(fileIndex) || fileIndex < 0) {
    throw photoError(400, 'Invalid photo upload identity.');
  }
  return `field-photos/${reportId}/${operationId.toLowerCase()}-${fileIndex}.jpg`;
}

function createPhotoStorage({ env = process.env, s3, secrets, sign = getSignedUrl, now = Date.now } = {}) {
  const bucket = env.PHOTO_BUCKET;
  const region = env.PHOTO_BUCKET_REGION || 'us-east-2';
  const cdnHost = env.PHOTO_CDN_HOST;
  const keyPairId = env.PHOTO_PUBLIC_KEY_ID;
  const secretArn = env.PHOTO_SIGNING_KEY_SECRET_ARN;
  s3 ||= new S3Client({ region });
  secrets ||= new SecretsManagerClient({ region: 'us-east-2' });

  async function upload({ key, body, contentType, verifyExisting = false }) {
    if (!bucket) throw photoError(503, 'Photo uploads are unavailable.');
    try {
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, CacheControl: 'private, no-store', IfNoneMatch: '*' }));
      return { created: true };
    } catch (error) {
      if (!verifyExisting || (error.$metadata?.httpStatusCode !== 412 && error.name !== 'PreconditionFailed')) throw error;
      const existing = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      const bytes = Buffer.from(await existing.Body.transformToByteArray());
      const digest = value => createHash('sha256').update(value).digest('hex');
      if (existing.ContentType !== contentType || bytes.length !== body.length || digest(bytes) !== digest(body)) {
        throw photoError(409, 'An existing photo upload does not match this file.');
      }
      return { created: false };
    }
  }
  async function remove(key) {
    if (!bucket) throw photoError(503, 'Photo uploads are unavailable.');
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }
  async function signedLink(storageKey, reportId) {
    const path = photoKeyPath(storageKey, reportId);
    if (!path) throw photoError(404, 'Photo not found.');
    if (!keyPairId || !secretArn || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(cdnHost || '')) throw photoError(503, 'Photo links are unavailable.');
    const { SecretString: privateKey } = await secrets.send(new GetSecretValueCommand({ SecretId: secretArn }));
    if (!privateKey) throw photoError(503, 'The photo signing key is unavailable.');
    const expiresAt = new Date(now() + 5 * 60 * 1000).toISOString();
    return { url: sign({ url: `https://${cdnHost}/${path}`, keyPairId, privateKey, dateLessThan: expiresAt }), expiresAt };
  }
  return { upload, remove, signedLink, configured: Boolean(bucket) };
}

module.exports = { createPhotoStorage, photoKeyPath, syncPhotoKey, photoError };
