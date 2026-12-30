// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { promptLabel, shortHash } from './reportFormat';

describe('shortHash — a hash shown short, with the full value on hover', () => {
  it('keeps ten characters by default', () => {
    expect(shortHash('abcdef0123456789')).toBe('abcdef0123');
  });

  it('honours the caller length', () => {
    expect(shortHash('abcdef0123456789', 12)).toBe('abcdef012345');
  });
});

describe('promptLabel — a repeated prompt is named by its payload first', () => {
  it('prefers the payload hash when both hashes exist', () => {
    expect(promptLabel({ payload_hash: 'payload', system_prompt_hash: 'system' })).toBe('payload');
  });

  it('falls back to the system prompt hash without payload capture', () => {
    expect(promptLabel({ payload_hash: null, system_prompt_hash: 'system' })).toBe('system');
  });

  it('uses a dash when neither hash exists', () => {
    expect(promptLabel({ payload_hash: null, system_prompt_hash: null })).toBe('—');
  });
});
