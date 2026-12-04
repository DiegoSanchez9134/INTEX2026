#!/usr/bin/env bash
# Run in AWS CloudShell: bash seed-solomon-projects.sh
# Requires psql and network access to the database. The database password is
# requested by psql, never supplied on the command line.
set -euo pipefail
if ! command -v psql >/dev/null 2>&1; then
  echo 'psql is not installed or is not on PATH.' >&2
  exit 1
fi
read -r -p 'RDS endpoint: ' srca_rds_endpoint
read -r -p 'Database administrator username: ' srca_db_user
if [[ -z "$srca_rds_endpoint" || -z "$srca_db_user" ]]; then
  echo 'Endpoint and username are required.' >&2
  exit 1
fi
# For certificate verification, set PGSSLROOTCERT to the AWS RDS CA bundle
# before running this script. The hostname must match its certificate.
if [[ -z "${PGSSLROOTCERT:-}" || ! -r "$PGSSLROOTCERT" ]]; then
  echo 'Set PGSSLROOTCERT to a readable AWS RDS CA bundle before running.' >&2
  exit 1
fi
export PGSSLMODE=verify-full
psql -X -v ON_ERROR_STOP=1 -h "$srca_rds_endpoint" -U "$srca_db_user" -d srca -W <<'SRCA_DEMO_SQL'
-- Demo projects for SRCA. Run as the schema owner after the application
-- migrations and after creating worker@example.test and admin@example.test.
-- All locations are approximate. Existing unmarked projects are not removed.
-- Reruns delete only records with BOTH our [DEMO] name and description marker.
-- If a marked project has reports, expenses or donation allocations, stop and
-- review it rather than delete it. Other foreign keys can also block cleanup.
-- Any error rolls back the entire transaction.
BEGIN;
SELECT pg_advisory_xact_lock(71326411);

CREATE TEMP TABLE demo_project_seed (
  project_name text PRIMARY KEY, pillar_key text NOT NULL,
  province text NOT NULL, village text NOT NULL,
  latitude numeric NOT NULL, longitude numeric NOT NULL,
  project_status text NOT NULL, budget numeric NOT NULL,
  beneficiaries integer NOT NULL, mission text NOT NULL,
  description text NOT NULL, assign_worker boolean NOT NULL
) ON COMMIT DROP;

INSERT INTO demo_project_seed VALUES
('[DEMO] Auki Learning Materials', 'Education', 'Malaita Province', 'Auki', -8.767, 160.703, 'Active', 52000, 180, 'Help students access learning materials.', 'Provide school supplies and teacher resources with local educators.', true),
('[DEMO] Honiara Skills Workshops', 'Job Creation', 'Honiara', 'Honiara', -9.445, 159.972, 'Active', 68000, 90, 'Support practical skills and livelihoods.', 'Run community-led training and mentorship workshops.', true),
('[DEMO] Gizo Rainwater Access', 'Basic Human Needs', 'Western Province', 'Gizo', -8.103, 156.841, 'Active', 110000, 240, 'Improve access to safe water.', 'Install rainwater storage and share maintenance training.', true),
('[DEMO] Tulagi Family Health Outreach', 'Basic Human Needs', 'Central Province', 'Tulagi', -9.104, 160.151, 'Active', 47000, 160, 'Support community health information.', 'Coordinate family health outreach with local partners.', false),
('[DEMO] Buala School Support', 'Education', 'Isabel Province', 'Buala', -8.145, 159.591, 'Active', 62000, 140, 'Support a welcoming place to learn.', 'Supply learning resources and improve classroom facilities.', false),
('[DEMO] Kirakira Market Skills', 'Job Creation', 'Makira-Ulawa Province', 'Kirakira', -10.455, 161.921, 'Planned', 41000, 75, 'Strengthen local livelihoods.', 'Plan practical business training with community members.', false),
('[DEMO] Lata Community Gardens', 'Basic Human Needs', 'Temotu Province', 'Lata', -10.725, 165.797, 'Planned', 39000, 110, 'Support household food security.', 'Plan community gardens and locally adapted growing workshops.', false),
('[DEMO] Taro Youth Learning', 'Education', 'Choiseul Province', 'Taro', -6.711, 156.397, 'Planned', 35500, 85, 'Expand youth learning opportunities.', 'Develop after-school activities with local educators.', false),
('[DEMO] Munda Water Stations', 'Basic Human Needs', 'Western Province', 'Munda', -8.327, 157.263, 'Completed', 72000, 200, 'Improve reliable access to water.', 'Completed water station improvements with community partners.', false),
('[DEMO] Honiara Sewing Training', 'Job Creation', 'Honiara', 'Honiara', -9.445, 159.972, 'Completed', 28000, 45, 'Build practical livelihood skills.', 'Completed a community sewing and small-business training program.', false);

