-- The pull requests a chat talks about: named in an answer, or opened by its
-- agent. It tells the daemons which ones to keep fresh when no GitHub App
-- does, even without a task. Names are lowercase, because GitHub ignores case.
-- No foreign keys: chat and workspace teardown remove the rows in application
-- code, and a pull request can be named before it is mirrored.
CREATE TABLE IF NOT EXISTS chat_pull_request (
    chat_session_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    repo_owner text NOT NULL,
    repo_name text NOT NULL,
    pr_number integer NOT NULL,
    opened boolean NOT NULL DEFAULT false,
    seen_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (chat_session_id, repo_owner, repo_name, pr_number)
);
