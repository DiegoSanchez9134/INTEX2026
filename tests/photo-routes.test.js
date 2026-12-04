// Access rules for standalone photo upload routes.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const createPhotoRoutes = require('../srca-photo-routes');

test('standalone photo upload requires verified identity and remains limited to drafts', async () => {
  const previousBucket = process.env.PHOTO_BUCKET;
  const previousOrigin = process.env.PHOTO_APP_ORIGIN;
  process.env.PHOTO_BUCKET = 'mock-bucket';
  process.env.PHOTO_APP_ORIGIN = 'https://app.example.test';
  const db = table => {
    const query = {};
    for (const name of ['join','whereRaw','where','whereNull','whereExists','select']) query[name] = () => query;
    query.first = async () => table === 'public.user_account' ? { user_id: 7 } : table === 'public.field_report' ? { report_id: 42, report_status: 'Submitted' } : null;
    return query;
  };
  const app = express();
  app.use((req, _res, next) => { if (req.get('X-Test-Identity') === 'verified') req.user = { user_id: 7 }; next(); });
  app.use(createPhotoRoutes(db));
  const server = app.listen(0);
  try {
    await new Promise(resolve => server.once('listening', resolve));
    const url = `http://127.0.0.1:${server.address().port}/field-reports/42/photos`;
    const options = { method: 'POST', headers: { Origin: 'https://app.example.test', 'Content-Type': 'image/jpeg' }, body: Buffer.from('mock') };
    assert.equal((await fetch(url, options)).status, 401);
    assert.equal((await fetch(url, { ...options, headers: { ...options.headers, 'X-Test-Identity': 'verified' } })).status, 409);
  } finally {
    await new Promise(resolve => server.close(resolve));
    if (previousBucket === undefined) delete process.env.PHOTO_BUCKET; else process.env.PHOTO_BUCKET = previousBucket;
    if (previousOrigin === undefined) delete process.env.PHOTO_APP_ORIGIN; else process.env.PHOTO_APP_ORIGIN = previousOrigin;
  }
});
