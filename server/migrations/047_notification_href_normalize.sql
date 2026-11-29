UPDATE notifications
SET href = substr(href, 2)
WHERE href LIKE '/#/%';
