CREATE TABLE IF NOT EXISTS workspaces (
 owner_id TEXT PRIMARY KEY NOT NULL,
 revision INTEGER NOT NULL CHECK(revision > 0),
 payload TEXT NOT NULL CHECK(json_valid(payload) AND length(CAST(payload AS BLOB)) <= 1500000),
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
