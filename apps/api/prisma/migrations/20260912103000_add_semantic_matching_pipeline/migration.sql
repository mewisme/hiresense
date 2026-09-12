INSERT INTO ai_pipeline_versions (
  code,
  pipeline_type,
  semantic_version,
  config,
  is_active
)
VALUES (
  'matching-semantic-v1',
  'MATCHING',
  '1.0.0',
  '{"component":"SKILL_SEMANTIC","matchedThreshold":0.8,"partialThreshold":0.65,"formulaVersion":"skill-semantic-cosine-v1","exactSignal":"independent","normalizedScore":"clamped-cosine-percent"}'::jsonb,
  true
)
ON CONFLICT (code) DO UPDATE SET
  pipeline_type = EXCLUDED.pipeline_type,
  semantic_version = EXCLUDED.semantic_version,
  config = EXCLUDED.config,
  is_active = EXCLUDED.is_active;
