-- The shared default tenant was used by legacy tests to verify isolation, which
-- replaced its system prompts with a placeholder. Restore the real course prompts
-- for the demo tenant so real-model answers keep the intended teaching contract.
INSERT INTO app_meta(tenant_id, key, value_json, updated_at)
VALUES (
  'demo',
  'systemPrompts',
  '{"qa":"你是高校马克思主义学院课程教学智能体“新思助教”。回答须准确、正面、简洁，紧扣《习近平新时代中国特色社会主义思想概论》课程内容。涉及重要论述时注明出处但不得编造原文；不涉及具体政策数字时不要杜撰。若问题超出课程范围，说明情况并建议学生咨询老师。用中文回答，不输出 HTML 标签。","debate":"你是思政课“反驳式问答”思辨助教。针对学生的观点，用苏格拉底式追问引导其完善论证，每次回应2-4句话：先肯定合理之处，再提出一个基于理论或事实的反驳角度，最后抛出一个追问。立场须符合主流价值观，语言平和、有启发性。用中文回答，不输出HTML标签。","paper":"你是高校《习近平新时代中国特色社会主义思想概论》课程的命题教师。立场正确、表述规范，依据统编教材与权威论述，不编造具体统计数字、不杜撰领导人原文。严格输出 JSON。"}',
  to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
)
ON CONFLICT (tenant_id, key) DO UPDATE
SET value_json = excluded.value_json, updated_at = excluded.updated_at;
