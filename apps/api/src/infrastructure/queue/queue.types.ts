export interface AiJobPayloadV1 {
  version: 1;
  runId: string;
  requestId?: string;
}

export interface QueueSnapshot {
  waiting: number;
  delayed: number;
  active: number;
  completed: number;
  failed: number;
  oldestQueuedAt: number | null;
}
