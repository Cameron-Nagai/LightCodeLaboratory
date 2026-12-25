CREATE TABLE diagram_links (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  view TEXT NOT NULL CHECK (view IN ('editor', 'schematic')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  image BLOB NOT NULL CHECK (typeof(image) = 'blob' AND length(image) <= 1500000)
);
CREATE INDEX diagram_links_owner ON diagram_links(account_id, created_at);
