ALTER TABLE reminders ADD COLUMN recurrence TEXT NOT NULL DEFAULT '';
ALTER TABLE notification_jobs ADD COLUMN recurrence TEXT NOT NULL DEFAULT '';
UPDATE reminders SET recurrence = 'daily' WHERE schedule LIKE '%每日%';
UPDATE reminders SET recurrence = 'weekly' WHERE schedule LIKE '%每周%' AND recurrence = '';
