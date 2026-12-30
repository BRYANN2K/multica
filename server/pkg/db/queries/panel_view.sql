-- name: LockPanelViews :exec
-- One writer at a time per person, so two creates of the same view cannot both
-- insert it.
SELECT pg_advisory_xact_lock(hashtextextended('panel_view:' || (@workspace_id::uuid)::text || ':' || (@owner_id::uuid)::text, 0));

-- name: ListPanelViews :many
SELECT sqlc.embed(v),
    (v.revision = 1 OR EXISTS (
        SELECT 1 FROM panel_view_revision r WHERE r.view_id = v.id AND r.revision = v.revision - 1
    ))::boolean AS can_undo
FROM panel_view v
WHERE v.workspace_id = @workspace_id AND v.owner_id = @owner_id
ORDER BY v.created_at, v.id;

-- name: LockPanelView :one
SELECT * FROM panel_view
WHERE id = @id AND workspace_id = @workspace_id AND owner_id = @owner_id
FOR UPDATE;

-- name: FindPanelView :one
-- The view a create changes instead: the person's arrangement of a usual view,
-- or their own view of the same name at the same place.
SELECT * FROM panel_view
WHERE workspace_id = @workspace_id AND owner_id = @owner_id
  AND slot IS NOT DISTINCT FROM sqlc.narg(slot)::text
  AND place_id IS NOT DISTINCT FROM sqlc.narg(place_id)::text
  AND place_kind = @place_kind
  AND (slot IS NOT NULL OR title = @title)
ORDER BY created_at, id
LIMIT 1
FOR UPDATE;

-- name: CountPanelViews :one
SELECT count(*) FROM panel_view WHERE workspace_id = @workspace_id AND owner_id = @owner_id;

-- name: CreatePanelView :one
INSERT INTO panel_view (workspace_id, owner_id, title, slot, place_kind, place_id, kind, blocks, html, created_by_type, created_by_id, changed_by_type, changed_by_id)
VALUES (@workspace_id, @owner_id, @title, sqlc.narg(slot), @place_kind, sqlc.narg(place_id), @kind, @blocks, sqlc.narg(html), @created_by_type, @created_by_id, @created_by_type, @created_by_id)
RETURNING *;

-- name: SavePanelViewRevision :exec
-- Keeps what the view says now, before a change.
INSERT INTO panel_view_revision (view_id, revision, title, kind, blocks, html, changed_by_type, changed_by_id)
SELECT v.id, v.revision, v.title, v.kind, v.blocks, v.html, v.changed_by_type, v.changed_by_id FROM panel_view v WHERE v.id = @view_id;

-- name: PrunePanelViewRevisions :exec
DELETE FROM panel_view_revision WHERE view_id = @view_id AND revision < @oldest_kept::integer;

-- name: ChangePanelView :one
UPDATE panel_view
SET title = @title, kind = @kind, blocks = @blocks, html = sqlc.narg(html), changed_by_type = @changed_by_type, changed_by_id = @changed_by_id, revision = revision + 1, updated_at = now()
WHERE id = @id
RETURNING *;

-- name: TakePanelViewRevision :one
DELETE FROM panel_view_revision WHERE view_id = @view_id AND revision = @revision
RETURNING *;

-- name: RestorePanelView :one
UPDATE panel_view
SET title = @title, kind = @kind, blocks = @blocks, html = sqlc.narg(html), changed_by_type = @changed_by_type, changed_by_id = @changed_by_id, revision = @revision, updated_at = now()
WHERE id = @id
RETURNING *;

-- name: DeletePanelView :exec
WITH revisions AS (
    DELETE FROM panel_view_revision WHERE view_id = @id
)
DELETE FROM panel_view WHERE id = @id;

-- name: DeletePanelViewsByOwner :exec
WITH revisions AS (
    DELETE FROM panel_view_revision
    WHERE view_id IN (SELECT id FROM panel_view WHERE panel_view.workspace_id = @workspace_id AND panel_view.owner_id = @owner_id)
)
DELETE FROM panel_view WHERE panel_view.workspace_id = @workspace_id AND panel_view.owner_id = @owner_id;

-- name: HasPanelViewRevision :one
SELECT EXISTS (SELECT 1 FROM panel_view_revision WHERE view_id = @view_id AND revision = @revision);
