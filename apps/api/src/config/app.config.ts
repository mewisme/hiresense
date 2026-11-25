export const appConfig = () => ({
  app: {
    name: process.env.API_NAME ?? 'HireSense API',
    port: Number(process.env.API_PORT ?? process.env.PORT ?? 3001),
    environment: process.env.NODE_ENV ?? 'development',
    disableDevEndpoints:
      process.env.API_DISABLE_DEV_ENDPOINTS?.trim().toLowerCase() === 'true',
  },
});
