"""Add lending context and notes to book loans.

A loan record on its own cannot answer "which class was this child in when the
book went out?" once they are promoted, so the class and academic year are
stamped onto the loan at lending time. We also record who handed the book over
and who received it back, which the paper register always showed.

Revision ID: 0008_loan_context
Revises: 0007_payment_notes
Create Date: 2026-09-22
"""
import sqlalchemy as sa
from alembic import op


revision = "0008_loan_context"
down_revision = "0007_payment_notes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("book_loans", sa.Column("classroom_id", sa.Integer(), nullable=True))
    op.add_column("book_loans", sa.Column("academic_year", sa.String(), nullable=True))
    op.add_column("book_loans", sa.Column("lent_by_id", sa.Integer(), nullable=True))
    op.add_column("book_loans", sa.Column("received_by_id", sa.Integer(), nullable=True))
    op.add_column("book_loans", sa.Column("note", sa.Text(), nullable=True))

    op.create_foreign_key(
        "fk_book_loans_classroom", "book_loans", "classrooms",
        ["classroom_id"], ["id"],
    )
    op.create_foreign_key(
        "fk_book_loans_lent_by", "book_loans", "users", ["lent_by_id"], ["id"],
    )
    op.create_foreign_key(
        "fk_book_loans_received_by", "book_loans", "users",
        ["received_by_id"], ["id"],
    )
    # History screens filter by student and by year, so index both.
    op.create_index("ix_book_loans_student_id", "book_loans", ["student_id"])
    op.create_index("ix_book_loans_academic_year", "book_loans", ["academic_year"])


def downgrade() -> None:
    op.drop_index("ix_book_loans_academic_year", table_name="book_loans")
    op.drop_index("ix_book_loans_student_id", table_name="book_loans")
    op.drop_constraint("fk_book_loans_received_by", "book_loans", type_="foreignkey")
    op.drop_constraint("fk_book_loans_lent_by", "book_loans", type_="foreignkey")
    op.drop_constraint("fk_book_loans_classroom", "book_loans", type_="foreignkey")
    op.drop_column("book_loans", "note")
    op.drop_column("book_loans", "received_by_id")
    op.drop_column("book_loans", "lent_by_id")
    op.drop_column("book_loans", "academic_year")
    op.drop_column("book_loans", "classroom_id")
