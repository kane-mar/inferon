// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Typed client for the Inferon data plane — the Rust proxy's JSON APIs.
 *
 * The web app never verifies sessions itself: server-side calls forward the
 * browser's `Cookie` header; client-side calls are same-origin (`baseUrl` '').
 * Failures keep the proxy's `{ error: { type, message } }` envelope in a typed
 * `InferonApiError`.
 *
 * Monetary values stay **strings** end to end (the proxy renders decimals as
 * strings so no float ever touches a cost — ITEM-019 AC3); format them with
 * the dashboard's `money()` helper, never `parseFloat`.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class InferonApiError extends Error {
  readonly status: number;
  readonly type: string;

  constructor(status: number, type: string, message: string) {
    super(message);
    this.name = 'InferonApiError';
    this.status = status;
    this.type = type;
  }
}

export type Auth = { cookie?: string; operatorKey?: string };

export type Me = {
  id: string;
  github_id: number;
  github_login: string;
  is_operator: boolean;
};

export type Summary = {
  scope: 'tenant' | 'operator';
  tenant_id: string | null;
  window_days: number;
  offset_days: number;
  requests: number;
  errors: number;
  total_cost_usd: string;
  avg_cost_usd: string;
  total_prompt_tokens: number;
  total_completion_tokens: number;
  cached_prompt_tokens: number;
  /** Fraction of prompt tokens served from the provider cache (0..1), or null. */
  cache_hit_rate: number | null;
  cache_savings_usd: string;
  /** ITEM-058: model-substitution (router/fallback) savings attribution. */
  router_savings_usd: string;
  fallback_savings_usd: string;
  total_savings_usd: string;
  unreduced_cost_usd: string;
  /**
   * ITEM-140: the value case. `saved_by` names where each saving came from;
   * `prevented` is an estimate (prompt + max_tokens at the model that was asked
   * for) and the page says so.
   */
  value: {
    spent_usd: string;
    saved_usd: string;
    saved_by: { router: string; fallback: string; cache: string; prune: string };
    prevented_usd: string;
    prevented_by: { budget: string; rate_limit: string; downgrade: string };
  };
  /** ITEM-063: requests that cache affinity re-targeted. */
  cache_affinity_requests: number;
  truncated: number;
  truncated_rate: number | null;
  /** ITEM-057: failure counts by class (upstream_429, transport, ...). */
  errors_by_class: Record<string, number>;
  avg_ttft_ms: number | null;
  avg_duration_ms: number | null;
  /** ITEM-056: tail latency percentiles (ms), null when no samples. */
  ttft_p50_ms: number | null;
  ttft_p95_ms: number | null;
  ttft_p99_ms: number | null;
  duration_p50_ms: number | null;
  duration_p95_ms: number | null;
  duration_p99_ms: number | null;
  /** ITEM-066: the proxy's own pre-upstream time (p50/p95). */
  proxy_p50_ms: number | null;
  proxy_p95_ms: number | null;
  first_trace_at: string | null;
  last_trace_at: string | null;
};

export type ModelRow = {
  model: string;
  requests: number;
  prompt_tokens: number;
  completion_tokens: number;
  cost_usd: string;
  cached_prompt_tokens: number;
  cache_savings_usd: string;
  /** ITEM-058: what this model's traffic would have cost on the asked models. */
  savings_usd: string;
  frontier_cost_usd: string;
};

export type ByModel = { models: ModelRow[] };

/** ITEM-055: derived response-quality view. */
export type QualityOverall = {
  requests: number;
  ok: number;
  empty: number;
  refused: number;
  errors: number;
  truncated: number;
  unclassified: number;
  guard_fallback: number;
  thumbs_up: number;
  thumbs_down: number;
  success_rate: number | null;
  empty_rate: number | null;
  refusal_rate: number | null;
  error_rate: number | null;
  guard_fallback_rate: number | null;
  /** ITEM-057: aborted/cut-off responses and their rate. */
  truncated_rate: number | null;
  /** ITEM-057: failure counts by class (upstream_429, transport, ...). */
  errors_by_class: Record<string, number>;
};

export type QualityModelRow = {
  model: string;
  requests: number;
  ok: number;
  empty: number;
  errors: number;
  thumbs_up: number;
  thumbs_down: number;
  success_rate: number | null;
};

export type QualityPromptRow = {
  system_prompt_hash: string;
  requests: number;
  ok: number;
  empty: number;
  errors: number;
  success_rate: number | null;
};

export type Quality = {
  window_days: number;
  scope: 'tenant' | 'operator';
  overall: QualityOverall;
  models: QualityModelRow[];
  prompts: QualityPromptRow[];
};

export type PerformanceModelRow = {
  model: string;
  requests: number;
  proxy_p50_us: number | null;
  proxy_p95_us: number | null;
  total_p50_ms: number | null;
  total_p95_ms: number | null;
  /** Gateway time grows with the payload, so it is never shown alone (ITEM-127). */
  prompt_tokens_p50: number | null;
  /** ITEM-136: the client's median send time for this model's requests. */
  body_p50_ms: number | null;
};

