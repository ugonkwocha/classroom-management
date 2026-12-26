// Runs with the long-lived Next.js server, independently of browser sessions.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    const { startInvoiceChecks } = await import('./lib/zoho-workspace');
    startInvoiceChecks();
  }
}
