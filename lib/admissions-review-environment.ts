// Server configuration only. Never enable a review from the request Host or a client flag.
export function reviewEnabled(env: Record<string, string | undefined> = process.env) {
  if (env.ADMISSIONS_REVIEW === 'off' || env.COOLIFY_BRANCH === 'main') return false;
  if (env.ADMISSIONS_REVIEW === 'local') {
    try {
      const url = new URL(env.DATABASE_URL || '');
      return ['localhost', '127.0.0.1'].includes(url.hostname) && url.pathname === '/academy_restored';
    } catch { return false; }
  }
  if (env.COOLIFY_BRANCH === 'develop') return true;
  return [env.COOLIFY_URL, env.COOLIFY_FQDN, env.APP_URL].some(value =>
    value?.split(',').some(entry => /^(https:\/\/)?staging\.9jacodekids\.com\/?$/.test(entry.trim())));
}