export type RuntimeReport = {
  window: { days: number; offset_days: number };
  contract: {
    p50_us: number;
    p95_us: number;
    /** Below this many samples the report withholds a verdict. */
    min_samples: number;
    /** ITEM-092: the verdict covers the running build, over this fixed window. */
    window_hours: number;
    samples: number;
    observed_p50_us: number | null;
    observed_p95_us: number | null;
    /** The median prompt size the verdict covered (ITEM-127). */
    prompt_tokens_p50: number | null;
    p50_met: boolean | null;
    p95_met: boolean | null;
    /**
     * ITEM-136: what the verdict was computed over — the claim is about small
     * prompts, so the verdict reads only those. `measured_since` is when this
     * workspace's traffic started being timed from the completed body (ITEM-135);
     * older rows include the client's upload.
     */
    basis: {
      max_tokens: number;
      measured_since: string | null;
      /** Traffic excluded because it predates the clock change (ITEM-136). */
      excluded_requests: number;
    };
  };
  /**
   * ITEM-136: gateway time per payload band with the client's upload beside it.
   * An empty band is absent, never a zero.
   */
  bands: {
    band: 'small' | 'medium' | 'large' | 'huge';
    max_tokens: number | null;
    requests: number;
    under_1ms_rate: number | null;
    p50_us: number | null;
    p95_us: number | null;
    prompt_tokens_p50: number | null;
    body_p50_ms: number | null;
    /**
     * ITEM-137: this band bucket by bucket, enough to see a drift. `drift` is
     * 'calm' | 'watch' | 'regression' when the bucket is comparable to the band's
     * baseline, 'moved' when the payload changed too much to compare, and null
     * when there is nothing to say.
     */
    points: {
      bucket: string;
      requests: number;
      p50_us: number | null;
      p95_us: number | null;
      prompt_tokens_p50: number | null;
      body_p50_ms: number | null;
      drift: 'calm' | 'watch' | 'regression' | 'moved' | null;
    }[];
  }[];
  overhead: {
    samples: number;
    under_1ms: number;
    under_1ms_rate: number | null;
    p50_us: number | null;
    p95_us: number | null;
    p99_us: number | null;
    /** Gateway time grows with the payload, so the size travels with it. */
    prompt_tokens_p50: number | null;
    /**
     * ITEM-135: how long these clients took to send their bodies. The gateway's
     * clock starts when the body is complete, so this is never folded into the
     * numbers above — it is shown so a slow sender is visible rather than
     * mistaken for proxy latency.
     */
    body_p50_ms: number | null;
    body_p95_ms: number | null;
  };
  latency: {
    total_p50_ms: number | null;
    total_p95_ms: number | null;
    total_p99_ms: number | null;
    ttft_p50_ms: number | null;
    ttft_p95_ms: number | null;
    proxy_share: number | null;
  };
  /** ITEM-099: model × bucket matrix; a `null` cell is "no traffic". */
  heatmap: {
    step: 'day' | 'hour';
    buckets: string[];
    models: {
      model: string;
      cells: ({
        requests: number;
        errors: number;
        error_rate: number | null;
        p95_ms: number | null;
      } | null)[];
    }[];
  };
  by_model: PerformanceModelRow[];
};

/** ITEM-103: the payloads report — what happens to prompts and completions? */
export type PayloadsReport = {
  window: { days: number };
  requests: number;
  capture: { enabled: boolean; retention_days: number };
  lint: {
    enabled: boolean;
    rules: LintRule[];
    preflight: {
      scanned: number;
      findings: number;
      dismissed: number;
      wasted_usd: string;
      by_kind: Record<string, number>;
    };
    batch: { checked: number; flagged: number; by_rule: Record<string, number> };
  };
  pruning: {
    policy: PrunePolicy | null;
    rewritten: number;
    holdout_requests: number;
    tokens_saved_est: number;
    usd_saved_est: string;
    pruned_ok_rate: number | null;
    holdout_ok_rate: number | null;
    delta: number | null;
  };
  pii: {
    detection: boolean;
    redact_storage: boolean;
    redact_wire: boolean;
    scanned: number;
    redacted_storage: number;
    redacted_wire: number;
    matches: number;
    by_class: Record<string, number>;
  };
};

export type PromptRow = {
  system_prompt_hash: string;
  requests: number;
  prompt_tokens: number;
  /** ITEM-063: cache hit rate for this prompt cluster (the affinity group). */
  cached_prompt_tokens: number;
  cache_savings_usd: string;
  cache_hit_rate: number | null;
  cost_usd: string;
};

export type ByPrompt = { prompts: PromptRow[] };

/** ITEM-047: spend grouped by provider (period-comparable via `offset`). */
export type ProviderSpendRow = {
  provider_id: string | null;
  name: string;
  kind: string;
  requests: number;
  /** ITEM-057/061: failures + rate, and latency (mean + p95), per provider. */
  errors: number;
  error_rate: number | null;
  avg_ttft_ms: number | null;
  ttft_p95_ms: number | null;
  avg_duration_ms: number | null;
  duration_p95_ms: number | null;
  prompt_tokens: number;
  completion_tokens: number;
  cost_usd: string;
  spend_limit_cents: number;
};

export type ByProvider = {
  window_days: number;
  offset_days: number;
  providers: ProviderSpendRow[];
};

/** ITEM-047: spend grouped by API key. */
export type KeySpendRow = {
  key_id: string | null;
  label: string;
  requests: number;
  prompt_tokens: number;
  completion_tokens: number;
  cost_usd: string;
  spend_limit_cents: number;
  /** ITEM-095: velocity limits in force for this key (0 = unlimited). */
  rpm_limit: number;
  tpm_limit: number;
};

export type ByKey = { window_days: number; offset_days: number; keys: KeySpendRow[] };

export type WasteFlag = {
  requests: number;
  spend_usd: string;
  savings_est_usd: string;
};

export type Waste = Record<string, WasteFlag>;

/** ITEM-160: repeated calls and agent-loop waste, priced at recorded cost. */
export type RepeatPrompt = {
  system_prompt_hash: string | null;
  payload_hash: string | null;
  api_key_id: string | null;
  calls: number;
  repeat_calls: number;
  shape: 'unique' | 'duplicate' | 'loop';
  wasted_usd: string;
  sample_trace_id: string | null;
};

export type RepeatReport = {
  window_seconds: number;
  loop_threshold: number;
  repeated_prompts: number;
  repeat_calls: number;
  loops: number;
  wasted_usd: string;
  top: RepeatPrompt[];
};

export type RepeatSettings = {
  window_seconds: number;
  loop_threshold: number;
  role: Role;
};

/** ITEM-159: the period savings statement (settlement artifact). */
export type StatementTotals = {
  requests: number;
  excluded: { requests: number; errors: number; refused: number };
  spent_usd: string;
  saved_usd: string;
  saved_by: { router: string; fallback: string; cache: string; prune: string; local: string };
  prevented_usd: string;
  prevented_by: { budget: string; rate_limit: string; downgrade: string };
  unreduced_cost_usd: string;
};

export type StatementBasis = 'savings_by' | 'unreduced_cost';

export type SavingsBaseline = {
  id: string;
  locked_at: string;
  window_days: number;
  offset_days: number;
  window_start: string;
  window_end: string;
  totals: StatementTotals;
};

export type SavingsStatement = {
  window: { days: number; offset_days: number; start: string; end: string };
  totals: StatementTotals;
  settlement: {
    basis: StatementBasis;
    formula: string;
    value_usd: string;
    baseline_value_usd: string | null;
    delta_usd: string | null;
    delta_percent: string | null;
  };
  baseline: SavingsBaseline | null;
  stated_basis: {
    clock_start: string;
    clock_note: string;
    currency: string;
    money_format: string;
    pricing: string;
    estimated: string[];
    exclusions: string;
    attribution: string;
  };
};

export type SavingsBaselineResponse = { baseline: SavingsBaseline | null; role: string };

/** A read-only cost-audit share link (the token is shown only at creation). */
export type AuditShare = {
  id: string;
  label: string;
  created_at: string;
  last_viewed_at: string | null;
  revoked_at: string | null;
};

