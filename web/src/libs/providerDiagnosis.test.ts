// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { diagnosisKey } from './providerDiagnosis';

describe('diagnosisKey', () => {
  it('maps a known diagnosis to its helpful label', () => {
    expect(diagnosisKey('auth')).toBe('diagnosis_auth');
    expect(diagnosisKey('dns')).toBe('diagnosis_dns');
    expect(diagnosisKey('invalid_response')).toBe('diagnosis_invalid_response');
  });

  it('falls back to the generic HTTP message for unknown or missing codes', () => {
    expect(diagnosisKey(null)).toBe('diagnosis_http');
    expect(diagnosisKey('something-new')).toBe('diagnosis_http');
  });
});
