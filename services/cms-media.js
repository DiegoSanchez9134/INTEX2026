const { createHash } = require('node:crypto');
const sharp = require('sharp');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const prefix = 'cms-public/';
function createCmsMedia({ env = process.env, s3 } = {}) {
  let origin;
  try { const url = new URL(env.CMS_MEDIA_CDN_ORIGIN); if (url.protocol === 'https:' && url.origin === env.CMS_MEDIA_CDN_ORIGIN) origin = url.origin; } catch { /* Fail closed below. */ }
  s3 ||= new S3Client({ region: env.CMS_MEDIA_BUCKET_REGION || 'us-east-2' });
  return {
    async upload(db, bytes, actorId) {
      if (!env.CMS_MEDIA_BUCKET || !origin) throw Object.assign(new Error('Website image storage is not configured.'), { status: 503 });
      if (!Buffer.isBuffer(bytes) || bytes.length > 5 * 1024 * 1024) throw Object.assign(new Error('Choose an image up to 5 MB.'), { status: 400 });
      let body;
      try { body = await sharp(bytes, { limitInputPixels: 40000000, animated: false }).rotate().resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer(); }
      catch { throw Object.assign(new Error('Choose a valid JPEG, PNG, or WebP image.'), { status: 400 }); }
      const key = prefix + createHash('sha256').update(body).digest('hex') + '.jpg';
      const url = origin + '/' + key;
      // Immutable content keys make retries and two-instance uploads harmless.
      await s3.send(new PutObjectCommand({ Bucket: env.CMS_MEDIA_BUCKET, Key: key, Body: body, ContentType: 'image/jpeg', CacheControl: 'public, max-age=31536000, immutable' }));
      await db('media_asset').insert({ storage_key: key, file_url: url, file_name: key.slice(prefix.length), file_type: 'image/jpeg', uploaded_by: actorId });
      return url;
    }
  };
}
module.exports = { createCmsMedia, prefix };