export type AuditShares = { shares: AuditShare[] };

/** The public read model behind a shared audit link. */
export type TestRequestFinding = {
  kind: 'cheaper_tier';
  suggested_model: string;
  saved_per_call_usd: string;
  saved_per_1000_calls_usd: string;
};

export type TestRequestCollecting = {
  kind: 'repeats' | 'cache';
  remaining: number | null;
};

export type TestRequestTrace = {
  id: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  cost_usd: string;
  latency_ms: number;
  ttft_ms: number | null;
};

export type TestRequestResult
  = | {
    ok: true;
    trace: TestRequestTrace;
    findings: TestRequestFinding[];
    collecting: TestRequestCollecting[];
  }
  | { ok: false; status: number; error: string };

export type PublicPricingModel = {
  id: string;
  input_usd_per_million: string;
  output_usd_per_million: string;
  priced: boolean;
};

export type PublicPricing = { models: PublicPricingModel[] };

export type EstimateLever = 'tier_pair' | 'caching' | 'pruning' | 'local' | 'repeats';

export type SavingsEstimate = {
  estimate: true;
  monthly_spend_usd: string;
  model: string;
  mix: string;
  monthly_recoverable_usd: string;
  annual_recoverable_usd: string;
  levers: Record<EstimateLever, string>;
};

export type PublicAudit = {
  window_days: number;
  summary: {
    requests: number;
    errors: number;
    total_cost_usd: string;
    total_savings_usd: string;
    router_savings_usd: string;
    fallback_savings_usd: string;
    cache_savings_usd: string;
    truncated: number;
    cache_affinity_requests: number;
  };
  waste: Record<string, WasteFlag>;
  repeats: RepeatReport;
  top: {
    model: { name: string; cost_usd: string } | null;
    provider: { name: string; cost_usd: string } | null;
    key: { name: string; cost_usd: string } | null;
  };
  quality: {
    error_rate: number | null;
    truncated_rate: number | null;
    guard_fallback_rate: number | null;
    errors_by_class: Record<string, number>;
  };
};

export type TimeseriesPoint = {
  /** `YYYY-MM-DD` (server-side daily bucket). */
  date: string;
  requests: number;
  errors: number;
  cost_usd: string;
  /** ITEM-161: what was saved on that day (router + fallback + cache + prune). */
  saved_usd: string;
  prompt_tokens: number;
  completion_tokens: number;
  avg_ttft_ms: number | null;
  avg_duration_ms: number | null;
};

export type Timeseries = {
  window_days: number;
  offset_days: number;
  points: TimeseriesPoint[];
};

export type KeyRow = {
  id: string;
  label: string;
  created_at: string;
  revoked: boolean;
  revoked_at: string | null;
  last_used_at: string | null;
  /** ITEM-047: monthly cap in cents; 0 = no limit. */
  spend_limit_cents: number;
  /** ITEM-095: per-key requests/tokens per minute; 0 = no limit. */
  rpm_limit: number;
  tpm_limit: number;
};

export type Role = 'owner' | 'member';
export type KeysResponse = { role: Role; keys: KeyRow[] };

export type MemberRow = { id: string; github_login: string; role: Role };
export type MembersResponse = { role: Role; members: MemberRow[]; invites: string[] };

export type ProviderMetadata = {
  /** OpenAI organization id. */
  org?: string;
  /** Extra upstream headers (e.g. `anthropic-version`). */
  headers?: Record<string, string>;
};

export type ProviderRow = {
  id: string;
  kind: string;
  name: string;
  base_url: string;
  /** Masked, e.g. `…ab12` — the key itself never leaves the backend. */
  key_hint: string;
  metadata: ProviderMetadata;
  /** ITEM-047: monthly cap in cents; 0 = no limit. */
  spend_limit_cents: number;
  /** The tenant's default provider (fallback for models no kind owns). */
  is_default: boolean;
  /** ITEM-051: last Test-connection result (null = never checked). */
  last_check_at: string | null;
  last_check_ok: boolean | null;
  /** ITEM-157: circuit breaker state (healthy / tripped / half_open). */
  breaker?: { state: string };
  created_at: string;
  updated_at: string;
};

export type ProvidersResponse = {
  providers: ProviderRow[];
  kinds: string[];
  role: Role;
};

/** Result of probing an unsaved provider config (ITEM-051). */
export type ProviderProbeResult = {
  ok: boolean;
  status?: number | null;
  diagnosis?: string | null;
  models: string[];
  error?: string | null;
};

export type NewProvider = {
  kind: string;
  name?: string;
  base_url: string;
  key: string;
  metadata?: ProviderMetadata;
  spend_limit_cents?: number;
};

export type UpdateProvider = {
  name?: string;
  base_url?: string;
  /** Omit to keep the stored key; provide to rotate it. */
  key?: string;
  metadata?: ProviderMetadata;
  spend_limit_cents?: number;
};

export type ProviderTest = {
  ok: boolean;
  status: number | null;
  /** ITEM-061/UX: models discovered by a successful probe. */
  models?: number;
  /** Useful failure category: auth, not_found, dns, connect, timeout… */
  diagnosis?: string | null;
  /** The actual upstream or transport error text. */
  error?: string | null;
};

/** A model a provider advertises, with that provider's flags + price. */
export type ProviderModel = {
  id: string;
  enabled: boolean;
  is_default: boolean;
  price: {
    input_usd_per_million: string;
    output_usd_per_million: string;
    /** False when the cost engine has no price row for this id. */
    priced: boolean;
    /** Served by a `local` provider: always $0 (ITEM-077/082). */
    local?: boolean;
  };
};

export type ProviderModelsResponse = { models: ProviderModel[] };

/** A provider with its cached advertised models (the tenant-wide list). */
export type ProviderModelsGroup = {
  id: string;
  name: string;
  kind: string;
  is_default: boolean;
  models: ProviderModel[];
};

export type ModelsResponse = { providers: ProviderModelsGroup[]; role: Role };

export type TierPair = { frontier: string; cheap: string };
export type ActiveTierPair = TierPair & { active: boolean };

/** ITEM-086/089: one prompt (or semantic task) / model cluster of pairs. */
export type DatasetCluster = {
  /** The prompt hash, or the cluster label when grouping by cluster. */
  prompt_hash: string;
  model: string;
  requests: number;
  qualified: number;
  distinct_examples: number;
  excluded: number;
  excluded_by_reason: Record<string, number>;
  spend_usd: string;
  last_seen: string;
};

