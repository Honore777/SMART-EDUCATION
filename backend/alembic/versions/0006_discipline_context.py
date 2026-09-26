"""Add classroom_id and subject_id to discipline_incidents.

When a teacher reports an incident during a lesson, the class and subject
they were teaching are captured alongside the student.

Revision ID: 0006_discipline_context
Revises: 0005_school_logo
Create Date: 2026-09-19
"""
import sqlalchemy as sa
from alembic import op


revision = "0006_discipline_context"
down_revision = "0005_school_logo"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "discipline_incidents",
        sa.Column("classroom_id", sa.Integer(), sa.ForeignKey("classrooms.id"), nullable=True),
    )
    op.add_column(
        "discipline_incidents",
        sa.Column("subject_id", sa.Integer(), sa.ForeignKey("subjects.id"), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("discipline_incidents", "subject_id")
    op.drop_column("discipline_incidents", "classroom_id")
