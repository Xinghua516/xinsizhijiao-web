-- Seeded course sessions and exams stored Beijing wall-clock times with a UTC
-- suffix, shifting every class by +8 hours. Rewrite the seeded ISO values with
-- the explicit +08:00 offset so the stored instant matches the timetable.
UPDATE course_sessions
SET starts_at = replace(starts_at, '.000Z', '.000+08:00'),
    ends_at = replace(ends_at, '.000Z', '.000+08:00')
WHERE id LIKE 'session-%'
  AND starts_at LIKE '____-__-__T__:__:00.000Z'
  AND ends_at LIKE '____-__-__T__:__:00.000Z';

UPDATE exams
SET exam_at = replace(exam_at, '.000Z', '.000+08:00')
WHERE id LIKE 'exam-class-%'
  AND exam_at LIKE '____-__-__T__:__:00.000Z';