/** ITEM-093: one client transaction (all requests sharing a session id). */
export type SessionRow = {
  session: string;
  turns: number;
  models: number;
  cost_usd: string;
  savings_usd: string;
  errors: number;
  first_seen: string;
  last_seen: string;
};

export type SessionsReport = {
  window: { days: number };
  role: Role;
  distribution: {
    sessions: number;
    p50_cost_usd: string | null;
    p95_cost_usd: string | null;
  };
  sessions: SessionRow[];
};

export type Datasets = {
  window: { days: number };
  role: Role;
  /** ITEM-089 AC3: which grouping the numbers are using. */
  grouping: 'hash' | 'cluster';
  clusters: DatasetCluster[];
};

/** ITEM-091: the tenant's context-pruning policy (a versioned tenant policy). */
export type PrunePolicy = {
  enabled: boolean;
  drop_duplicate_turns: boolean;
  /** Estimated prompt-token ceiling; `null` = no budget. */
  max_prompt_tokens: number | null;
  /** Share sent unpruned so the effect is measurable (clamped at 50). */
  holdout_percent: number;
};

/** ITEM-098: a pinned, versioned gold set. */
export type GoldSet = {
  gold_set_id: string;
  version: number;
  cases: number;
  created_at: string;
};

/** ITEM-098: one eval run against a gold set. */
export type EvalRun = {
  run_id: string;
  model: string;
  status: 'running' | 'complete' | 'partial' | 'failed';
  cases: number;
  scored: number;
  passed: number;
  failed: number;
  pass_rate: number | null;
  cost_usd: string;
  created_at: string;
};

export type EvalsReport = { role: Role; gold_sets: GoldSet[]; runs: EvalRun[] };

/** ITEM-098: the regression gate's verdict for two runs. */
export type EvalVerdict = {
  verdict: 'insufficient' | 'unchanged' | 'improved' | 'regressed';
  detail: string;
  baseline: { model: string; scored: number; passed: number };
  challenger: { model: string; scored: number; passed: number };
};

/** ITEM-097: one version (content hash) of a named prompt. */
export type PromptVersion = {
  prompt_hash: string;
  first_seen: string;
  last_seen: string;
  requests: number;
  ok_rate: number | null;
  thumbs_down: number;
  spend_usd: string;
};

/** ITEM-097: a named prompt and its versions, oldest first. */
export type PromptEntry = { name: string; versions: PromptVersion[] };

export type PromptsReport = {
  role: Role;
  /** False when the tenant does not capture payloads — content cannot be diffed. */
  content_available: boolean | null;
  prompts: PromptEntry[];
};

/** ITEM-097: a line diff between two versions of a prompt. */
export type PromptDiff = {
  name: string;
  from: string;
  to: string;
  changes: { kind: 'same' | 'added' | 'removed'; text: string }[];
};

/** ITEM-109: why a fallback step may be used. */
export type FallbackTrigger = 'transport' | 'rate_limited' | 'server_error' | 'guard';

export type RoutingStep = {
  model: string;
  triggers: FallbackTrigger[];
};

/** ITEM-108: the settings an audit event can name. */
export type ConfigSetting
  = | 'budget_limit_cents'
    | 'cheap_fallback_model'
    | 'guard_enabled'
    | 'router_enabled'
    | 'router_threshold'
    | 'capture_payloads'
    | 'payload_retention_days'
    | 'lint_enabled'
    | 'lint_rules'
    | 'translate_surfaces'
    | 'rpm_limit'
    | 'tpm_limit'
    | 'pii_detection'
    | 'pii_redact_storage'
    | 'pii_redact_wire'
    | 'fallbacks'
    | 'tier_pairs'
    | 'prune';

/** ITEM-108: one owner-only control-plane change. */
export type ConfigAuditRecord = {
  actor_login: string;
  setting: ConfigSetting;
  before: unknown;
  after: unknown;
  at: string;
};

export type RoutingResponse = {
  fallbacks: RoutingStep[];
  tier_pairs: ActiveTierPair[];
  role: Role;
  audit: ConfigAuditRecord[];
};

export type TenantConfig = {
  budget_limit_cents: number;
  current_spend_cents: number;
  cheap_fallback_model: string | null;
  guard_enabled: boolean;
  router_enabled: boolean;
  router_threshold: number;
  /** ITEM-088: store raw payloads at all. */
  capture_payloads: boolean;
  /** ITEM-088: days raw payloads live (0 = keep forever). */
  payload_retention_days: number;
  /** ITEM-090: the master switch for the pre-flight lint. */
  lint_enabled: boolean;
  /** ITEM-090: which pre-flight rules run. */
  lint_rules: LintRule[];
  /** ITEM-091: the active context-pruning policy, or null when never published. */
  prune: PrunePolicy | null;
  role: Role;
};

/** ITEM-090: the pre-flight rules a tenant can choose. */
export type LintRule = 'repeated_system_prompt' | 'oversized_schema' | 'boilerplate' | 'duplicate_turns';

export type ConfigUpdate = {
  budget_limit_cents: number;
  cheap_fallback_model: string | null;
  guard_enabled: boolean;
  router_enabled: boolean;
  router_threshold: number;
  capture_payloads: boolean;
  payload_retention_days: number;
  /** ITEM-090: the pre-flight lint switch and its rules. */
  lint_enabled?: boolean;
  lint_rules?: LintRule[];
};

export type CreatedKey = {
  key_id: string;
  tenant_id: string;
  label: string;
  /** Shown exactly once — only the hash is stored server-side. */
  key: string;
};

export type OperatorTenantRow = {
  tenant_id: string;
  requests: number;
  errors: number;
  cost_usd: string;
};

/**
 * ITEM-064/139: one version of the adaptive policy. `provider_weights` empty means
 * "no opinion" — the static provider ordering applies. `evidence` is why this
 * version exists (the loop's own reasoning, or the operator who set it).
 */
export type OperatorPolicy = {
  version: number;
  router_threshold: number | null;
  provider_weights: Record<string, number>;
  enabled: boolean;
  /** ITEM-141: what every step answers to. */
  objective: 'cost' | 'balanced' | 'quality';
  evidence: Record<string, unknown>;
};

/** ITEM-141: the prompt waste the loop can see, and what it proposes. */
export type PromptEvidence = {
  waste_usd: string;
  requests: number;
  top_kind: string | null;
  propose_pruning: boolean;
  pruning_enabled: boolean;
};

