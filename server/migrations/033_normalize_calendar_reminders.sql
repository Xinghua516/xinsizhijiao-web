-- Normalize calendar reminder copy: class/business name stays in title,
-- while status and schedule move to detail. No schema changes.
UPDATE reminders
SET
  title = CASE
    WHEN title ~ '考试' THEN split_part(title, ' ', 1) || ' 考试提醒'
    WHEN title ~ '持续授课|时间待定' THEN split_part(title, ' ', 1) || ' 课程提醒'
    ELSE title
  END,
  detail = CASE
    WHEN title ~ '考试' THEN concat_ws(' · ', NULLIF(split_part(title, ' ', 2), ''), NULLIF(schedule, ''))
    WHEN title ~ '持续授课|时间待定' THEN concat_ws(' · ', '持续授课', NULLIF(schedule, ''))
    ELSE detail
  END,
  updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
WHERE kind = 'calendar'
  AND title ~ '考试|持续授课|时间待定'
  AND title !~ ' (课程提醒|考试提醒)$';
