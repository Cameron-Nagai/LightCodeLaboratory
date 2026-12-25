CREATE TABLE usage_daily (
  day TEXT NOT NULL,
  event TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('public', 'guest', 'account')),
  screen TEXT NOT NULL CHECK (screen IN ('compact', 'wide')),
  total INTEGER NOT NULL,
  PRIMARY KEY (day, event, mode, screen)
) WITHOUT ROWID;

CREATE VIEW usage_last_7_days AS
SELECT event, SUM(total) AS total,
       SUM(CASE WHEN mode = 'public' THEN total ELSE 0 END) AS public,
       SUM(CASE WHEN mode = 'guest' THEN total ELSE 0 END) AS guest,
       SUM(CASE WHEN mode = 'account' THEN total ELSE 0 END) AS account,
       SUM(CASE WHEN screen = 'compact' THEN total ELSE 0 END) AS compact,
       SUM(CASE WHEN screen = 'wide' THEN total ELSE 0 END) AS wide
FROM usage_daily
WHERE day >= date('now', '-6 days')
GROUP BY event;
