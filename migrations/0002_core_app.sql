-- Dates are Asia/Kolkata calendar days, "YYYY-MM-DD". Times of day are minutes after midnight.
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO settings VALUES ('semester_start', '2027-01-11'), ('semester_end', '2027-04-29');

-- The weekly timetable. "days" holds weekday digits, 1 = Monday ... 7 = Sunday.
CREATE TABLE schedule_items (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('class', 'task', 'study')),
  color TEXT NOT NULL,
  days TEXT NOT NULL,
  start_min INTEGER,
  end_min INTEGER,
  semester_only INTEGER NOT NULL DEFAULT 0,
  note_prompt TEXT,                         -- if set, a note is needed to tick the item
  active INTEGER NOT NULL DEFAULT 1
);

INSERT INTO schedule_items (title, detail, kind, color, days, start_min, end_min, semester_only, note_prompt) VALUES
  ('Intro to Machine Learning, lecture', 'CSD361, D026', 'class', 'blue', '13', 540, 600, 1, NULL),
  ('Computer Vision / Deep Learning, lecture', 'CSD454/456, D022', 'class', 'violet', '13', 1020, 1080, 1, NULL),
  ('Intro to Reinforcement Learning, lecture', 'B315', 'class', 'amber', '24', 480, 570, 1, NULL),
  ('Software Engineering, lecture', 'CSD326, G205', 'class', 'rose', '24', 570, 660, 1, NULL),
  ('Theory of Computation, lecture', 'CSD334, G205', 'class', 'teal', '24', 660, 750, 1, NULL),
  ('Reinforcement Learning, practical', 'CSD366, C317', 'class', 'amber', '3', 780, 900, 1, NULL),
  ('Software Engineering, practical', 'CSD326, D317', 'class', 'rose', '3', 900, 1020, 1, NULL),
  ('Machine Learning, practical', 'CSD361, D313', 'class', 'blue', '5', 540, 660, 1, NULL),
  ('Computer Vision / Deep Learning, practical', 'CSD454/456, C309', 'class', 'violet', '5', 900, 1020, 1, NULL),
  ('College weekly studies', '2 hours', 'study', 'sand', '67', 660, 780, 1, NULL),
  ('LeetCode', '1 problem. Any time is fine', 'task', 'green', '1234567', 1080, 1140, 0, NULL),
  ('Gym', '', 'task', 'green', '1234567', 1140, 1260, 0, NULL),
  ('GATE prep', '45 focused minutes', 'task', 'green', '1234567', NULL, NULL, 0, 'Topic studied');

-- One row per item per day, copied from the timetable so later edits never rewrite history.
CREATE TABLE day_items (
  date TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  kind TEXT NOT NULL,
  color TEXT NOT NULL,
  start_min INTEGER,
  end_min INTEGER,
  note_prompt TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'missed')),
  done_at INTEGER,
  note TEXT,
  PRIMARY KEY (date, item_id)
);

CREATE TABLE assignments (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  course TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('assignment', 'quiz')),
  due_date TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  done_at INTEGER,
  done_date TEXT
);
CREATE INDEX assignments_due ON assignments (due_date);
