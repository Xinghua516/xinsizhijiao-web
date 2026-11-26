-- The demo course existed before the course calendar fields were seeded, so its
-- start date stayed empty and the timetable showed no teaching-week anchor.
UPDATE courses
SET start_date = '2026-09-07', total_weeks = 16
WHERE tenant_id = 'demo'
  AND id = 'course-101'
  AND (start_date IS NULL OR start_date = '');
