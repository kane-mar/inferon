// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

const KEYS: Record<string, string> = {
  auth: 'diagnosis_auth',
  forbidden: 'diagnosis_forbidden',
  not_found: 'diagnosis_not_found',
  timeout: 'diagnosis_timeout',
  rate_limit: 'diagnosis_rate_limit',
  server: 'diagnosis_server',
  dns: 'diagnosis_dns',
  connect: 'diagnosis_connect',
  tls: 'diagnosis_tls',
  invalid_response: 'diagnosis_invalid_response',
  transport: 'diagnosis_transport',
  http: 'diagnosis_http',
};

/** A provider-probe diagnosis code → the localized useful message key. */
export const diagnosisKey = (code: string | null | undefined): string =>
  (code ? KEYS[code] : undefined) ?? 'diagnosis_http';
