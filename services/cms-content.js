const path = require('node:path');
const { pages } = require('../data/page-editor');

const titles = { home: 'Home', about: 'About', involved: 'Get Involved', privacy: 'Privacy' };
const demoIdentity = 'srca-local-cms-demo-admin';

async function readPublishedContent(db, pageKey) {
  const { url, fields } = pages[pageKey];
  const rows = await db('public.cms_page as page')
    .join('public.cms_content_block as block', 'block.page_id', 'page.page_id')
    .leftJoin('public.media_asset as media', 'media.media_id', 'block.media_id')
    .where({ 'page.page_slug': url, 'page.page_status': 'Published' })
    .whereIn('block.block_key', fields.map(field => field.id))
    .select('block.block_key', 'block.body_text', 'block.heading', 'media.file_url');
  const content = {};
  for (const row of rows) {
    const field = fields.find(item => item.id === row.block_key);
    if (field.kind === 'photo') {
      if (row.file_url) content[field.id] = { src: row.file_url, alt: row.body_text ?? '' };
    } else {
      const text = row.body_text ?? row.heading;
      if (text !== null) content[field.id] = text;
    }
  }
  return content;
}

async function publishDatabaseContent(db, changes, editorId, { production = false } = {}) {
  await db.transaction(async trx => {
    // The local demo session has no database ID. Use a dedicated attribution account.
    if (!editorId) {
      if (production) throw new Error('A verified publishing identity is required.');
      await trx('public.user_account').insert({
        email: 'local-cms-admin@example.test',
        auth_identifier: demoIdentity,
        first_name: 'Local CMS',
        last_name: 'Demo Admin',
      }).onConflict('auth_identifier').ignore();
      const editor = await trx('public.user_account').where({ auth_identifier: demoIdentity }).first('user_id');
      editorId = editor.user_id;
    }

    for (const pageKey of Object.keys(changes).sort()) {
      const entries = Object.entries(changes[pageKey]);
      if (!entries.length) continue;
      const { url, fields } = pages[pageKey];
      const [{ page_id }] = await trx('public.cms_page').insert({
        page_slug: url, page_name: titles[pageKey], page_status: 'Published',
      }).onConflict('page_slug').merge(['page_status']).returning('page_id');
      const blocks = [];
      for (const [key, value] of entries) {
        let mediaId = null;
        const isPhoto = typeof value !== 'string';
        if (isPhoto) {
          const media = {
            file_name: path.posix.basename(value.src),
            storage_key: value.src,
            file_url: value.src,
            uploaded_by: editorId,
          };
          const existing = await trx('public.media_asset').where({ file_url: value.src })
            .orderBy('media_id').first('media_id');
          const [asset] = existing ? [existing] : await trx('public.media_asset').insert(media).returning('media_id');
          mediaId = asset.media_id;
        }
        blocks.push({
          page_id, block_key: key, body_text: isPhoto ? value.alt : value,
          display_order: fields.findIndex(field => field.id === key),
          media_id: mediaId, updated_by: editorId,
        });
      }
      await trx('public.cms_content_block').insert(blocks).onConflict(['page_id', 'block_key'])
        .merge(['body_text', 'display_order', 'media_id', 'updated_by']);
      await trx('public.audit_log').insert({ user_id: editorId, entity_name: 'cms_page', record_id: page_id, action_type: 'Published', change_summary: `Published fields: ${entries.map(([key]) => key).join(', ')}.` });
    }
  });
}

module.exports = { readPublishedContent, publishDatabaseContent };