CREATE TEMP TABLE old_demo_project_ids ON COMMIT DROP AS
 SELECT project_id FROM public.project
 WHERE project_name LIKE '[DEMO] %' AND description LIKE '[SRCA DEMO DATA v1]%';

DO $$
DECLARE missing_pillars text;
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM public.user_account u
   JOIN public.user_role ur ON ur.user_id=u.user_id
   JOIN public.role r ON r.role_id=ur.role_id
   JOIN public.role_permission rp ON rp.role_id=r.role_id
   JOIN public.permission p ON p.permission_id=rp.permission_id
   WHERE lower(btrim(u.email))='worker@example.test' AND u.account_status='Active'
     AND u.removed_at IS NULL AND r.role_name='Worker' AND p.permission_name='Submit field reports'
 ) THEN RAISE EXCEPTION 'Active worker@example.test with Worker role and Submit field reports permission is required'; END IF;
 IF NOT EXISTS (
   SELECT 1 FROM public.user_account u JOIN public.user_role ur ON ur.user_id=u.user_id
   JOIN public.role_permission rp ON rp.role_id=ur.role_id JOIN public.permission p ON p.permission_id=rp.permission_id
   WHERE lower(btrim(u.email))='admin@example.test' AND u.account_status='Active'
     AND u.removed_at IS NULL AND p.permission_name='Access admin workspace'
 ) THEN RAISE EXCEPTION 'Active admin@example.test with Access admin workspace permission is required'; END IF;
 SELECT string_agg(k.pillar_key, ', ') INTO missing_pillars
 FROM (SELECT DISTINCT pillar_key FROM demo_project_seed) k
 WHERE NOT EXISTS (
   SELECT 1 FROM public.pillar p WHERE p.is_active=true
   AND (lower(trim(p.pillar_name))=lower(k.pillar_key)
     OR k.pillar_key='Basic Human Needs' AND lower(trim(p.pillar_name)) IN ('water & sanitation','water and sanitation','clean water'))
 );
 IF missing_pillars IS NOT NULL THEN RAISE EXCEPTION 'Missing active pillars: %', missing_pillars; END IF;
 IF EXISTS (SELECT 1 FROM public.project p JOIN demo_project_seed s ON s.project_name=p.project_name WHERE coalesce(p.description,'') NOT LIKE '[SRCA DEMO DATA v1]%') THEN
   RAISE EXCEPTION 'A seed project name belongs to an unmarked project';
 END IF;
 IF EXISTS (SELECT 1 FROM old_demo_project_ids d WHERE EXISTS (SELECT 1 FROM public.field_report r WHERE r.project_id=d.project_id) OR EXISTS (SELECT 1 FROM public.expense e WHERE e.project_id=d.project_id) OR EXISTS (SELECT 1 FROM public.donation_allocation a WHERE a.project_id=d.project_id)) THEN
   RAISE EXCEPTION 'A marked demo project has reports, expenses or donation allocations; review before cleanup';
 END IF;
 -- Enforce the limit across the worker's existing active assignments too. Old
 -- marked assignments will be removed below; other assignments are preserved.
 IF (SELECT count(DISTINCT a.project_id) FROM public.worker_project_assignment a
     JOIN public.user_account u ON u.user_id=a.user_id
     WHERE lower(btrim(u.email))='worker@example.test' AND a.assignment_status='Active'
       AND a.project_id NOT IN (SELECT project_id FROM old_demo_project_ids))
     + (SELECT count(*) FROM demo_project_seed WHERE assign_worker) > 3 THEN
   RAISE EXCEPTION 'worker@example.test already has active non-demo assignments; adding demo projects would exceed three';
 END IF;
