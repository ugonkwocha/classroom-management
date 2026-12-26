// Response data shared by the paid queue and its navigation. Access keys
// invalidate stale tabs, but never grant access without the signed-in role.
export type InvoiceAccess = {
  owner: boolean; shared: boolean; support: boolean; canEnrol: boolean; accessKey: string;
};
export type ConnectionStatus = { access?: InvoiceAccess; configured: boolean; resetKey?: string };
export const connectionEndpoint = '/api/portal/admissions/invoices';
