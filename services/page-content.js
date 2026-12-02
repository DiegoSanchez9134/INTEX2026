const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { pages, photos } = require('../data/page-editor');

const photoPaths = new Set(photos.map(photo => photo.src));

function contentFile() {
  return process.env.SRCA_DEMO_CONTENT_FILE || path.join(__dirname, '../data/page-content.local.json');
}

const uploadPrefix = '/demo-content-photos/';
const uploadName = /^[a-f0-9]{64}\.(jpg|png|webp)$/;
const uploadLimit = 5 * 1024 * 1024;

function uploadDirectory() {
  return contentFile() + '.photos';
}

function uploadPath(name) {
  return uploadName.test(name) ? path.join(uploadDirectory(), name) : null;
}

function uploadedPhotoPath(src) {
  if (typeof src !== 'string' || !src.startsWith(uploadPrefix)) return null;
  return uploadPath(src.slice(uploadPrefix.length));
}

function storePhoto(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12 || bytes.length > uploadLimit) return null;

  let extension;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) extension = 'jpg';
  else if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) extension = 'png';
  else if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') extension = 'webp';
  else return null;

  const name = createHash('sha256').update(bytes).digest('hex') + '.' + extension;
  fs.mkdirSync(uploadDirectory(), { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(uploadPath(name), bytes, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return uploadPrefix + name;
}

function isPublishedPhoto(src) {
  return Object.values(readContent()).some(page => Object.values(page).some(value => value?.src === src));
}

function readContent() {
  try {
    return JSON.parse(fs.readFileSync(contentFile(), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

function validateChanges(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const changes = {};
  for (const [pageKey, values] of Object.entries(body)) {
    if (!Object.hasOwn(pages, pageKey) || !values || typeof values !== 'object' || Array.isArray(values)) return null;
    changes[pageKey] = {};
    for (const [id, value] of Object.entries(values)) {
      const field = pages[pageKey].fields.find(item => item.id === id);
      if (!field) return null;
      if (field.kind === 'text') {
        if (typeof value !== 'string' || !value.trim() || value.length > (field.singleLine ? 160 : 4000)) return null;
        changes[pageKey][id] = value;
      } else {
        if (!value || typeof value.alt !== 'string' || value.alt.length > 300) return null;
        const uploaded = uploadedPhotoPath(value.src);
        if (!photoPaths.has(value.src) && (!uploaded || !fs.existsSync(uploaded))) return null;
        changes[pageKey][id] = { src: value.src, alt: value.alt };
      }
    }
  }
  return changes;
}

function publishContent(changes) {
  const stored = readContent();
  for (const [key, values] of Object.entries(changes)) {
    stored[key] = { ...stored[key], ...values };
  }
  const file = contentFile();
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, JSON.stringify(stored, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

module.exports = { readContent, publishContent, validateChanges, storePhoto, uploadedPhotoPath, uploadPrefix, uploadLimit, isPublishedPhoto };