/** ITEM-062: operator engagement view — active tenants/keys, funnel, WoW. */
export type OperatorActivation = {
  window_days: number;
  active_tenants: number;
  active_keys: number;
  requests: number;
  requests_per_active_tenant: number | null;
  requests_per_active_key: number | null;
  signups: number;
  previous_signups: number;
  previous_active_tenants: number;
  previous_active_keys: number;
  previous_requests: number;
  active_tenants_wow: number | null;
  requests_wow: number | null;
  signups_wow: number | null;
  funnel: {
    signed_up: number;
    created_provider: number;
    first_request: number;
    returned: number;
  };
  value_funnel: {
    counts: {
      landing_views: number;
      demo_views: number;
      estimate_submits: number;
      signups: number;
      created_provider: number;
      first_request: number;
      finding_views: number;
      first_actions: number;
    };
    rates: Record<string, number | null>;
  };
  time_to_value: {
    workspaces: number;
    signup_to_request_secs: number | null;
    provider_to_request_secs: number | null;
    signup_to_finding_secs: number | null;
    first_actions: number;
  };
  excluded_unowned_tenants: number;
};

export type OperatorTenants = { tenants: OperatorTenantRow[]; window_days: number };

export type OperatorGuard = {
  guarded_requests: number;
  fallback_requests: number;
  fallback_failed: number;
  by_reason: { reason: string; events: number }[];
  window_days: number;
};

export type OperatorAlertRow = {
  tenant_id: string;
  class: string;
  status: string;
  detail: unknown;
  threshold: unknown;
  first_fired_at: string;
  last_fired_at: string;
  cleared_at: string | null;
  /** ITEM-071: the provider's name for a `provider_error`/`provider_latency` alert. */
  provider_name?: string | null;
};

export type OperatorAlerts = { alerts: OperatorAlertRow[]; window_days: number };

/** ITEM-031: a drift-driven evolution job (queued -> ... -> promoted/failed). */
export type OperatorEvolutionJob = {
  id: string;
  tenant_id: string;
  adapter: string;
  reason: string;
  state: string;
  evidence: {
    requests?: number;
    fallbacks?: number;
    rate?: number;
    window_hours?: number;
  };
  created_at: string;
  updated_at: string;
  finished_at: string | null;
};

export type OperatorEvolution = { jobs: OperatorEvolutionJob[] };

/** ITEM-156: per-workspace signed alert webhooks. */
export type WebhookLastDelivery = {
  status: string;
  at: string | null;
  http_status: number | null;
  error: string | null;
};

export type WebhookRow = {
  id: string;
  url: string;
  families: string[];
  enabled: boolean;
  created_at: string;
  last_delivery: WebhookLastDelivery | null;
};

export type WebhooksResponse = {
  webhooks: WebhookRow[];
  families: string[];
  role: Role;
};

export type CreatedWebhook = {
  id: string;
  url: string;
  families: string[];
  secret: string;
  secret_shown_once: boolean;
};

export type WebhookTestResult = {
  ok: boolean;
  status: number | null;
  event_id: string;
};

/** ITEM-157: provider circuit breakers. */
export type BreakerState = 'healthy' | 'tripped' | 'half_open';

export type OperatorBreaker = {
  provider_id: string;
  tenant_id: string;
  name: string;
  state: BreakerState;
  frozen: boolean;
  cooldown_until_ms: number | null;
  last_probe_at_ms: number | null;
  last_reason: string | null;
};

export type OperatorBreakers = { breakers: OperatorBreaker[] };
export type BreakerAction = 'trip' | 'clear' | 'freeze' | 'unfreeze';

/** ITEM-158: incident timeline and per-workspace SLO. */
export type IncidentTimelineEntry = {
  at: string;
  kind: string;
  tenant_id: string;
  provider_id: string | null;
  model: string | null;
  setting: string | null;
  detail: unknown;
};

export type OperatorIncidents = {
  timeline: IncidentTimelineEntry[];
  window_days: number;
};

/** ITEM-161: the workspace's own "What changed" feed. */
export type TenantChanges = {
  timeline: IncidentTimelineEntry[];
  window_days: number;
};

export type WorkspaceSlo = {
  tenant_id: string;
  requests: number;
  errors: number;
  small_requests: number;
  excluded_requests: number;
  small_p95_ttft_ms: number | null;
  sample_ok: boolean;
  met: boolean;
  error_rate: number;
  allowed_errors: number;
  error_budget_remaining: number;
  latency_met: boolean;
};

export type OperatorSlo = {
  workspaces: WorkspaceSlo[];
  slo: {
    error_rate_percent: number;
    p95_ttft_ms: number;
    basis_max_tokens: number;
    min_sample: number;
  };
  window_days: number;
};

type Options = { baseUrl?: string; fetchImpl?: FetchLike };

const windowQuery = (days: number, extra: Record<string, number> = {}): string => {
  const params = new URLSearchParams({ days: String(days) });
  for (const [key, value] of Object.entries(extra)) {
    params.set(key, String(value));
  }
  return `?${params.toString()}`;
};

export class InferonApi {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: Options = {}) {
    this.baseUrl = options.baseUrl ?? '';
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  /**
   * Server-side factory: the compose network address of the Rust proxy.
   * Client-side use `sameOrigin()` instead.
   */
  static fromEnv(env: Record<string, string | undefined> = process.env): InferonApi {
    return new InferonApi({ baseUrl: env.INFERON_API_URL ?? 'http://proxy:8080' });
  }

  /** Client-side factory: relative URLs against the public origin. */
  static sameOrigin(): InferonApi {
    return new InferonApi({ baseUrl: '' });
  }

  me(auth?: string): Promise<Me> {
    return this.request<Me>('GET', '/auth/me', undefined, { cookie: auth });
  }

  summary(days: number, offset = 0, cookie?: string): Promise<Summary> {
    return this.request<Summary>(
      'GET',
      `/v1/dashboard/api/summary${windowQuery(days, offset ? { offset } : {})}`,
      undefined,
      { cookie },
    );
  }

  /**
   * Daily buckets over the window, gap-filled server-side. `offset` shifts the
   * window back by that many days — pass `offset: days` for the prior period.
   */
  timeseries(days: number, offset = 0, cookie?: string): Promise<Timeseries> {
    return this.request<Timeseries>(
      'GET',
      `/v1/dashboard/api/timeseries${windowQuery(days, offset ? { offset } : {})}`,
      undefined,
      { cookie },
    );
  }

  byModel(days: number, cookie?: string): Promise<ByModel> {
    return this.request<ByModel>('GET', `/v1/dashboard/api/by-model${windowQuery(days)}`, undefined, { cookie });
  }

