// Photo keys, upload retries and signed link behavior.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { createPhotoStorage, syncPhotoKey } = require('../services/photo-storage');

test('sync keys are stable per report, operation and file index', () => {
  const operation = '8fd18c26-9901-4a6a-b468-c080473733cd';
  assert.equal(syncPhotoKey(42, operation, 0), `field-photos/42/${operation}-0.jpg`);
  assert.notEqual(syncPhotoKey(42, operation, 0), syncPhotoKey(42, operation, 1));
  assert.throws(() => syncPhotoKey('../42', operation, 0), /Invalid/);
  assert.throws(() => syncPhotoKey(42, operation, -1), /Invalid/);
});

test('conditional photo upload reuses only an identical object', async () => {
  const objects = new Map();
  const s3 = { async send(command) {
    const { Key, Body, ContentType, IfNoneMatch } = command.input;
    if (command instanceof PutObjectCommand) {
      assert.equal(IfNoneMatch, '*');
      if (objects.has(Key)) throw Object.assign(new Error('exists'), { $metadata: { httpStatusCode: 412 } });
      objects.set(Key, { bytes: Buffer.from(Body), type: ContentType }); return {};
    }
    assert.ok(command instanceof GetObjectCommand);
    const item = objects.get(Key);
    return { ContentType: item.type, Body: { transformToByteArray: async () => item.bytes } };
  } };
  const storage = createPhotoStorage({ env: { PHOTO_BUCKET: 'test' }, s3, secrets: {} });
  const input = { key: 'field-photos/42/operation-0.jpg', body: Buffer.from('mock photo'), contentType: 'image/jpeg', verifyExisting: true };
  assert.equal((await storage.upload(input)).created, true);
  assert.equal((await storage.upload(input)).created, false);
  await assert.rejects(storage.upload({ ...input, body: Buffer.from('different') }), /does not match/);
  await assert.rejects(storage.upload({ ...input, contentType: 'image/png' }), /does not match/);
});

test('signed links keep the report prefix and expire in five minutes', async () => {
  let signed;
  const storage = createPhotoStorage({
    env: { PHOTO_CDN_HOST: 'cdn.example.test', PHOTO_PUBLIC_KEY_ID: 'id', PHOTO_SIGNING_KEY_SECRET_ARN: 'secret' },
    s3: {}, secrets: { send: async () => ({ SecretString: 'private key' }) },
    now: () => 0, sign: input => { signed = input; return 'signed-url'; }
  });
  assert.deepEqual(await storage.signedLink('field-photos/42/a b.jpg', 42), { url: 'signed-url', expiresAt: '1970-01-01T00:05:00.000Z' });
  assert.equal(signed.url, 'https://cdn.example.test/field-photos/42/a%20b.jpg');
  assert.equal(signed.dateLessThan, '1970-01-01T00:05:00.000Z');
  await assert.rejects(storage.signedLink('field-photos/43/a.jpg', 42), /not found/);
  await assert.rejects(storage.signedLink('field-photos/42/../other', 42), /not found/);
});
