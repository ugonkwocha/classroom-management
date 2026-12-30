import { describe, expect, it } from 'vitest';
import { registrationTimeLabel } from '@/lib/registration-types';

describe('registration class times', () => {
  it('shows repeated slot and schedule times only once on existing registrations', () => {
    const time = '10:30 am-12:30 pm';
    expect(registrationTimeLabel(time + ' · ' + time)).toBe(time);
    expect(registrationTimeLabel(time + ' · 10:30 AM-12:30  PM')).toBe(time);
  });

  it('keeps distinct timetable details and single values intact', () => {
    for (const time of ['Morning · Saturday', '10:30 am-12:30 pm', 'Saturday · Sunday · 9am']) {
      expect(registrationTimeLabel(time)).toBe(time);
    }
  });
});