  datasets(days: number, cookie?: string, group?: 'hash' | 'cluster'): Promise<Datasets> {
    const query = `${windowQuery(days)}${group ? `&group=${group}` : ''}`;
    return this.request<Datasets>('GET', `/v1/dashboard/api/datasets${query}`, undefined, { cookie });
  }

  sessions(days: number, cookie?: string): Promise<SessionsReport> {
    return this.request<SessionsReport>(
      'GET',
      `/v1/dashboard/api/sessions${windowQuery(days)}`,
      undefined,
      { cookie },
    );
  }

  /** ITEM-091: publish a pruning policy (a new versioned tenant policy). */
  setPrune(policy: PrunePolicy, cookie?: string): Promise<{ version: number; prune: PrunePolicy }> {
    return this.request('POST', '/v1/dashboard/api/prune', policy, { cookie });
  }

  /** ITEM-098: pinned gold sets and eval runs. */
  evals(cookie?: string): Promise<EvalsReport> {
    return this.request<EvalsReport>('GET', '/v1/dashboard/api/evals', undefined, { cookie });
  }

  pinGoldSet(cases: number, cookie?: string): Promise<{ gold_set_id: string; version: number; cases: number }> {
    return this.request('POST', '/v1/dashboard/api/evals/gold', { cases }, { cookie });
  }

  runEval(
    body: { model: string; max_cases?: number; max_cost_cents?: number; gold_set_id?: string },
    cookie?: string,
  ): Promise<{ run_id: string; status: string }> {
    return this.request('POST', '/v1/dashboard/api/evals/run', body, { cookie });
  }

  compareEvals(baseline: string, challenger: string, cookie?: string): Promise<EvalVerdict> {
    return this.request('POST', '/v1/dashboard/api/evals/compare', { baseline, challenger }, { cookie });
  }

  /** ITEM-097: named prompts and their versions. */
  prompts(cookie?: string): Promise<PromptsReport> {
    return this.request<PromptsReport>('GET', '/v1/dashboard/api/prompts', undefined, { cookie });
  }

  labelPrompt(name: string, promptHash: string, cookie?: string): Promise<{ name: string; prompt_hash: string }> {
    return this.request('POST', '/v1/dashboard/api/prompts/labels', { name, prompt_hash: promptHash }, { cookie });
  }

  unlabelPrompt(name: string, promptHash: string, cookie?: string): Promise<{ deleted: number }> {
    return this.request(
      'DELETE',
      `/v1/dashboard/api/prompts/labels/${encodeURIComponent(name)}/${encodeURIComponent(promptHash)}`,
      undefined,
      { cookie },
    );
  }

  promptDiff(
    query: { name: string; from: string; to: string },
    cookie?: string,
  ): Promise<PromptDiff> {
    const params = new URLSearchParams(query);
    return this.request<PromptDiff>('GET', `/v1/dashboard/api/prompts/diff?${params}`, undefined, { cookie });
  }

  purgePayloads(cookie?: string): Promise<{ purged: number }> {
    return this.request('POST', '/v1/dashboard/api/datasets/purge', {}, { cookie });
  }

  runtime(days: number, cookie?: string, step?: 'day' | 'hour'): Promise<RuntimeReport> {
    const query = `${windowQuery(days)}${step ? `&step=${step}` : ''}`;
    return this.request<RuntimeReport>(
      'GET',
      `/v1/dashboard/api/runtime${query}`,
      undefined,
      { cookie },
    );
  }

  payloads(days: number, cookie?: string): Promise<PayloadsReport> {
    return this.request<PayloadsReport>(
      'GET',
      `/v1/dashboard/api/payloads${windowQuery(days)}`,
      undefined,
      { cookie },
    );
  }

  quality(days: number, cookie?: string): Promise<Quality> {
    return this.request<Quality>('GET', `/v1/dashboard/api/quality${windowQuery(days)}`, undefined, { cookie });
  }

  byPrompt(days: number, limit = 10, cookie?: string): Promise<ByPrompt> {
    return this.request<ByPrompt>(
      'GET',
      `/v1/dashboard/api/by-prompt${windowQuery(days, { limit })}`,
      undefined,
      { cookie },
    );
  }

  byProvider(days: number, offset = 0, cookie?: string): Promise<ByProvider> {
    return this.request<ByProvider>(
      'GET',
      `/v1/dashboard/api/by-provider${windowQuery(days, offset ? { offset } : {})}`,
      undefined,
      { cookie },
    );
  }

  byKey(days: number, offset = 0, cookie?: string): Promise<ByKey> {
    return this.request<ByKey>(
      'GET',
      `/v1/dashboard/api/by-key${windowQuery(days, offset ? { offset } : {})}`,
      undefined,
      { cookie },
    );
  }

  /** ITEM-161: the workspace's recent changes (alerts, breakers, policy, settings). */
  changes(days: number, cookie?: string): Promise<TenantChanges> {
    return this.request('GET', `/v1/dashboard/api/changes${windowQuery(days)}`, undefined, { cookie });
  }

  waste(days: number, cookie?: string): Promise<Waste> {
    return this.request<Waste>('GET', `/v1/dashboard/api/waste${windowQuery(days)}`, undefined, { cookie });
  }

  repeats(days: number, cookie?: string): Promise<RepeatReport> {
    return this.request<RepeatReport>('GET', `/v1/dashboard/api/repeats${windowQuery(days)}`, undefined, { cookie });
  }

  repeatSettings(cookie?: string): Promise<RepeatSettings> {
    return this.request<RepeatSettings>('GET', '/v1/dashboard/api/repeats/settings', undefined, { cookie });
  }

  updateRepeatSettings(
    body: { window_seconds: number; loop_threshold: number },
    cookie?: string,
  ): Promise<{ window_seconds: number; loop_threshold: number }> {
    return this.request('POST', '/v1/dashboard/api/repeats/settings', body, { cookie });
  }

  keys(cookie?: string): Promise<KeysResponse> {
    return this.request<KeysResponse>('GET', '/v1/dashboard/api/keys', undefined, { cookie });
  }

  createKey(label: string, cookie?: string): Promise<CreatedKey> {
    return this.request<CreatedKey>('POST', '/v1/dashboard/api/keys', { label }, { cookie });
  }

  revokeKey(keyId: string, cookie?: string): Promise<{ key_id: string; revoked: boolean }> {
    return this.request('POST', `/v1/dashboard/api/keys/${keyId}/revoke`, {}, { cookie });
  }

  setKeyLimit(
    keyId: string,
    spendLimitCents: number,
    cookie?: string,
    limits: { rpm_limit?: number; tpm_limit?: number } = {},
  ): Promise<{ key_id: string; spend_limit_cents: number; rpm_limit: number; tpm_limit: number }> {
    return this.request(
      'POST',
      `/v1/dashboard/api/keys/${keyId}/limit`,
      { spend_limit_cents: spendLimitCents, ...limits },
      { cookie },
    );
  }

