import type { Class, ProgramLevel, Student } from '@/types';

export function calculateAge(dateOfBirth: string): number {
  const today = new Date();
  const birthDate = new Date(dateOfBirth);
  // Read the stored calendar date in UTC, even when the viewer is west of UTC.
  let age = today.getFullYear() - birthDate.getUTCFullYear();
  const monthDiff = today.getMonth() - birthDate.getUTCMonth();

  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getUTCDate())) {
    age--;
  }

  return age;
}

export function getProgramLevel(age: number): ProgramLevel {
  if (age >= 6 && age <= 8) return 'CREATORS';
  if (age >= 9 && age <= 11) return 'INNOVATORS';
  if (age >= 12 && age <= 16) return 'INVENTORS';
  throw new Error('Student age is outside valid range (6-16)');
}

export function calculatePriority(student: Student): number {
  let priority = 0;

  if (student.isReturningStudent) priority += 100;

  return priority;
}

export function clsx(...classes: (string | boolean | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}

export function generateId(): string {
  return Math.random().toString(36).substr(2, 9);
}

export function formatDate(dateString: string): string {
  const date = new Date(dateString);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function abbreviateMonth(month: string): string {
  const monthMap: Record<string, string> = {
    'January': 'Jan',
    'February': 'Feb',
    'March': 'Mar',
    'April': 'Apr',
    'May': 'May',
    'June': 'Jun',
    'July': 'Jul',
    'August': 'Aug',
    'September': 'Sep',
    'October': 'Oct',
    'November': 'Nov',
    'December': 'Dec',
  };
  return monthMap[month] || month;
}

export function abbreviateDay(day: string): string {
  const dayMap: Record<string, string> = {
    'Monday': 'Mon',
    'Tuesday': 'Tue',
    'Wednesday': 'Wed',
    'Thursday': 'Thu',
    'Friday': 'Fri',
    'Saturday': 'Sat',
    'Sunday': 'Sun',
  };
  return dayMap[day] || day;
}

export function formatClassName(courseName: string, season: string, year: number, batch: string, slot: string): string {
  // Abbreviate month in season (e.g., "January" -> "Jan")
  const abbreviatedSeason = abbreviateMonth(season);

  // Abbreviate day in slot (e.g., "Saturday 10am-12pm-A" -> "Sat 10am-12pm-A")
  let formattedSlot = slot;
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  days.forEach(day => {
    formattedSlot = formattedSlot.replace(day, abbreviateDay(day));
  });

  // Format: Course - Month Year - Batch X - Slot
  return `${courseName} - ${abbreviatedSeason} ${year} - Batch ${batch} - ${formattedSlot}`;
}

export function generateClassNameWithNextSuffix({
  courseName,
  season,
  year,
  batch,
  slot,
  classes,
  excludeClassId,
}: {
  courseName: string;
  season: string;
  year: number;
  batch: string;
  slot: string;
  classes: Class[];
  excludeClassId?: string;
}): string {
  const baseName = formatClassName(courseName, season, year, batch, slot);
  const escapedBaseName = baseName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const similarClasses = classes.filter((cls) => {
    if (excludeClassId && cls.id === excludeClassId) return false;
    return cls.name === baseName || cls.name.match(new RegExp(`^${escapedBaseName}-[A-Z]$`));
  });

  const existingSuffixes = new Set<string>();
  similarClasses.forEach((cls) => {
    const match = cls.name.match(new RegExp(`^${escapedBaseName}-([A-Z])$`));
    if (match) {
      existingSuffixes.add(match[1]);
    }
  });

  let suffixIndex = 0;
  let suffixChar = String.fromCharCode(65 + suffixIndex);
  while (existingSuffixes.has(suffixChar) && suffixIndex < 26) {
    suffixIndex++;
    suffixChar = String.fromCharCode(65 + suffixIndex);
  }

  if (suffixIndex >= 26) {
    console.warn('Too many classes with the same configuration (more than 26)');
    return baseName;
  }

  return `${baseName}-${suffixChar}`;
}

export function extractClassInfo(className: string): { courseName: string; season: string; batch: string; slot: string; suffix: string } | null {
  // Parse class name in format: "CourseName - Month - Batch X - Slot-Suffix"
  // Example: "Scratch 101 - January - Batch 1 - Saturday 10am-12pm-A"
  const match = className.match(/^(.+?)\s+-\s+(\w+)\s+-\s+Batch\s+(\d+)\s+-\s+(.+?)(-[A-Z])?$/);
  if (!match) return null;

  const [, courseName, season, batch, slot, suffix = ''] = match;
  return {
    courseName: courseName.trim(),
    season: season.trim(),
    batch,
    slot: slot.trim(),
    suffix: suffix.trim(),
  };
}
