# Database assets for QA-Agent-Backend

This folder is the **single home** for Postgres schema and migration artifacts for the BFF microservice. Legacy scripts under `LegacyCode/scripts/` are historical; new work lands here.

## Contents

| Path | Role |
|------|------|
| [schema/README.md](schema/README.md) | Explains baseline vs incremental migrations |
| [schema/baseline_from_legacy_2026.sql](schema/baseline_from_legacy_2026.sql) | Idempotent bootstrap snapshot (from legacy `CreateDB.sql`) until superseded |
| [migrations/README.md](migrations/README.md) | Where numbered forward migrations go before production |

## Applying the baseline (development)

From repo root (adjust connection flags for your environment):

```bash
psql "postgresql://USER:PASSWORD@HOST:PORT/DBNAME" -f QA-Agent-Backend/db/schema/baseline_from_legacy_2026.sql
```

**Production:** use your migration runner and **forward-only** migrations after the first deploy; do not rely on re-running the full baseline if you have drift—fix forward with `migrations/`.

## Conventions (suggested)

- Name migration files with ordering prefix: `001_description.sql`, `002_...`, or use your tool’s default.
- Each migration should be **idempotent** where practical, or strictly ordered and non-repeatable per your org standard.
- Document breaking changes (column renames, type changes) in [../MIGRATION_PLAN.md](../MIGRATION_PLAN.md) §8.
