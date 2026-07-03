# Schema reference

## `baseline_from_legacy_2026.sql`

- **Purpose:** One-file snapshot to create `jira_details`, `test_case`, and `test_execution_set` in line with what the legacy Python layer ([LegacyCode/shared/core/db.py](../../LegacyCode/shared/core/db.py)) expects today.
- **Origin:** Copied from `LegacyCode/scripts/CreateDB.sql` when this microservice layout was introduced.
- **Lifecycle:** When your team delivers a cleaner production schema, either replace this file’s *role* with a new baseline **or** keep it as historical reference only and make `db/migrations/` the sole path for new environments.

## Relationship to application code

The BFF (when implemented) must use SQL or ORM models that match **the migrations actually applied** in each environment—not necessarily the text of this baseline if you have already moved forward.

## Known legacy quirks (for implementers)

- `test_case` ↔ `test_execution_set` uses a **deferred** FK on `test_case.execution_uid`; bulk ingest must commit in an order compatible with that design (see legacy `ingest_snapshot`).
- Upserts assume unique constraints on `intent_hash` and `execution_uid` as created in the baseline script.
