-- Workspace (functions/api/workspace/[[path]].ts): requests the tool library could not serve, votes on plots, saved plot
-- templates, and the connected machines each account has paired through the relay. Small, append-mostly tables.

CREATE TABLE IF NOT EXISTS workspace_tool_request (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  subject TEXT NOT NULL,
  user_id TEXT,
  message TEXT NOT NULL,
  answer TEXT,
  source TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspace_plot_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  subject TEXT NOT NULL,
  user_id TEXT,
  vote INTEGER NOT NULL,
  tool TEXT NOT NULL,
  template TEXT NOT NULL,
  spec TEXT NOT NULL,
  context TEXT
);

CREATE TABLE IF NOT EXISTS workspace_template (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  subject TEXT NOT NULL,
  user_id TEXT,
  template TEXT NOT NULL,
  name TEXT NOT NULL,
  spec TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS workspace_template_subject ON workspace_template (subject, created_at);

CREATE TABLE IF NOT EXISTS workspace_target (
  target_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS workspace_target_user ON workspace_target (user_id);
