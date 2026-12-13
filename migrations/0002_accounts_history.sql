CREATE TABLE accounts(account_id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))), storage_key TEXT NOT NULL UNIQUE, issuer TEXT NOT NULL, subject TEXT NOT NULL, UNIQUE(issuer,subject));
INSERT INTO accounts(storage_key,issuer,subject) SELECT owner_id,'legacy:unbound',owner_id FROM workspaces;
CREATE TRIGGER require_account BEFORE INSERT ON workspaces WHEN NOT EXISTS (SELECT 1 FROM accounts WHERE storage_key=NEW.owner_id) BEGIN SELECT RAISE(ABORT,'Missing account'); END;
CREATE TABLE workspace_history(storage_key TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL, saved_at TEXT NOT NULL, archived_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(storage_key,revision));
CREATE TRIGGER archive_workspace BEFORE UPDATE OF payload ON workspaces WHEN NEW.revision > OLD.revision BEGIN
 INSERT INTO workspace_history(storage_key,revision,payload,saved_at) VALUES(OLD.owner_id,OLD.revision,OLD.payload,OLD.updated_at);
 DELETE FROM workspace_history WHERE storage_key=OLD.owner_id AND revision <= OLD.revision-10 AND revision NOT IN (SELECT MIN(revision) FROM workspace_history WHERE storage_key=OLD.owner_id AND archived_at >= datetime('now','-7 days') GROUP BY date(archived_at));
END;
