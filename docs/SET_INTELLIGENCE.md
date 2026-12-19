# SET Intelligence

Open **Home → SET Intelligence** to search. Try a phrase such as “safety training” and compare numbered passages. On iPhone open **Home → SET Intelligence** or use **Search all workspace knowledge** from the Library. The page title filter stays available. **Ask** answers from shared knowledge with numbered citations. **Search** shows matching passages, ranking reasons and revision feedback. **Review** lists items that may need maintenance. **Index** shows progress and, for owners, usage and model settings. Pull down to refresh. See [pairing permissions](SET_CONNECT.md#pair-an-iphone) for trusted phones. Search requires a connection. The demo and legacy phone fixture do not call the engine.

## What is searchable

| Source | Retrieval and access |
| --- | --- |
| Current workspace pages | Approved title and text for managed procedures, saved text for other pages. Templates and trash are excluded. Inbound links contribute to ranking. |
| Notebooks | Titles, descriptions and ready chunks. Scoped notebook searches stay inside the selected notebook. |
| Databases and training | Database names, stored row cells and path descriptions. Search results do not establish completion or the edition assigned to a learner. |
| Attachments | Committed file metadata. Indexed segments include available page numbers or timestamps. Run the media indexer first for OCR and transcripts. |
| Account-linked memory | Existing account access plus the link's agent opt-in. Excluded from the shared vector index. |
| Restricted collections | Web searches use the viewer's grants. MCP requires both the sponsor's and the current agent's access. Standard paired phones, general chat and Copilot omit restricted notes. Full Intelligence enables the viewer’s authorized restricted notes in Search. Ask stays scoped to shared sources. |

Imports become searchable after the connector writes into a supported source. External drives, raw media bytes, private drafts, account messages, provider secrets and arbitrary application tables are outside this index. Access to a connected client allows that client to retain results. Changing roles cannot erase previously delivered copies.

### Verify a procedure

Check the full rule, including exceptions, with `read_page`. Cite the returned approved edition and `releaseId` when available. A superseded source is historical. When active instructions conflict, withhold the disputed step and direct a manager to **Learning Paths → Alignment overview**. Its agent check tests the shared page reader by title and ID. To test ranking or a particular grant, use an authorized query with known expected sources. See [agent and API workflows](WORKSPACE_ACTIONS.md#approved-procedures).

## Models and storage

Plain PostgreSQL works. The Docker PostgreSQL image also supports pgvector. The migration selects the available cosine implementation. Shared search combines literal matches, English full-text ranks, title and phrase matches, optional semantic similarity, revision reviews, inbound links, recency and feedback. A bounded shortlist is reranked. This is an exact scan with a shortlist, so benchmark large libraries before deployment.

On self-hosted Docker, choose **Enable SET Local** during onboarding or in **Settings → Intelligence**. The image bundles the CPU versions of all-MiniLM-L6-v2 and ms-marco-MiniLM-L-6-v2. The image build downloads pinned model files and checks their SHA-256 digests. See intelligence-local/NOTICE and LICENSE. The inference container has no public port and runs on an internal Docker network. It has a 1 GiB memory limit. On smaller CPU allocations onboarding recommends embeddings alone. The bundled models target English. There is no bundled text generator.

Local-only mode constrains Intelligence search, reranking, scoped retrieval and the Ask API to bundled inference and source quotations. It skips bound RAGFlow retrieval. Other chat, Copilot, transcription, import and integration settings still apply. An external agent receives the evidence that it requests.

To mix providers, register them under **Settings → AI Providers**, then open **Settings → Intelligence** and turn off the bundled-only checkbox. Pick each model independently. Use **Find installed Ollama and LM Studio models** for local discovery. Selecting a discovered model creates a workspace provider without replacing default chat. Choose **Test models** for synthetic probes, then **Save and index**. The provider for each role sees the shared data required by that role. Pricing is optional. The token estimate uses four characters per token and a 25% allowance for overlapping text. It excludes chat and reranking fees. A managed deployment can expose its existing SET Cloud provider and set GATEWAY_EMBED_MODEL to a supported model in its gateway pricing configuration. Managed usage requires an active gateway and credits.

The provider must accept POST /embeddings under its configured base URL, returning one embedding per input in data. Optional POST /rerank receives model, query, documents and top_n. It must return results with index and relevance_score for each passage. Use a trusted endpoint reachable by the SET server. Configure the URL at the provider's API root, including /v1 if needed. When a model is unavailable, shared retrieval can still show lexical results.

The worker checks every 15 seconds for changed shared records, up to 12 per workspace per pass. It uses overlapping text windows and batches of up to 16. Each cache lookup checks the current source revision and provider fingerprint. Changing the provider, base URL or embedding model requires the owner to enable indexing again. Disabling deletes shared vectors, leaving source content intact. When indexing is enabled, the worker also refreshes vectors for ready notebook passages.

RAGFlow stays optional. It needs RAGFLOW_URL, RAGFLOW_API_KEY and a bound notebook dataset. Scoped searches use that dataset when available. Workspace-wide search reads locally ingested chunks. It does not import or synchronize an external dataset automatically.

## Versioned API

The OpenAPI contract is at `/api/v1/openapi.json`. Use a SET bearer session or exchange it at `POST /api/v1/spaces/{spaceId}/grants` with `{"scopes":["intelligence:read","intelligence:ask"]}` for a short-lived grant. Grant only the scopes a client needs. Keep tokens server-side.

| Operation | Scope | Output |
| --- | --- | --- |
| GET /api/v1/spaces/{spaceId}/intelligence | intelligence:read | Status, progress, current models, ETA, pending cost and stale records |
| POST /api/v1/spaces/{spaceId}/intelligence/ask | intelligence:ask | Answer, mode, supporting passages, conflict flags, confidence, index status and latency |

```sh
curl -fsS "$SET_URL/api/v1/spaces/$SPACE_ID/intelligence/ask" \
  -H "Authorization: Bearer $SET_TOKEN" -H "Content-Type: application/json" \
  --data '{"query":"What is the safety training deadline?","limit":8}'
```

Responses include `answer`, `sources[]`, `confidencePercentage`, `confidenceBasis`, `indexingPercentage`, `index`, `flags`, `semantic`, `reranked`, `degraded` and `latencyMs`. Each source carries a marker, source and parent identifiers, revision, excerpt, location, ranking reasons, score and verification status. Source scores are ranking signals. Use the numbered markers to resolve inline citations. Ask covers shared records only. Generated text falls back to a direct excerpt if the chat model fails or returns missing or invalid citation numbers. Conflicting answers quote both passages. No evidence returns insufficient mode.

Indexing percentage is the fraction of eligible records with vectors for the current revision and model, rounded down. Empty indexes report zero. The confidence percentage is a heuristic for evidence strength. It assigns up to 55 points for query coverage or vector similarity, 20 for owner verification, 15 for multiple relevant sources and 10 for freshness. Conflicts cap it at 25, limited evidence at 45 and moderate evidence at 80. Neither measure guarantees factual correctness.

Workspace sessions can also call `/api/spaces/{spaceId}/intelligence`. GET returns state and owner metrics. POST searches eligible content. GET /maintenance lists findings. POST /review records feedback. Owners can use GET /models, POST /test and POST /configure. Send `{"preset":"local"}` for bundled setup. For separate roles, supply embedding, reranking and chat selectors with provider UUID and model ID, localOnly and optional pricePerMillion. Use null for optional roles. POST /settings with `{"enabled":false}` clears shared vectors.

## Clients and review

Connect an MCP client to the server's /api/mcp endpoint through the existing OAuth flow. Grant mcp:read and refresh the client's tool list. Use separate connections for Hermes and Codex to manage grants independently.

- Use `intelligence_status` for progress and `ask_intelligence` for the shared answer contract.
- Use `search_intelligence` with `{"query":"safety training","limit":8}`. Cite the source name, passage number and locator, and flag disagreements.
- Use `review_knowledge` with `{}` to list shared page maintenance candidates. Pass `{"query":{"offset":50}}` for the next batch.
- Use `recall_memory` for exact page rechecks and `search_knowledge` for scoped notebooks. Clients that subscribe to set://knowledge should repeat their authorized search after invalidation.
- Use `propose_page_merge` with write access to submit a reviewed draft. An owner approves it through Activity. Findings never delete or merge pages automatically.

Review labels belong to a content fingerprint. Members can rate relevance. Owners can verify or supersede a specific version. Editing its title or body stops that label applying to changed content. Identical restored text can match an earlier fingerprint. These labels are editorial signals and provide no certification.

Evidence labels describe the retrieved excerpts. Strong evidence requires a recent owner-verified hit, good keyword coverage and multiple distinct relevant sources. Similar passages with different quantities or opposite policy language can trigger a conflict. Comparisons are English heuristics and can miss issues or flag compatible statements. Inspect originals before acting. No probability of truth is implied.

## Evaluation

The owner panel shows 30 days of shared search counts, empty results, conflict flags, reranked searches and mean latency. It omits searches returning private candidates. The metrics table stores counts and timings without raw queries.

For a labeled evaluation, build the server and run `node evaluate-intelligence.mjs cases.json` from server/. Keep private evaluations outside the repository. Each case uses ids for relevant and retrieved sources in ranked order. Provide actual cost only when available.

```json
[{
  "relevant":["policy"], "retrieved":["policy","draft"],
  "citations":[{"source":"policy","supportsClaim":true}],
  "claims":["supported","unreviewed"], "latencyMs":120, "costUsd":0.002
}]
```

The report computes hit rate, reciprocal rank, source recall, citation accuracy, reviewed claim support and unsupported-claim rate, p95 latency and mean reported cost. Missing labels and prices stay unknown. These numbers require human review and representative queries.

For development only, server/intelligence-smoke.mjs writes synthetic users, pages and test connections. Run after building and migrating in a disposable isolated PostgreSQL environment named inteltest, with SET_DISPOSABLE_TEST=1. The script checks its exact loopback database URL. Never use shared or production infrastructure.
