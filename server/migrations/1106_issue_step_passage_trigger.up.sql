-- Records each stay of a task on a status, and ends a returns hold once the
-- task is moved or given to someone else.
CREATE OR REPLACE FUNCTION record_issue_step_passage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.status IS DISTINCT FROM OLD.status THEN
            UPDATE issue_step_passage SET left_at = clock_timestamp()
            WHERE issue_id = NEW.id AND left_at IS NULL;
            INSERT INTO issue_step_passage (workspace_id, issue_id, status_key, from_status_key)
            VALUES (NEW.workspace_id, NEW.id, NEW.status, OLD.status);
        ELSIF NEW.assignee_id IS NOT DISTINCT FROM OLD.assignee_id THEN
            RETURN NULL;
        END IF;
        UPDATE issue_workflow_state SET hold_reason = '', held_at = NULL
        WHERE issue_id = NEW.id AND hold_reason <> '';
    ELSE
        INSERT INTO issue_step_passage (workspace_id, issue_id, status_key)
        VALUES (NEW.workspace_id, NEW.id, NEW.status);
    END IF;
    RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS issue_step_passage_record ON issue;
CREATE TRIGGER issue_step_passage_record
    AFTER INSERT OR UPDATE OF status, assignee_id ON issue
    FOR EACH ROW EXECUTE FUNCTION record_issue_step_passage();

-- A workflow set on one issue (a sub-issue of a step with a child workflow)
-- ends when the issue changes project: it then follows the new project's.
CREATE OR REPLACE FUNCTION clear_issue_workflow_override() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.workflow_id := NULL;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS issue_workflow_override_clear ON issue;
CREATE TRIGGER issue_workflow_override_clear
    BEFORE UPDATE OF project_id ON issue
    FOR EACH ROW
    WHEN (NEW.project_id IS DISTINCT FROM OLD.project_id AND OLD.workflow_id IS NOT NULL)
    EXECUTE FUNCTION clear_issue_workflow_override();
