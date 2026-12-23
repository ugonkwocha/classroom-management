import { describe, expect, it } from 'vitest';
import { whatsappChange, whatsappDraft, whatsappPayload, WHATSAPP_CONSENT_VERSION } from '@/lib/whatsapp';

const contact = { phone: '8000000009', phoneCountryCode: 'NG' };
const blank = whatsappDraft();
const same = { ...blank, sameAsPhone: true };
const alternate = { ...blank, number: '(416) 555-0100', countryCode: 'CA' };
const selected = { ...same, consentFor: '+2348000000009' };
const saved = whatsappChange(selected, contact, null, 'parent', 'PARENT')!;

describe('WhatsApp class update preferences', () => {
  it('leaves preferences empty by default and separates saving a number from giving permission', () => {
    for (const input of [undefined, blank]) expect(whatsappChange(input, contact, null, 'staff', 'STAFF')).toBeNull();
    expect(whatsappChange(same, contact, null, 'staff', 'STAFF')).toMatchObject({
      number: selected.consentFor, sameAsPhone: true, consentedAt: null, recordedById: 'staff', source: 'STAFF',
    });
    expect(saved).toMatchObject({
      number: selected.consentFor, consentedAt: expect.any(Date), consentVersion: WHATSAPP_CONSENT_VERSION,
      source: 'PARENT', recordedById: 'parent',
    });
    expect(whatsappDraft(saved)).toEqual(selected);
  });

  it('keeps consent for format edits but invalidates it on a different destination even for older clients', () => {
    for (const phone of ['08000000009', '+234 800 000 0009']) {
      expect(whatsappChange(undefined, { ...contact, phone }, saved, 'staff', 'STAFF')).toBeNull();
    }
    const changed = { ...contact, phone: '08000000008' };
    expect(whatsappPayload(selected, changed).consentFor).toBeNull();
    expect(whatsappChange(undefined, changed, saved, 'staff', 'STAFF')).toMatchObject({
      number: '+2348000000008', consentedAt: null,
    });
    expect(() => whatsappChange(selected, changed, saved, 'staff', 'STAFF')).toThrow(/consent/);
  });

  it('supports a separate country, withdrawal and removal without changing the guardian contact', () => {
    const alt = whatsappChange({ ...alternate, consentFor: '+14165550100' }, contact, saved, 'parent', 'PARENT')!;
    expect(alt).toMatchObject({ sameAsPhone: false, countryCode: 'CA', number: '+14165550100', consentedAt: expect.any(Date) });
    expect(whatsappChange(undefined, { ...contact, phone: '8000000008' }, alt, 'staff', 'STAFF')).toBeNull();
    expect(whatsappChange(alternate, contact, alt, 'parent', 'PARENT')).toMatchObject({ number: alt.number, consentedAt: null });
    expect(whatsappChange(blank, contact, alt, 'parent', 'PARENT')).toMatchObject({ number: null, countryCode: null, consentedAt: null });
  });

  it('rejects ambiguous, malformed or mismatched data and client-provided audit fields', () => {
    for (const input of [null, 1, {}, { ...same, number: '08000000008' }, { ...blank, number: '123' },
      { ...same, sameAsPhone: 'true' }, { ...blank, consentFor: selected.consentFor },
      { ...alternate, countryCode: 'NG', number: '+14165550100' }, { ...selected, recordedById: 'someone-else' },
      { ...selected, consentedAt: new Date() }, { ...selected, source: 'PARENT' }]) {
      expect(() => whatsappChange(input, contact, null, 'staff', 'STAFF')).toThrow();
    }
    expect(() => whatsappChange(same, {}, null, 'staff', 'STAFF')).toThrow(/guardian phone/);
  });
});
