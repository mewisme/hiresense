INSERT INTO ai_pipeline_versions (
  code,
  pipeline_type,
  semantic_version,
  config,
  is_active
)
VALUES (
  'matching-semantic-v1.1',
  'MATCHING',
  '1.1.0',
  $json$
{"component":"SKILL_SEMANTIC","matchedThreshold":0.7,"partialThreshold":0.6,"formulaVersion":"skill-semantic-cosine-v1","exactSignal":"independent","normalizedScore":"clamped-cosine-percent","thresholdProfile":"bge-m3-multilingual-v1","embeddingProfile":{"provider":"sentence-transformers","model":"BAAI/bge-m3","revision":"e1f456861c4ba62db1cf7fc31093d04e66b5040f","outputDimension":1024,"normalized":true}}
  $json$::jsonb,
  true
);

UPDATE ai_pipeline_versions
SET is_active = false
WHERE code = 'matching-semantic-v1';