  members(cookie?: string): Promise<MembersResponse> {
    return this.request<MembersResponse>('GET', '/v1/dashboard/api/members', undefined, { cookie });
  }

  inviteMember(githubLogin: string, cookie?: string): Promise<{ github_login: string; invited: boolean }> {
    return this.request('POST', '/v1/dashboard/api/members', { github_login: githubLogin }, { cookie });
  }

  removeMember(userId: string, cookie?: string): Promise<{ user_id: string; removed: boolean }> {
    return this.request('POST', `/v1/dashboard/api/members/${userId}/remove`, {}, { cookie });
  }

  providers(cookie?: string): Promise<ProvidersResponse> {
    return this.request<ProvidersResponse>('GET', '/v1/dashboard/api/providers', undefined, { cookie });
  }

  auditShares(cookie?: string): Promise<AuditShares> {
    return this.request<AuditShares>('GET', '/v1/dashboard/api/audit/shares', undefined, { cookie });
  }

  createAuditShare(cookie?: string): Promise<{ id: string; token: string }> {
    return this.request('POST', '/v1/dashboard/api/audit/shares', { label: '' }, { cookie });
  }

  revokeAuditShare(id: string, cookie?: string): Promise<{ id: string; revoked: boolean }> {
    return this.request('POST', `/v1/dashboard/api/audit/shares/${id}/revoke`, {}, { cookie });
  }

  publicEvent(event: string, visitorId: string): Promise<{ ok: boolean }> {
    return this.request('POST', '/v1/public/events', { event, visitor_id: visitorId });
  }

  tenantEvent(event: string): Promise<{ ok: boolean }> {
    return this.request('POST', '/v1/dashboard/api/events', { event });
  }

  onboardingTestRequest(cookie?: string): Promise<TestRequestResult> {
    return this.request<TestRequestResult>(
      'POST',
      '/v1/dashboard/api/onboarding/test-request',
      {},
      { cookie },
    );
  }

  publicPricing(): Promise<PublicPricing> {
    return this.request<PublicPricing>('GET', '/v1/public/pricing');
  }

  publicEstimate(params: { monthly_spend?: string; model?: string; mix?: string }): Promise<SavingsEstimate> {
    const query = new URLSearchParams();
    if (params.monthly_spend) {
      query.set('monthly_spend', params.monthly_spend);
    }
    if (params.model) {
      query.set('model', params.model);
    }
    if (params.mix) {
      query.set('mix', params.mix);
    }
    const suffix = query.toString() ? `?${query.toString()}` : '';
    return this.request<SavingsEstimate>('GET', `/v1/public/estimate${suffix}`);
  }

  publicAudit(token: string, days = 30): Promise<PublicAudit> {
    return this.request<PublicAudit>('GET', `/v1/public/audit/${token}?days=${days}`);
  }

  savingsStatement(
    days = 30,
    basis: StatementBasis = 'savings_by',
    offset = 0,
    cookie?: string,
  ): Promise<SavingsStatement> {
    return this.request<SavingsStatement>(
      'GET',
      `/v1/dashboard/api/savings/statement?days=${days}&offset=${offset}&basis=${basis}`,
      undefined,
      { cookie },
    );
  }

  savingsBaseline(cookie?: string): Promise<SavingsBaselineResponse> {
    return this.request<SavingsBaselineResponse>(
      'GET',
      '/v1/dashboard/api/savings/baseline',
      undefined,
      { cookie },
    );
  }

  lockSavingsBaseline(
    days: number,
    offset: number,
    cookie?: string,
  ): Promise<{ baseline: SavingsBaseline }> {
    return this.request('POST', '/v1/dashboard/api/savings/baseline', { days, offset }, { cookie });
  }

  publicSavingsStatement(
    token: string,
    days = 30,
    basis: StatementBasis = 'savings_by',
  ): Promise<SavingsStatement> {
    return this.request<SavingsStatement>(
      'GET',
      `/v1/public/savings/statement/${token}?days=${days}&basis=${basis}`,
    );
  }

  createProvider(body: NewProvider, cookie?: string): Promise<{ id: string }> {
    return this.request('POST', '/v1/dashboard/api/providers', body, { cookie });
  }

  updateProvider(providerId: string, body: UpdateProvider, cookie?: string): Promise<{ provider_id: string; updated: boolean }> {
    return this.request('POST', `/v1/dashboard/api/providers/${providerId}`, body, { cookie });
  }

  removeProvider(providerId: string, cookie?: string): Promise<{ provider_id: string; removed: boolean }> {
    return this.request('POST', `/v1/dashboard/api/providers/${providerId}/remove`, {}, { cookie });
  }

  testProvider(providerId: string, cookie?: string): Promise<ProviderTest> {
    return this.request<ProviderTest>('POST', `/v1/dashboard/api/providers/${providerId}/test`, {}, { cookie });
  }

  testProviderDraft(
    body: { kind: string; base_url: string; key: string; metadata?: ProviderMetadata },
    cookie?: string,
  ): Promise<ProviderProbeResult> {
    return this.request<ProviderProbeResult>('POST', '/v1/dashboard/api/providers/test', body, { cookie });
  }

  models(cookie?: string): Promise<ModelsResponse> {
    return this.request<ModelsResponse>('GET', '/v1/dashboard/api/models', undefined, { cookie });
  }

  providerModels(providerId: string, cookie?: string): Promise<ProviderModelsResponse> {
    return this.request<ProviderModelsResponse>(
      'GET',
      `/v1/dashboard/api/providers/${providerId}/models`,
      undefined,
      { cookie },
    );
  }

  setDefaultProvider(
    providerId: string,
    cookie?: string,
  ): Promise<{ provider_id: string; is_default: boolean }> {
    return this.request('POST', `/v1/dashboard/api/providers/${providerId}/default`, {}, { cookie });
  }

  updateProviderModel(
    providerId: string,
    modelId: string,
    body: { enabled?: boolean; is_default?: boolean },
    cookie?: string,
  ): Promise<{ provider_id: string; model_id: string }> {
    return this.request(
      'POST',
      `/v1/dashboard/api/providers/${providerId}/models/${encodeURIComponent(modelId)}`,
      body,
      { cookie },
    );
  }

  routing(cookie?: string): Promise<RoutingResponse> {
    return this.request<RoutingResponse>('GET', '/v1/dashboard/api/routing', undefined, { cookie });
  }

