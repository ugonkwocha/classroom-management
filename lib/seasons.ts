export class SeasonValidationError extends Error {}

export function parseSeasonLabel(value: unknown) {
  if (typeof value !== 'string') throw new SeasonValidationError('Season name is required');
  const label = value.trim().replace(/\s+/g, ' ');
  if (!label || label.length > 80) throw new SeasonValidationError('Season name must be between 1 and 80 characters');
  return { label, labelNormalized: label.toLowerCase() };
}

export function seasonCode(label: string) {
  const code = label.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  if (!code) throw new SeasonValidationError('Season name must include a letter or number');
  return code;
}

export function validateProgramSeason(
  value: unknown,
  option: { code: string; isActive: boolean } | null,
  currentSeason?: string
) {
  if (typeof value !== 'string' || !option || option.code !== value) {
    throw new SeasonValidationError('Choose a configured season');
  }
  if (!option.isActive && value !== currentSeason) {
    throw new SeasonValidationError('This season is inactive. Choose an active season');
  }
}
