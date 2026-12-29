"""Keep the Mercado Pago fund role by effective period.

Revision ID: 0005_mp_fund_periods
Revises: 0004_expense_trash
"""

from alembic import op
import sqlalchemy as sa

revision = "0005_mp_fund_periods"
down_revision = "0004_expense_trash"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "mercadopago_fund_periods",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("integration_id", sa.Integer(), sa.ForeignKey("mercadopago_integrations.id"), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=True),
        sa.UniqueConstraint("integration_id", "start_date", name="uq_mp_fund_period_start"),
    )
    op.create_index("ix_mercadopago_fund_periods_integration_id", "mercadopago_fund_periods", ["integration_id"])
    op.execute("""
        INSERT INTO mercadopago_fund_periods (integration_id, start_date)
        SELECT id, DATE '1900-01-01' FROM mercadopago_integrations
        WHERE fund_role = 'fondo_comun'
    """)


def downgrade() -> None:
    op.drop_index("ix_mercadopago_fund_periods_integration_id", table_name="mercadopago_fund_periods")
    op.drop_table("mercadopago_fund_periods")
