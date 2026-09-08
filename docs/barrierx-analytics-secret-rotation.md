# BarrierX Analytics — ingest secret rotation runbook

Rotate AgentX’s product ingest key (`BARRIERX_ANALYTICS_INGEST_SECRET`) when it may be leaked, on a scheduled cadence, or when BarrierX issues a new key for the AgentX product.

**Scope:** AgentX server env only. The browser never holds this secret (frontend uses a public dummy + `/api/ingest` proxy).

---

## Prerequisites

| Need | Notes |
| --- | --- |
| BarrierX analytics access | Dashboard → **Ingest keys** (or ask analytics maintainers) |
| AgentX deploy access | Ability to update secrets / env and restart the backend |
| Current values | `BARRIERX_ANALYTICS_URL`, current `BARRIERX_ANALYTICS_INGEST_SECRET` |

Do **not** paste the new `bx_ing_live_…` value into git, Slack, tickets, or this repo. Use a password manager / secret store.

---

## Rotation steps

### 1. Create the new key (BarrierX)

1. Open the BarrierX analytics dashboard → **Ingest keys**.
2. Create a new key for product **AgentX** (name e.g. `AgentX <YYYY-MM-DD>`).
3. Copy the plaintext `bx_ing_live_…` value **once**. Store it in the team secret manager.
4. Leave the **old** key active until AgentX is cut over (avoids a gap).

CLI equivalent (on the BarrierX analytics repo, if you operate that stack):

```bash
pnpm ingest-key:create -- --name "AgentX <date>" --product agentx
```

### 2. Update AgentX env

Set (or replace) in the AgentX host / secret manager:

```bash
BARRIERX_ANALYTICS_ENABLED=true
BARRIERX_ANALYTICS_URL=https://analytics.barrierx.ai   # no trailing slash
BARRIERX_ANALYTICS_INGEST_SECRET=bx_ing_live_…         # new value only
```

Keep `BARRIERX_ANALYTICS_ENABLED=true` unless you are intentionally rolling back (see Phase 3.6).

### 3. Restart AgentX backend

Restart so `config.barrierxAnalytics.ingestSecret` reloads (env is read at process start).

Confirm the process is healthy (`GET /api/health` or your usual check).

### 4. Smoke-test the new secret

From the AgentX `backend/` directory (with the new env loaded):

```bash
npx tsx src/scripts/smokeTestAnalytics.ts
```

Expect exit code `0` and HTTP **202** from BarrierX ingest.

Or curl:

```bash
curl -sS -X POST "$BARRIERX_ANALYTICS_URL/api/ingest" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $BARRIERX_ANALYTICS_INGEST_SECRET" \
  -d '{
    "events": [{
      "type": "api",
      "request_path": "/api/smoke-test",
      "http_method": "GET",
      "client_ip": "127.0.0.1",
      "status_code": 200,
      "duration_ms": 1,
      "timestamp": "2026-08-17T08:00:00.000Z",
      "tenant_id": "agentx",
      "meta": { "product": "agentx" }
    }]
  }'
```

Expect: `{"accepted":1}` (HTTP 202).

### 5. Confirm in the dashboard

Within a few minutes, check BarrierX analytics:

- **Logs → API** — smoke / live AgentX events
- Filter by product / tenant as needed (`agentx`)

Also exercise one authenticated frontend action and confirm **Front-end** / **Logs** still receive proxied events (proxy uses the same server secret).

### 6. Revoke the old key (BarrierX)

Only after smoke + live traffic look healthy:

1. Dashboard → **Ingest keys** → **Revoke** the previous AgentX key.
2. Confirm AgentX does **not** start logging `[barrierx-analytics] ingest failed` / `ALERT` (see monitoring below).
3. Remove the old plaintext from any local shells / temp files.

Revoking AgentX’s key does **not** affect other products (e.g. sales-web) that use their own keys.

---

## Rollback (if the new key fails)

1. Put the **previous** `BARRIERX_ANALYTICS_INGEST_SECRET` back in AgentX env (from secret manager).
2. Restart the backend.
3. Re-run `npx tsx src/scripts/smokeTestAnalytics.ts`.
4. Do **not** revoke the old key until the new one is proven.

Emergency full disable (stops all emission; does not fix a bad secret):

```bash
BARRIERX_ANALYTICS_ENABLED=false
```

Then restart. See rollback verification tests / Phase 3.6.

---

## Monitoring during / after rotation

AgentX counts failed ingest POSTs in `barrierxAnalyticsClient`:

- Each failure → `console.warn` (`[barrierx-analytics] ingest failed …`)
- Consecutive failures ≥ `BARRIERX_ANALYTICS_FAILURE_ALERT_THRESHOLD` (default **5**) → `console.error` with **`ALERT`**

After rotation, watch backend logs for `ALERT` / `401` (wrong or revoked secret). A spike of consecutive failures usually means the env still has the old value, the process was not restarted, or the new key was revoked too early.

---

## Checklist

- [ ] New AgentX ingest key created; plaintext stored only in secret manager
- [ ] `BARRIERX_ANALYTICS_INGEST_SECRET` updated in AgentX env
- [ ] Backend restarted
- [ ] Smoke test returns 202 / exit 0
- [ ] Dashboard shows AgentX events (Logs / API; frontend if applicable)
- [ ] Old key revoked in BarrierX
- [ ] No sustained ingest `ALERT`s in AgentX logs
- [ ] Old plaintext wiped from local scratch

---

## Related

- Product integration guide: `PRODUCT_INTEGRATION.md` (repo root)
- Smoke script: `backend/src/scripts/smokeTestAnalytics.ts`
- Env template: `backend/.env.example`
- Failure alerts: `BARRIERX_ANALYTICS_FAILURE_ALERT_THRESHOLD`
