export const config = {
  apiUrl: (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/+$/, ''),
  userPoolId: process.env.NEXT_PUBLIC_USER_POOL_ID ?? '',
  userPoolClientId: process.env.NEXT_PUBLIC_USER_POOL_CLIENT_ID ?? '',
  region: process.env.NEXT_PUBLIC_AWS_REGION ?? 'ap-south-1',
};

export const isConfigured = Boolean(config.apiUrl && config.userPoolId && config.userPoolClientId);
