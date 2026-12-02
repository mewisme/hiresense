/**
 * Shape of config.yml, the only configuration file. Every leaf is the environment variable it
 * feeds; keys are camelCase and groups are free-form. Adding a variable means adding exactly one
 * leaf here and the matching key to config.example.yml and config.production.example.yml (a test
 * compares the tree with both templates).
 */
export const configSchema = {
  compose: { profiles: 'COMPOSE_PROFILES' },
  infra: {
    postgres: {
      db: 'INFRA_POSTGRES_DB',
      user: 'INFRA_POSTGRES_USER',
      password: 'INFRA_POSTGRES_PASSWORD',
      publishedPort: 'INFRA_POSTGRES_PUBLISHED_PORT',
    },
    valkey: { publishedPort: 'INFRA_VALKEY_PUBLISHED_PORT' },
    api: { publishedPort: 'INFRA_API_PUBLISHED_PORT' },
    web: { publishedPort: 'INFRA_WEB_PUBLISHED_PORT' },
    ai: {
      healthStartPeriod: 'INFRA_AI_HEALTH_START_PERIOD',
      cudaComputeCap: 'INFRA_AI_CUDA_COMPUTE_CAP',
    },
    cliproxy: { apiKey: 'INFRA_CLIPROXY_API_KEY', publishedPort: 'INFRA_CLIPROXY_PUBLISHED_PORT' },
    prometheus: { publishedPort: 'INFRA_PROMETHEUS_PUBLISHED_PORT' },
    grafana: {
      adminPassword: 'GF_SECURITY_ADMIN_PASSWORD',
      publishedPort: 'INFRA_GRAFANA_PUBLISHED_PORT',
    },
  },
  database: { url: 'DATABASE_URL' },
  serviceAuth: {
    apiKey: 'AI_SERVICE_API_KEY',
    allowUnauthenticated: 'AI_ALLOW_UNAUTHENTICATED',
  },
  api: {
    port: 'API_PORT',
    disableDevEndpoints: 'API_DISABLE_DEV_ENDPOINTS',
    databasePoolMax: 'API_DATABASE_POOL_MAX',
    corsAllowedOrigins: 'API_CORS_ALLOWED_ORIGINS',
    trustProxyHops: 'API_TRUST_PROXY_HOPS',
    emailVerificationTtlHours: 'API_EMAIL_VERIFICATION_TTL_HOURS',
    rateLimit: {
      expensiveMax: 'API_RATE_LIMIT_EXPENSIVE_MAX',
      expensiveTtlMs: 'API_RATE_LIMIT_EXPENSIVE_TTL_MS',
      publicMax: 'API_RATE_LIMIT_PUBLIC_MAX',
      publicTtlMs: 'API_RATE_LIMIT_PUBLIC_TTL_MS',
    },
    auth: {
      sessionMaxAge: 'API_AUTH_SESSION_MAX_AGE',
      jwt: {
        accessSecret: 'API_AUTH_JWT_ACCESS_SECRET',
        refreshSecret: 'API_AUTH_JWT_REFRESH_SECRET',
        accessTtl: 'API_AUTH_JWT_ACCESS_TTL',
        refreshTtl: 'API_AUTH_JWT_REFRESH_TTL',
      },
    },
  },
  worker: {
    port: 'WORKER_PORT',
    databasePoolMax: 'WORKER_DATABASE_POOL_MAX',
    queue: {
      concurrency: 'WORKER_QUEUE_CONCURRENCY',
      reconcileIntervalMs: 'WORKER_QUEUE_RECONCILE_INTERVAL_MS',
    },
    recovery: {
      enabled: 'WORKER_RECOVERY_ENABLED',
      maxAttempts: 'WORKER_RECOVERY_MAX_ATTEMPTS',
      baseDelayMs: 'WORKER_RECOVERY_BASE_DELAY_MS',
      maxDelayMs: 'WORKER_RECOVERY_MAX_DELAY_MS',
      batchSize: 'WORKER_RECOVERY_BATCH_SIZE',
      failedWindowHours: 'WORKER_RECOVERY_FAILED_WINDOW_HOURS',
      missingWindowHours: 'WORKER_RECOVERY_MISSING_WINDOW_HOURS',
    },
    notifications: {
      concurrency: 'WORKER_NOTIFICATIONS_CONCURRENCY',
      reconcileIntervalMs: 'WORKER_NOTIFICATIONS_RECONCILE_INTERVAL_MS',
    },
    retention: {
      enabled: 'WORKER_RETENTION_ENABLED',
      intervalMs: 'WORKER_RETENTION_INTERVAL_MS',
      batchSize: 'WORKER_RETENTION_BATCH_SIZE',
      maxBatches: 'WORKER_RETENTION_MAX_BATCHES',
      authSessionDays: 'WORKER_RETENTION_AUTH_SESSION_DAYS',
      authTokenDays: 'WORKER_RETENTION_AUTH_TOKEN_DAYS',
      notificationDays: 'WORKER_RETENTION_NOTIFICATION_DAYS',
      embeddingDays: 'WORKER_RETENTION_EMBEDDING_DAYS',
      uploadHours: 'WORKER_RETENTION_UPLOAD_HOURS',
      auditDays: 'WORKER_RETENTION_AUDIT_DAYS',
    },
  },
  backend: {
    database: {
      host: 'BACKEND_DATABASE_HOST',
      port: 'BACKEND_DATABASE_PORT',
      user: 'BACKEND_DATABASE_USER',
      password: 'BACKEND_DATABASE_PASSWORD',
      name: 'BACKEND_DATABASE_NAME',
      schema: 'BACKEND_DATABASE_SCHEMA',
    },
    valkey: {
      url: 'BACKEND_VALKEY_URL',
      host: 'BACKEND_VALKEY_HOST',
      port: 'BACKEND_VALKEY_PORT',
      database: 'BACKEND_VALKEY_DATABASE',
      tls: 'BACKEND_VALKEY_TLS',
      username: 'BACKEND_VALKEY_USERNAME',
      password: 'BACKEND_VALKEY_PASSWORD',
    },
    queue: {
      prefix: 'BACKEND_QUEUE_PREFIX',
      maxAttempts: 'BACKEND_QUEUE_MAX_ATTEMPTS',
      backoffMs: 'BACKEND_QUEUE_BACKOFF_MS',
      lockDurationMs: 'BACKEND_QUEUE_LOCK_DURATION_MS',
      stalledIntervalMs: 'BACKEND_QUEUE_STALLED_INTERVAL_MS',
    },
    realtime: {
      enabled: 'BACKEND_REALTIME_ENABLED',
      maxConnectionsPerSession: 'BACKEND_REALTIME_MAX_CONNECTIONS_PER_SESSION',
      maxSubscriptionsPerConnection: 'BACKEND_REALTIME_MAX_SUBSCRIPTIONS_PER_CONNECTION',
    },
    email: {
      webPublicUrl: 'BACKEND_EMAIL_WEB_PUBLIC_URL',
      resendApiKey: 'BACKEND_EMAIL_RESEND_API_KEY',
      from: 'BACKEND_EMAIL_FROM',
    },
    notifications: {
      enabled: 'BACKEND_NOTIFICATIONS_ENABLED',
      emailEnabled: 'BACKEND_NOTIFICATIONS_EMAIL_ENABLED',
    },
    push: {
      enabled: 'BACKEND_PUSH_ENABLED',
      vapidPublicKey: 'BACKEND_PUSH_VAPID_PUBLIC_KEY',
      vapidPrivateKey: 'BACKEND_PUSH_VAPID_PRIVATE_KEY',
      vapidSubject: 'BACKEND_PUSH_VAPID_SUBJECT',
    },
    storage: {
      provider: 'BACKEND_STORAGE_PROVIDER',
      seedDir: 'BACKEND_STORAGE_SEED_DIR',
      r2: {
        accountId: 'BACKEND_STORAGE_R2_ACCOUNT_ID',
        accessKeyId: 'BACKEND_STORAGE_R2_ACCESS_KEY_ID',
        secretAccessKey: 'BACKEND_STORAGE_R2_SECRET_ACCESS_KEY',
        bucket: 'BACKEND_STORAGE_R2_BUCKET',
        publicUrl: 'BACKEND_STORAGE_R2_PUBLIC_URL',
      },
    },
    systemOne: {
      enabled: 'BACKEND_SYSTEMONE_ENABLED',
      baseUrl: 'BACKEND_SYSTEMONE_API_BASE_URL',
      key: 'BACKEND_SYSTEMONE_API_KEY',
      model: 'BACKEND_SYSTEMONE_API_MODEL',
      timeoutSeconds: 'BACKEND_SYSTEMONE_API_TIMEOUT_SECONDS',
      concurrency: 'BACKEND_SYSTEMONE_API_CONCURRENCY',
      requirementUnsupportedConfidence: 'BACKEND_SYSTEMONE_REQUIREMENT_UNSUPPORTED_CONFIDENCE',
      skillRejectProbability: 'BACKEND_SYSTEMONE_SKILL_REJECT_PROBABILITY',
    },
    ai: {
      baseUrl: 'BACKEND_AI_BASE_URL',
      requestTimeoutMs: 'BACKEND_AI_REQUEST_TIMEOUT_MS',
      recommendationTimeoutMs: 'BACKEND_AI_RECOMMENDATION_TIMEOUT_MS',
      staleRunAfterMs: 'BACKEND_AI_STALE_RUN_AFTER_MS',
      recommendationCorpusMaxJobs: 'BACKEND_AI_RECOMMENDATION_CORPUS_MAX_JOBS',
      api: {
        baseUrl: 'BACKEND_AI_API_BASE_URL',
        key: 'BACKEND_AI_API_KEY',
        cooldownSeconds: 'BACKEND_AI_API_COOLDOWN_SECONDS',
        provider: 'BACKEND_AI_API_PROVIDER',
        anthropicVersion: 'BACKEND_AI_API_ANTHROPIC_VERSION',
      },
      llm: {
        enabled: 'BACKEND_AI_LLM_ENABLED',
        provider: 'BACKEND_AI_LLM_PROVIDER',
        localFallback: 'BACKEND_AI_LLM_LOCAL_FALLBACK',
        profile: {
          maxNewTokens: 'BACKEND_AI_LLM_PROFILE_MAX_NEW_TOKENS',
          timeoutSeconds: 'BACKEND_AI_LLM_PROFILE_TIMEOUT_SECONDS',
        },
        recommendation: {
          maxNewTokens: 'BACKEND_AI_LLM_RECOMMENDATION_MAX_NEW_TOKENS',
          timeoutSeconds: 'BACKEND_AI_LLM_RECOMMENDATION_TIMEOUT_SECONDS',
        },
        remote: {
          temperature: 'BACKEND_AI_LLM_API_TEMPERATURE',
          revision: 'BACKEND_AI_LLM_API_REVISION',
          model: 'BACKEND_AI_LLM_API_MODEL',
          timeoutSeconds: 'BACKEND_AI_LLM_API_TIMEOUT_SECONDS',
          reasoningEffort: 'BACKEND_AI_LLM_API_REASONING_EFFORT',
          maxContextLength: 'BACKEND_AI_LLM_API_MAX_CONTEXT_LENGTH',
          structuredOutput: 'BACKEND_AI_LLM_API_STRUCTURED_OUTPUT',
          budgetRatio: 'BACKEND_AI_LLM_API_BUDGET_RATIO',
          concurrency: 'BACKEND_AI_LLM_API_CONCURRENCY',
          maxTokens: 'BACKEND_AI_LLM_API_MAX_TOKENS',
        },
      },
      ocr: {
        enabled: 'BACKEND_AI_OCR_ENABLED',
        provider: 'BACKEND_AI_OCR_PROVIDER',
        localFallback: 'BACKEND_AI_OCR_LOCAL_FALLBACK',
        httpOcrUrl: 'BACKEND_AI_OCR_HTTP_OCR_URL',
        remote: {
          model: 'BACKEND_AI_OCR_API_MODEL',
          timeoutSeconds: 'BACKEND_AI_OCR_API_TIMEOUT_SECONDS',
          reasoningEffort: 'BACKEND_AI_OCR_API_REASONING_EFFORT',
          maxTokens: 'BACKEND_AI_OCR_API_MAX_TOKENS',
          budgetRatio: 'BACKEND_AI_OCR_API_BUDGET_RATIO',
        },
      },
      embedding: {
        enabled: 'BACKEND_AI_EMBEDDING_ENABLED',
        provider: 'BACKEND_AI_EMBEDDING_PROVIDER',
        localFallback: 'BACKEND_AI_EMBEDDING_LOCAL_FALLBACK',
        remote: {
          model: 'BACKEND_AI_EMBEDDING_API_MODEL',
          timeoutSeconds: 'BACKEND_AI_EMBEDDING_API_TIMEOUT_SECONDS',
          revision: 'BACKEND_AI_EMBEDDING_API_REVISION',
          batchSize: 'BACKEND_AI_EMBEDDING_API_BATCH_SIZE',
          maxLength: 'BACKEND_AI_EMBEDDING_API_MAX_LENGTH',
          outputDimension: 'BACKEND_AI_EMBEDDING_API_OUTPUT_DIMENSION',
          normalize: 'BACKEND_AI_EMBEDDING_API_NORMALIZE',
        },
      },
    },
  },
  ai: {
    // apps/ai-rust only (the Python service binds through uvicorn flags and HF_HOME).
    host: 'AI_HOST',
    port: 'AI_PORT',
    logLevel: 'AI_LOG_LEVEL',
    modelCacheDir: 'AI_MODEL_CACHE_DIR',
    pdfium: { libraryPath: 'AI_PDFIUM_LIBRARY_PATH' },
    embedding: {
      enabled: 'AI_EMBEDDING_ENABLED',
      eagerLoad: 'AI_EMBEDDING_EAGER_LOAD',
      provider: 'AI_EMBEDDING_PROVIDER',
      model: 'AI_EMBEDDING_MODEL',
      revision: 'AI_EMBEDDING_REVISION',
      device: 'AI_EMBEDDING_DEVICE',
      dtype: 'AI_EMBEDDING_DTYPE',
      batchSize: 'AI_EMBEDDING_BATCH_SIZE',
      maxLength: 'AI_EMBEDDING_MAX_LENGTH',
      outputDimension: 'AI_EMBEDDING_OUTPUT_DIMENSION',
      normalize: 'AI_EMBEDDING_NORMALIZE',
      trustRemoteCode: 'AI_EMBEDDING_TRUST_REMOTE_CODE',
      allowRestrictedLicense: 'AI_EMBEDDING_ALLOW_RESTRICTED_LICENSE',
    },
    llm: {
      enabled: 'AI_LLM_ENABLED',
      eagerLoad: 'AI_LLM_EAGER_LOAD',
      warmup: 'AI_LLM_WARMUP',
      model: 'AI_LLM_MODEL',
      revision: 'AI_LLM_REVISION',
      device: 'AI_LLM_DEVICE',
      dtype: 'AI_LLM_DTYPE',
      maxOutputTokens: 'AI_LLM_MAX_OUTPUT_TOKENS',
      maxRequestTimeoutSeconds: 'AI_LLM_MAX_REQUEST_TIMEOUT_SECONDS',
      defaultMaxNewTokens: 'AI_LLM_DEFAULT_MAX_NEW_TOKENS',
      defaultTemperature: 'AI_LLM_DEFAULT_TEMPERATURE',
      defaultTimeoutSeconds: 'AI_LLM_DEFAULT_TIMEOUT_SECONDS',
    },
    ocr: {
      enabled: 'AI_OCR_ENABLED',
      eagerLoad: 'AI_OCR_EAGER_LOAD',
      mode: 'AI_OCR_MODE',
      visionModel: 'AI_OCR_VISION_MODEL',
      visionDevice: 'AI_OCR_VISION_DEVICE',
      visionDtype: 'AI_OCR_VISION_DTYPE',
      timeoutSeconds: 'AI_OCR_TIMEOUT_SECONDS',
      maxImagePixels: 'AI_OCR_MAX_IMAGE_PIXELS',
      maxDocumentPixels: 'AI_OCR_MAX_DOCUMENT_PIXELS',
    },
  },
  web: {
    port: 'WEB_PORT',
    apiInternalUrl: 'WEB_API_INTERNAL_URL',
    publicApiUrl: 'NEXT_PUBLIC_API_URL',
    publicRealtimeUrl: 'NEXT_PUBLIC_REALTIME_URL',
  },
  ops: {
    databasePoolMax: 'OPS_DATABASE_POOL_MAX',
    backup: {
      enabled: 'OPS_BACKUP_ENABLED',
      source: 'OPS_BACKUP_SOURCE',
      directory: 'OPS_BACKUP_DIR',
      restoreDatabase: 'OPS_RESTORE_DATABASE',
      composeConfigFile: 'OPS_COMPOSE_CONFIG_FILE',
      composeProject: 'OPS_COMPOSE_PROJECT',
      composeGpu: 'OPS_COMPOSE_GPU',
    },
    seed: { allowDemo: 'OPS_SEED_ALLOW_DEMO' },
  },
};

/** Flatten a YAML document into `{ ENV_NAME: string }`; unknown keys and wrong shapes throw. */
export function configToEnvironment(document, schema = configSchema, path = '') {
  if (document === null || typeof document !== 'object' || Array.isArray(document)) {
    throw new Error(`Config ${path || 'root'} must be a mapping`);
  }
  const environment = {};
  for (const [key, value] of Object.entries(document)) {
    const here = path ? `${path}.${key}` : key;
    if (!Object.hasOwn(schema, key)) throw new Error(`Unknown config key: ${here}`);
    const target = schema[key];
    if (typeof target === 'string') {
      if (value === null || value === undefined) continue; // unset == absent
      if (typeof value === 'object') throw new Error(`Config ${here} must be a scalar`);
      environment[target] = String(value);
    } else {
      if (value === null || value === undefined) continue;
      Object.assign(environment, configToEnvironment(value, target, here));
    }
  }
  return environment;
}

/** Every environment variable the schema can produce. */
export function schemaVariables(schema = configSchema) {
  return Object.values(schema).flatMap((target) =>
    typeof target === 'string' ? [target] : schemaVariables(target),
  );
}
