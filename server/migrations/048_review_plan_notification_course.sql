UPDATE notifications
SET href = '#/s-review?course=' || course_id
WHERE event_type = 'review_plan'
  AND href = '#/s-review'
  AND course_id IS NOT NULL;
