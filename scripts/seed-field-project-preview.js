// Seed fictional workers and assignments for the local field project preview.
const app = require('../index');
const preview = require('../data/field-project-preview');

async function seed(db) {
  if (!app.locals.localDatabase || !db) {
    throw new Error('The field preview requires a local development PostgreSQL database.');
  }

  await db.transaction(async trx => {
    const project = await trx('project').where({ project_id: preview.id }).forUpdate().first();
    const expectedTitle = /^(?:Field App Test\s*[-–—]\s*)?Rainwater Tank$/i;
    if (!project || !expectedTitle.test(project.project_name)) {
      throw new Error('Project 23 is not the Rainwater Tank preview project.');
    }

    const role = await trx('role').where({ role_name: 'Worker' }).first('role_id')
      || await trx('role').where({ role_name: 'Field Staff' }).first('role_id');
    if (!role) throw new Error('Install the field worker role before seeding the preview.');
    if (project.project_name !== preview.title) {
      await trx('project').where({ project_id: preview.id }).update({ project_name: preview.title });
    }

    for (const { first_name, last_name, email } of preview.workers) {
      const account = { first_name, last_name, email, account_status: 'Active' };
      const [worker] = await trx('user_account').insert(account).onConflict('email')
        .merge({ first_name, last_name, account_status: 'Active', removed_at: null }).returning('user_id');
      await trx('user_role').insert({
        user_id: worker.user_id, role_id: role.role_id, assigned_by: project.created_by,
      }).onConflict(['user_id', 'role_id']).ignore();

      const assignment = { user_id: worker.user_id, project_id: preview.id, assignment_status: 'Active' };
      const current = await trx('worker_project_assignment').where(assignment).first('assignment_id');
      if (current) {
        await trx('worker_project_assignment').where(current).update({ end_date: null, assigned_date: trx.fn.now() });
      } else {
        await trx('worker_project_assignment').insert({ ...assignment, assignment_role: 'Worker' });
      }
    }
  });
  console.log('Seeded three fictional workers for Rainwater Tank (project 23).');
}

const db = app.locals.db;
seed(db).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => db?.destroy());