  setRouting(fallbacks: RoutingStep[], cookie?: string): Promise<{ fallbacks: RoutingStep[] }> {
    return this.request('POST', '/v1/dashboard/api/routing', { fallbacks }, { cookie });
  }

  setTierPairs(pairs: TierPair[], cookie?: string): Promise<{ tier_pairs: ActiveTierPair[] }> {
    return this.request('POST', '/v1/dashboard/api/routing/tier-pairs', { tier_pairs: pairs }, { cookie });
  }

  config(cookie?: string): Promise<TenantConfig> {
    return this.request<TenantConfig>('GET', '/v1/dashboard/api/config', undefined, { cookie });
  }

  updateConfig(body: ConfigUpdate, cookie?: string): Promise<{ updated: boolean }> {
    return this.request('POST', '/v1/dashboard/api/config', body, { cookie });
  }

  /**
   * ITEM-139: the adaptive loop an operator steers. `policy` is the active
   * version; a change publishes a new one with `evidence.source = "operator"`.
   */
  operatorPolicy(tenantId: string, auth: Auth): Promise<{ tenant_id: string; policy: OperatorPolicy | null }> {
    return this.request('GET', `/v1/dashboard/api/operator/policy/${tenantId}`, undefined, auth);
  }

  operatorPolicySet(
    tenantId: string,
    body: {
      enabled?: boolean;
      router_threshold?: number;
      provider_weights?: Record<string, number>;
      objective?: 'cost' | 'balanced' | 'quality';
    },
    auth: Auth,
  ): Promise<{ ok: boolean; policy: OperatorPolicy }> {
    return this.request('PUT', `/v1/dashboard/api/operator/policy/${tenantId}`, body, auth);
  }

  operatorPolicyFreeze(tenantId: string, auth: Auth): Promise<{ ok: boolean }> {
    return this.request('POST', `/v1/dashboard/api/operator/policy/${tenantId}/freeze`, {}, auth);
  }

  operatorPolicyRollback(tenantId: string, version: number, auth: Auth): Promise<{ ok: boolean }> {
    return this.request('POST', `/v1/dashboard/api/operator/policy/${tenantId}/rollback/${version}`, {}, auth);
  }

  /** ITEM-091/141: publishing the pruning policy is how the loop's proposal is applied. */
  pruneSet(
    body: { enabled: boolean; drop_duplicate_turns: boolean; max_prompt_tokens: number | null; holdout_percent: number },
    auth: Auth,
  ): Promise<{ version: number }> {
    return this.request('POST', '/v1/dashboard/api/prune', body, auth);
  }

  operatorSummary(days: number, auth: Auth): Promise<Summary> {
    return this.request('GET', `/v1/dashboard/api/operator/summary${windowQuery(days)}`, undefined, auth);
  }

  operatorTenants(days: number, auth: Auth): Promise<OperatorTenants> {
    return this.request('GET', `/v1/dashboard/api/operator/tenants${windowQuery(days)}`, undefined, auth);
  }

  operatorGuard(days: number, auth: Auth): Promise<OperatorGuard> {
    return this.request('GET', `/v1/dashboard/api/operator/guard${windowQuery(days)}`, undefined, auth);
  }

  operatorAlerts(days: number, auth: Auth): Promise<OperatorAlerts> {
    return this.request('GET', `/v1/dashboard/api/operator/alerts${windowQuery(days)}`, undefined, auth);
  }

  operatorActivation(days: number, auth: Auth): Promise<OperatorActivation> {
    return this.request('GET', `/v1/dashboard/api/operator/activation${windowQuery(days)}`, undefined, auth);
  }

  operatorEvolution(auth: Auth): Promise<OperatorEvolution> {
    return this.request('GET', '/v1/dashboard/api/operator/evolution', undefined, auth);
  }

  /** ITEM-156: alert webhook destinations for this workspace. */
  webhooks(cookie?: string): Promise<WebhooksResponse> {
    return this.request<WebhooksResponse>('GET', '/v1/dashboard/api/webhooks', undefined, { cookie });
  }

  createWebhook(url: string, families: string[], cookie?: string): Promise<CreatedWebhook> {
    return this.request<CreatedWebhook>(
      'POST',
      '/v1/dashboard/api/webhooks',
      { url, families },
      { cookie },
    );
  }

  removeWebhook(id: string, cookie?: string): Promise<{ id: string; removed: boolean }> {
    return this.request('POST', `/v1/dashboard/api/webhooks/${id}/remove`, {}, { cookie });
  }

  testWebhook(id: string, cookie?: string): Promise<WebhookTestResult> {
    return this.request<WebhookTestResult>('POST', `/v1/dashboard/api/webhooks/${id}/test`, {}, { cookie });
  }

  /** ITEM-157: every provider's breaker and the operator override. */
  operatorBreakers(auth: Auth): Promise<OperatorBreakers> {
    return this.request<OperatorBreakers>('GET', '/v1/dashboard/api/operator/breakers', undefined, auth);
  }

  operatorBreakerSet(
    providerId: string,
    action: BreakerAction,
    auth: Auth,
    reason?: string,
  ): Promise<{ provider_id: string; state: BreakerState; frozen: boolean }> {
    return this.request(
      'POST',
      `/v1/dashboard/api/operator/breakers/${providerId}`,
      { action, ...(reason ? { reason } : {}) },
      auth,
    );
  }

  /** ITEM-158: the incident timeline and the per-workspace SLO view. */
  operatorIncidents(days: number, auth: Auth): Promise<OperatorIncidents> {
    return this.request('GET', `/v1/dashboard/api/operator/incidents${windowQuery(days)}`, undefined, auth);
  }

  operatorSlo(days: number, auth: Auth): Promise<OperatorSlo> {
    return this.request('GET', `/v1/dashboard/api/operator/slo${windowQuery(days)}`, undefined, auth);
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
    auth: Auth = {},
  ): Promise<T> {
    const headers = new Headers({ accept: 'application/json' });
    if (body !== undefined) {
      headers.set('content-type', 'application/json');
    }
    if (auth.cookie) {
      headers.set('cookie', auth.cookie);
    }
    if (auth.operatorKey) {
      headers.set('authorization', `Bearer ${auth.operatorKey}`);
    }

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
    const payload: unknown = await response.json().catch(() => null);

    if (!response.ok) {
      const envelope = (payload as { error?: { type?: string; message?: string } } | null)?.error;
      throw new InferonApiError(
        response.status,
        envelope?.type ?? 'http_error',
        envelope?.message ?? `HTTP ${response.status}`,
      );
    }
    return payload as T;
  }
}
