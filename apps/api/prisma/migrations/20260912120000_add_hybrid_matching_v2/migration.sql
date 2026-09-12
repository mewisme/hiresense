ALTER TABLE match_score_components
  ALTER COLUMN raw_score DROP NOT NULL,
  ALTER COLUMN weighted_score DROP NOT NULL;

INSERT INTO ai_pipeline_versions (
  code,
  pipeline_type,
  semantic_version,
  config,
  is_active
)
VALUES (
  'matching-hybrid-v2',
  'MATCHING',
  '2.0.0',
  $json$
{"formulaVersion":"hybrid-weighted-components-v2","components":{"skill_exact":0.45,"skill_semantic":0.15,"experience":0.25,"education":0.15},"sourcePipelines":{"baseline":"matching-baseline-v1","semantic":"matching-semantic-v1.1"},"unavailablePolicy":"renormalize-scored-components","scoreMeaning":"decision-support-fit-not-hiring-probability"}
  $json$::jsonb,
  true
)
ON CONFLICT (code) DO UPDATE SET
  pipeline_type = EXCLUDED.pipeline_type,
  semantic_version = EXCLUDED.semantic_version,
  config = EXCLUDED.config,
  is_active = EXCLUDED.is_active;
