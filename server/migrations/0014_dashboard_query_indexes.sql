-- Indexes supporting dashboard date-range and recent-submission queries.

CREATE INDEX IF NOT EXISTS join_requests_created_at
  ON join_requests (created_at);

CREATE INDEX IF NOT EXISTS roster_changes_dashboard_at
  ON roster_changes (at)
  WHERE action <> 'sync';