END $$;

DELETE FROM public.project_form_question WHERE form_version_id IN (SELECT form_version_id FROM public.project_form_version WHERE project_id IN (SELECT project_id FROM old_demo_project_ids));
DELETE FROM public.project_form_version WHERE project_id IN (SELECT project_id FROM old_demo_project_ids);
DELETE FROM public.worker_project_assignment WHERE project_id IN (SELECT project_id FROM old_demo_project_ids);
DELETE FROM public.project_budget WHERE project_id IN (SELECT project_id FROM old_demo_project_ids);
DELETE FROM public.project_milestone WHERE project_id IN (SELECT project_id FROM old_demo_project_ids);
DELETE FROM public.project WHERE project_id IN (SELECT project_id FROM old_demo_project_ids);

INSERT INTO public.project (project_name, pillar_id, region_or_island, city_or_village, country, latitude, longitude, project_status, target_beneficiaries, mission, description, created_by)
SELECT s.project_name, pil.pillar_id, s.province, s.village, 'Solomon Islands', s.latitude, s.longitude, s.project_status, s.beneficiaries, s.mission, '[SRCA DEMO DATA v1] ' || s.description, admin.user_id
FROM demo_project_seed s
CROSS JOIN LATERAL (
 SELECT p.pillar_id FROM public.pillar p WHERE p.is_active=true
 AND (lower(trim(p.pillar_name))=lower(s.pillar_key) OR s.pillar_key='Basic Human Needs' AND lower(trim(p.pillar_name)) IN ('water & sanitation','water and sanitation','clean water'))
 ORDER BY CASE WHEN lower(trim(p.pillar_name))=lower(s.pillar_key) THEN 0 ELSE 1 END, p.pillar_id LIMIT 1
) pil
CROSS JOIN LATERAL (SELECT user_id FROM public.user_account WHERE lower(btrim(email))='admin@example.test' AND account_status='Active' AND removed_at IS NULL LIMIT 1) admin;
INSERT INTO public.project_budget (project_id, approved_amount, budget_status)
SELECT p.project_id, s.budget, CASE WHEN s.project_status='Planned' THEN 'Draft' ELSE 'Approved' END
FROM demo_project_seed s JOIN public.project p ON p.project_name=s.project_name AND p.description LIKE '[SRCA DEMO DATA v1]%';
INSERT INTO public.worker_project_assignment (project_id, user_id, assignment_role, assignment_status)
SELECT p.project_id, u.user_id, 'Project team', 'Active'
FROM demo_project_seed s JOIN public.project p ON p.project_name=s.project_name AND p.description LIKE '[SRCA DEMO DATA v1]%'
JOIN public.user_account u ON lower(btrim(u.email))='worker@example.test' AND u.account_status='Active' AND u.removed_at IS NULL
WHERE s.assign_worker;

SELECT p.project_id, p.project_name, p.city_or_village, p.region_or_island, p.project_status,
       s.assign_worker AS assigned_to_demo_worker
FROM demo_project_seed s JOIN public.project p ON p.project_name=s.project_name AND p.description LIKE '[SRCA DEMO DATA v1]%'
ORDER BY p.project_name;
COMMIT;

SRCA_DEMO_SQL
