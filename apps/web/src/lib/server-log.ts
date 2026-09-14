interface WebLogFields {
  [key: string]: unknown;
}

export function webLog(level: 'info' | 'error', message: string, fields: WebLogFields = {}) {
  if (process.env.NODE_ENV !== 'production') return;
  const payload = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    service: 'hiresense-web',
    message,
    ...fields,
  });
  if (level === 'error') console.error(payload);
  else console.info(payload);
}
