INSERT INTO ai_pipeline_versions (code, pipeline_type, semantic_version, config, is_active)
SELECT
  'resume-parser-v2.0',
  'RESUME_PARSER',
  '2.0.0',
  config || '{"phase":"product","responseVersion":"2","components":["pdf_text","section_segmentation","language_detection","skill_dictionary","experience","education","unique_experience"]}'::jsonb,
  true
FROM ai_pipeline_versions
WHERE code = 'resume-parser-v1.2'
ON CONFLICT (code) DO UPDATE SET
  semantic_version = EXCLUDED.semantic_version,
  config = EXCLUDED.config,
  is_active = EXCLUDED.is_active;
