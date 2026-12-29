# Wiki Log

## [2026-08-30] ingest | AIO-Proxy: Autonomous Inference Optimizer
- Disposition: New
- Raw: raw/llm-inference/aio-proxy-technical-specification.md
- Updated: aio-proxy-overview.md; budget-constrained-routing.md; passive-lora-distillation.md; multi-lora-serving.md

## [2026-08-30] ingest | no material: raw/llm-inference/aio-proxy-technical-specification-2.md
- Disposition: No material

## [2026-08-30] ingest | Inferon Product Roadmap (Vertical Slices)
- Disposition: New; Update
- Raw: raw/llm-inference/inferon-vertical-slice-roadmap.md
- Updated: aio-proxy-overview.md; budget-constrained-routing.md; passive-lora-distillation.md

## [2026-08-30] ingest | Inferon Slice Engineering Specification
- Disposition: New; Update
- Raw: raw/llm-inference/inferon-slice-engineering-spec.md
- Updated: aio-proxy-overview.md; budget-constrained-routing.md; passive-lora-distillation.md; multi-lora-serving.md

## [2026-08-30] ingest | Inferon Complete End-to-End Implementation Specification
- Disposition: Update
- Raw: raw/llm-inference/inferon-complete-implementation-spec.md
- Updated: inferon-slice-engineering-spec.md; budget-constrained-routing.md; passive-lora-distillation.md; multi-lora-serving.md; aio-proxy-overview.md

## [2026-08-30] lint | 6 issues found, 6 resolved
- Fixed 5 broken internal links in inferon-slice-engineering-spec.md (pointed at nonexistent wiki article; replaced with plain text, source stays grounded via Raw field)
- Added missing Status: Disputed annotation (Redis counter variants) in inferon-slice-engineering-spec.md
- Reported 89 fidelity suspects (44 unique) — all verified verbatim in raw files via grep; fence-skipping checker false positives, 0 real mismatches
- 0 evidence errors, 0 unreferenced raw files, 0 orphan pages

## [2026-08-30] ingest | Inferon Project Direction
- Disposition: New; Update
- Raw: raw/llm-inference/2026-08-30-inferon-project-direction.md
- Updated: aio-proxy-overview.md; budget-constrained-routing.md; inferon-product-roadmap.md

## [2026-08-30] ingest | Inferon Decision: Budget Spend Counter
- Disposition: New; Update
- Raw: raw/llm-inference/2026-08-30-inferon-budget-counter-decision.md
- Updated: inferon-project-direction.md; budget-constrained-routing.md; inferon-slice-engineering-spec.md

## [2026-08-30] ingest | Inferon Decision: Toolchain (Rust + bash only)
- Disposition: New; Update
- Raw: raw/llm-inference/2026-08-30-inferon-toolchain-decision.md
- Updated: inferon-project-direction.md

## [2026-08-30] ingest | Inferon Decision: Toolchain Scope Clarification
- Disposition: Update
- Raw: raw/llm-inference/2026-08-30-inferon-toolchain-scope-clarification.md
- Updated: inferon-project-direction.md

## [2026-10-11] ingest | Local LLM Hosting & the Edge Connector
- Disposition: New
- Raw: raw/llm-inference/2026-10-11-local-llm-hosting-conversation.md
- Created: local-llm-hosting-and-edge-connector.md

## [2026-10-11] ingest | Customer-Hosted Connectivity Decision (A + C)
- Disposition: Update
- Raw: raw/llm-inference/2026-10-11-customer-hosted-connectivity-decision.md
- Updated: customer-hosted-llms.md (renamed from local-llm-hosting-and-edge-connector.md; B deferred for latency)

## [2026-10-30] ingest | Competitive Positioning Brief: the Defensible Edge
- Disposition: New
- Raw: raw/llm-inference/2026-10-30-competitive-positioning.md
- Created: inferon-differentiation-gaps.md (claim vs measured state; 16 gap items)
- Updated: BACKLOG.md (product goal + ITEM-085..100)

## [2026-11-05] ingest | Inferon Licence Decision: AGPL-3.0-only with a CLA
- Disposition: New
- Raw: raw/llm-inference/2026-11-05-inferon-licence-direction.md
- Created: inferon-licence-decision.md

## [2026-12-26] ingest | LLMOps / AI Infrastructure Engineer role
- Disposition: New
- Source: role description quoted from a Gemini conversation (Kane Mar)
- Created: inferon-llmops-persona.md (job clause -> shipped feature map; 3 gaps captured)

## [2026-12-29] ingest | Cost optimization as a service, performance-priced
- Disposition: New
- Source: Gemini conversation quoted by Kane Mar (AI Cost & Architecture Optimization, performance pricing)
- Created: inferon-savings-based-pricing.md
- Captured gaps: ITEM-159 (period savings statement + frozen baseline), ITEM-160 (agent-loop / repeated-call waste detector)

## [2026-12-29] ingest | PO feedback: the dashboard is a page of numbers
- Disposition: New
- Source: PO feedback after reviewing the live dashboard and reports
- Created: inferon-decision-first-dashboard.md (decision-first principle, per-user report map, one-page Overview structure)
- Captured gap: ITEM-161 (Overview as the one-page decision summary)
