import { client, getHealth, getMe } from '@gestion-comercial/api-client';

client.setConfig({
  baseUrl: '',
  credentials: 'include',
});

export async function fetchCurrentUser() {
  const result = await getMe({ client });
  if (result.error || !result.data) {
    const status = result.response?.status ?? 500;
    const err = new Error(`API error ${status}`) as Error & { status: number };
    err.status = status;
    throw err;
  }
  return result.data;
}

export async function fetchApiHealth() {
  const result = await getHealth({ client });
  if (result.error || !result.data) {
    return null;
  }
  return result.data;
}
