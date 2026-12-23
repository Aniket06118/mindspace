-- Cancelled classes and holidays. item_id 0 is a holiday: no classes at all that day.
-- These days get no attendance record, so they count neither as attended nor as missed.
CREATE TABLE days_off (
  date TEXT NOT NULL, item_id INTEGER NOT NULL, title TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (date, item_id)
);
ALTER TABLE quotes ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
-- Minutes after midnight. "earliest" is for tasks without a time slot.
INSERT INTO settings VALUES ('reminders_max', '3'), ('reminders_earliest', '600'), ('reminders_latest', '1350');
