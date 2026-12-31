DROP TRIGGER IF EXISTS issue_step_passage_record ON issue;
DROP FUNCTION IF EXISTS record_issue_step_passage();
DROP TRIGGER IF EXISTS issue_workflow_override_clear ON issue;
DROP FUNCTION IF EXISTS clear_issue_workflow_override();
