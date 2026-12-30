-- One arrangement of a usual view per person and place. Views of their own have
-- no slot, so the index leaves them free. It also serves the list of a person.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS uq_panel_view_owner_slot ON panel_view (workspace_id, owner_id, slot, (COALESCE(place_id, '')));
