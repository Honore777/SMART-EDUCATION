"""Merge duplicate assessment sittings and prevent new ones.

Mark entry fired one request per student in parallel, and each request's
find-or-create ran before any event row was committed — so one quiz could
spawn several sittings (the "4 marked / 1 marked / 1 marked" duplication).

This migration first re-points marks from every duplicate event onto the
oldest event of its group and deletes the extras, then adds two partial
unique indexes so the race can never produce a duplicate again:

- titled sittings are unique per (class, subject, type, term, year, title)
- untitled sittings are unique per (…, date) — an untitled day's marks merge

Revision ID: 0014_merge_duplicate_events
Revises: 0013_expiry_notice
Create Date: 2026-10-17
"""
import sqlalchemy as sa
from alembic import op


revision = "0014_merge_duplicate_events"
down_revision = "0013_expiry_notice"
branch_labels = None
depends_on = None


def _merge(partition_extra: str, where: str) -> None:
    """Re-point marks and delete duplicates for one partition shape."""
    op.execute(f"""
        WITH ranked AS (
            SELECT id,
                   first_value(id) OVER (
                       PARTITION BY tenant_id, classroom_id, subject_id,
                                    type, term, academic_year {partition_extra}
                       ORDER BY id
                   ) AS keep_id
            FROM assessment_events
            WHERE {where}
        )
        UPDATE assessments a
        SET event_id = ranked.keep_id
        FROM ranked
        WHERE a.event_id = ranked.id AND ranked.id <> ranked.keep_id
    """)
    op.execute(f"""
        WITH ranked AS (
            SELECT id,
                   first_value(id) OVER (
                       PARTITION BY tenant_id, classroom_id, subject_id,
                                    type, term, academic_year {partition_extra}
                       ORDER BY id
                   ) AS keep_id
            FROM assessment_events
            WHERE {where}
        )
        DELETE FROM assessment_events e
        USING ranked
        WHERE e.id = ranked.id AND e.id <> ranked.keep_id
    """)


def upgrade() -> None:
    # Oldest sitting in each identical group wins; later duplicates fold in.
    _merge(", title", "title IS NOT NULL")
    _merge(", date", "title IS NULL")

    op.create_index(
        "uq_event_titled",
        "assessment_events",
        ["tenant_id", "classroom_id", "subject_id", "type",
         "term", "academic_year", "title"],
        unique=True,
        postgresql_where=sa.text("title IS NOT NULL"),
    )
    op.create_index(
        "uq_event_untitled",
        "assessment_events",
        ["tenant_id", "classroom_id", "subject_id", "type",
         "term", "academic_year", "date"],
        unique=True,
        postgresql_where=sa.text("title IS NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_event_untitled", table_name="assessment_events")
    op.drop_index("uq_event_titled", table_name="assessment_events")
