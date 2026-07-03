# Forward database migrations

Place **incremental** DDL here as you evolve the schema toward a production-ready design (cleanup, renames, new tables, indexes, constraints).

Suggested workflow:

1. Author `NNN_short_description.sql` (or use Alembic/Flyway/Sqitch revisions in this directory per team standard).
2. Test against a copy of production-like data.
3. Update [../MIGRATION_PLAN.md](../MIGRATION_PLAN.md) §4 and §8 with a one-line summary.
4. Update BFF data access code in the same change window as the migration.

This directory is intentionally empty until the first forward migration is added.
