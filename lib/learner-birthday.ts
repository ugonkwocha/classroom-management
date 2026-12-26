// A birthday is a calendar date. The CMS stores it as midnight UTC.
export function latestBirthday() {
  return new Date().toISOString().slice(0, 10);
}

export function validBirthday(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) ||
      value.startsWith('0000') || value > latestBirthday()) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
