-- Disposable subset for production HTTP tests; never a deployment migration.
ALTER TABLE project ALTER COLUMN pillar_id DROP NOT NULL;
ALTER TABLE project ADD COLUMN project_type text, ADD COLUMN mission text, ADD COLUMN next_step text,
 ADD COLUMN latitude numeric, ADD COLUMN longitude numeric, ADD COLUMN updated_at timestamptz DEFAULT now();
ALTER TABLE pillar ADD COLUMN is_active boolean DEFAULT true;
CREATE TABLE project_budget (budget_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, project_id integer REFERENCES project(project_id), approved_amount numeric, budget_status text);
CREATE TABLE expense (expense_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, project_id integer REFERENCES project(project_id), amount numeric, approval_status text, currency_code text);
CREATE TABLE donation_allocation (allocation_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, project_id integer REFERENCES project(project_id));
CREATE TABLE project_milestone (milestone_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, project_id integer REFERENCES project(project_id));
CREATE TABLE question_library (question_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY);
CREATE TABLE project_form_question (project_question_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, form_version_id integer REFERENCES project_form_version(form_version_id));
CREATE TABLE report_answer (answer_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, report_id integer REFERENCES field_report(report_id));
ALTER TABLE media_asset ADD COLUMN file_url text;
DROP TABLE cms_content_block;
CREATE TABLE cms_page (page_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, page_slug text UNIQUE NOT NULL, page_name text NOT NULL, page_status text NOT NULL);
CREATE TABLE cms_content_block (block_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 page_id integer REFERENCES cms_page(page_id), block_key text NOT NULL, body_text text, heading text,
 display_order integer, media_id integer REFERENCES media_asset(media_id), updated_by integer REFERENCES user_account(user_id), UNIQUE(page_id,block_key));
