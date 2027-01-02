// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

import type { AuditData } from '@/features/dashboard/AuditCards';

/** A clearly-labelled sample workspace for the public demo; never written to the DB. */
export const SAMPLE_AUDIT: AuditData = {
  requests: 4820,
  cost: '61.42',
  savings: {
    total: '14.18',
    router: '6.20',
    fallback: '0',
    cache: '4.10',
    affinity: 0,
  },
  waste: {
    over_provisioned: { requests: 612, spend_usd: '18.34', savings_est_usd: '11.92' },
    model_misuse: { requests: 438, spend_usd: '12.60', savings_est_usd: '9.80' },
    cache_miss: { requests: 1240, spend_usd: '9.55', savings_est_usd: '0' },
  },
  repeats: {
    window_seconds: 300,
    loop_threshold: 5,
    repeated_prompts: 14,
    repeat_calls: 63,
    loops: 3,
    wasted_usd: '4.27',
    top: [
      {
        system_prompt_hash: '8f3a1c4e7b2d',
        payload_hash: 'a91f0c2d7e44',
        api_key_id: null,
        calls: 9,
        repeat_calls: 8,
        shape: 'loop',
        wasted_usd: '2.18',
        sample_trace_id: null,
      },
      {
        system_prompt_hash: 'b7c2d9e1f4a0',
        payload_hash: '5e6f7a8b9c01',
        api_key_id: null,
        calls: 4,
        repeat_calls: 3,
        shape: 'duplicate',
        wasted_usd: '1.31',
        sample_trace_id: null,
      },
    ],
  },
  top: {
    model: { name: 'gpt-4o', cost: '31.20' },
    provider: { name: 'OpenAI', cost: '40.10' },
    key: { name: 'checkout-agent', cost: '28.44' },
  },
  quality: {
    errorRate: 0.012,
    truncatedRate: 0.004,
    guardFallbackRate: 0.002,
    topFailure: ['upstream_429', 34],
  },
};
