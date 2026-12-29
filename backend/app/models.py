from datetime import date, datetime
from decimal import Decimal
from sqlalchemy import Boolean, Date, DateTime, Enum as SAEnum, ForeignKey, Integer, JSON, Numeric, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.domain import Currency, ExpenseSource, ImportLineKind


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    display_name: Mapped[str] = mapped_column(String(120))
    google_sub: Mapped[str | None] = mapped_column(String(255), unique=True, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    memberships: Mapped[list["Membership"]] = relationship(back_populates="user")


class HomeGroup(Base):
    __tablename__ = "home_groups"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    memberships: Mapped[list["Membership"]] = relationship(back_populates="home_group")
    categories: Mapped[list["Category"]] = relationship(back_populates="home_group")


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (UniqueConstraint("user_id", "home_group_id", name="uq_membership_user_home"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"))
    role: Mapped[str] = mapped_column(String(40), default="member")

    user: Mapped[User] = relationship(back_populates="memberships")
    home_group: Mapped[HomeGroup] = relationship(back_populates="memberships")


class MercadoPagoIntegration(Base):
    __tablename__ = "mercadopago_integrations"
    __table_args__ = (UniqueConstraint("home_group_id", "user_id", name="uq_mp_integration_home_user"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    mp_user_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    mp_nickname: Mapped[str | None] = mapped_column(String(160), nullable=True)
    mp_site_id: Mapped[str | None] = mapped_column(String(20), nullable=True)
    access_token: Mapped[str] = mapped_column(Text)
    fund_role: Mapped[str] = mapped_column(String(24), default="personal")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    last_sync_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_sync_status: Mapped[str | None] = mapped_column(String(40), nullable=True)
    last_sync_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_report_file_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    last_sync_started_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_sync_completed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_sync_begin_date: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_sync_end_date: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_sync_imported: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_sync_ignored: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_sync_duplicates: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class MercadoPagoFundPeriod(Base):
    __tablename__ = "mercadopago_fund_periods"
    __table_args__ = (UniqueConstraint("integration_id", "start_date", name="uq_mp_fund_period_start"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    integration_id: Mapped[int] = mapped_column(ForeignKey("mercadopago_integrations.id"), index=True)
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)


class Category(Base):
    __tablename__ = "categories"
    __table_args__ = (UniqueConstraint("home_group_id", "name", name="uq_category_home_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"))
    name: Mapped[str] = mapped_column(String(80))
    color: Mapped[str] = mapped_column(String(24), default="#38bdf8")
    icon: Mapped[str] = mapped_column(String(40), default="tag")
    is_system: Mapped[bool] = mapped_column(Boolean, default=False)

    home_group: Mapped[HomeGroup] = relationship(back_populates="categories")


class Subcategory(Base):
    __tablename__ = "subcategories"
    __table_args__ = (UniqueConstraint("category_id", "name", name="uq_subcategory_category_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    category_id: Mapped[int] = mapped_column(ForeignKey("categories.id"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    is_system: Mapped[bool] = mapped_column(Boolean, default=False)


class Merchant(Base):
    __tablename__ = "merchants"
    __table_args__ = (UniqueConstraint("home_group_id", "normalized_name", name="uq_merchant_home_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"))
    display_name: Mapped[str] = mapped_column(String(160))
    normalized_name: Mapped[str] = mapped_column(String(160))
    category_id: Mapped[int | None] = mapped_column(ForeignKey("categories.id"), nullable=True)
    subcategory_id: Mapped[int | None] = mapped_column(ForeignKey("subcategories.id"), nullable=True)
    is_recurring: Mapped[bool] = mapped_column(Boolean, default=False)
    has_shared_override: Mapped[bool] = mapped_column(Boolean, default=False)
    is_shared: Mapped[bool] = mapped_column(Boolean, default=False)


class MercadoPagoMerchantRule(Base):
    __tablename__ = "mercadopago_merchant_rules"
    __table_args__ = (UniqueConstraint("home_group_id", "merchant_key", name="uq_mp_merchant_rule_home_key"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    merchant_key: Mapped[str] = mapped_column(String(120))
    collector_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    store_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    learned_description: Mapped[str | None] = mapped_column(String(240), nullable=True)
    has_category_override: Mapped[bool] = mapped_column(Boolean, default=False)
    category_id: Mapped[int | None] = mapped_column(ForeignKey("categories.id"), nullable=True)
    subcategory_id: Mapped[int | None] = mapped_column(ForeignKey("subcategories.id"), nullable=True)
    is_recurring: Mapped[bool] = mapped_column(Boolean, default=False)
    has_shared_override: Mapped[bool] = mapped_column(Boolean, default=False)
    is_shared: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class Expense(Base):
    __tablename__ = "expenses"

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    date: Mapped[date] = mapped_column(Date, index=True)
    description: Mapped[str] = mapped_column(String(240))
    category_id: Mapped[int | None] = mapped_column(ForeignKey("categories.id"), nullable=True)
    subcategory_id: Mapped[int | None] = mapped_column(ForeignKey("subcategories.id"), nullable=True)
    paid_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    uploaded_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    source: Mapped[ExpenseSource] = mapped_column(SAEnum(ExpenseSource), default=ExpenseSource.manual)
    currency: Mapped[Currency] = mapped_column(SAEnum(Currency), default=Currency.ARS)
    original_amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    amount_ars: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    import_line_id: Mapped[int | None] = mapped_column(ForeignKey("import_lines.id"), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_recurring: Mapped[bool] = mapped_column(Boolean, default=False)
    is_shared: Mapped[bool] = mapped_column(Boolean, default=False)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    import_line: Mapped["ImportLine | None"] = relationship(lazy="joined")

    @property
    def card_network(self) -> str | None:
        if self.source == ExpenseSource.import_pdf and self.import_line:
            return self.import_line.batch.card_network
        return None


class Earning(Base):
    __tablename__ = "earnings"

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    date: Mapped[date] = mapped_column(Date, index=True)
    description: Mapped[str] = mapped_column(String(240))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    uploaded_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    currency: Mapped[Currency] = mapped_column(SAEnum(Currency), default=Currency.ARS)
    original_amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    amount_ars: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    import_line_id: Mapped[int | None] = mapped_column(ForeignKey("import_lines.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class ImportBatch(Base):
    __tablename__ = "import_batches"

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    uploaded_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    filename: Mapped[str] = mapped_column(String(255))
    source_type: Mapped[str] = mapped_column(String(80), default="bbva_visa_pdf")
    statement_account: Mapped[str | None] = mapped_column(String(80), nullable=True)
    period_label: Mapped[str | None] = mapped_column(String(80), nullable=True)
    statement_period: Mapped[str | None] = mapped_column(String(7), nullable=True)
    card_network: Mapped[str | None] = mapped_column(String(40), nullable=True)
    owner_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    fx_rate_ars_per_usd: Mapped[Decimal | None] = mapped_column(Numeric(14, 4), nullable=True)
    status: Mapped[str] = mapped_column(String(40), default="parsed")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class ImportLine(Base):
    __tablename__ = "import_lines"
    __table_args__ = (UniqueConstraint("home_group_id", "fingerprint", name="uq_import_line_fingerprint"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    import_batch_id: Mapped[int] = mapped_column(ForeignKey("import_batches.id"))
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    date: Mapped[date] = mapped_column(Date)
    description: Mapped[str] = mapped_column(String(240))
    cardholder_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    coupon: Mapped[str | None] = mapped_column(String(60), nullable=True)
    kind: Mapped[ImportLineKind] = mapped_column(SAEnum(ImportLineKind))
    currency: Mapped[Currency] = mapped_column(SAEnum(Currency))
    original_amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    suggested_category_id: Mapped[int | None] = mapped_column(ForeignKey("categories.id"), nullable=True)
    suggested_subcategory_id: Mapped[int | None] = mapped_column(ForeignKey("subcategories.id"), nullable=True)
    suggested_recurring: Mapped[bool] = mapped_column(Boolean, default=False)
    suggested_shared: Mapped[bool] = mapped_column(Boolean, default=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(40), default="pending")
    fingerprint: Mapped[str] = mapped_column(String(128))
    raw_text: Mapped[str] = mapped_column(Text)
    mercadopago_merchant_key: Mapped[str | None] = mapped_column(String(120), nullable=True)
    mercadopago_collector_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    mercadopago_store_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    mercadopago_origin_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    batch: Mapped["ImportBatch"] = relationship(lazy="joined")


class CashWalletEntry(Base):
    __tablename__ = "cash_wallet_entries"

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    date: Mapped[date] = mapped_column(Date)
    description: Mapped[str] = mapped_column(String(240))
    currency: Mapped[Currency] = mapped_column(SAEnum(Currency), default=Currency.ARS)
    amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    expense_id: Mapped[int | None] = mapped_column(ForeignKey("expenses.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class FxRate(Base):
    __tablename__ = "fx_rates"
    __table_args__ = (UniqueConstraint("date", "source", "from_currency", "to_currency", name="uq_fx_rate"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    date: Mapped[date] = mapped_column(Date, index=True)
    source: Mapped[str] = mapped_column(String(80), default="blue_average")
    from_currency: Mapped[Currency] = mapped_column(SAEnum(Currency), default=Currency.USD)
    to_currency: Mapped[Currency] = mapped_column(SAEnum(Currency), default=Currency.ARS)
    rate: Mapped[Decimal] = mapped_column(Numeric(14, 4))


class RecurringRule(Base):
    __tablename__ = "recurring_rules"

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    description_pattern: Mapped[str] = mapped_column(String(160))
    category_id: Mapped[int | None] = mapped_column(ForeignKey("categories.id"), nullable=True)
    currency: Mapped[Currency] = mapped_column(SAEnum(Currency), default=Currency.ARS)
    expected_amount: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    cadence: Mapped[str] = mapped_column(String(40), default="monthly")
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    actor_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    action: Mapped[str] = mapped_column(String(80), index=True)
    entity_type: Mapped[str] = mapped_column(String(80))
    entity_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    description: Mapped[str] = mapped_column(String(240))
    currency: Mapped[Currency | None] = mapped_column(SAEnum(Currency), nullable=True)
    amount: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, index=True)


class FundMonthConfig(Base):
    __tablename__ = "fund_month_configs"
    __table_args__ = (UniqueConstraint("home_group_id", "period", name="uq_fund_config_home_period"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    period: Mapped[str] = mapped_column(String(7), index=True)
    monthly_amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    created_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class FundMonthShare(Base):
    __tablename__ = "fund_month_shares"
    __table_args__ = (UniqueConstraint("config_id", "user_id", name="uq_fund_share_config_user"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    config_id: Mapped[int] = mapped_column(ForeignKey("fund_month_configs.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    percentage: Mapped[Decimal] = mapped_column(Numeric(7, 4))


class FundOpeningBalance(Base):
    __tablename__ = "fund_opening_balances"
    __table_args__ = (UniqueConstraint("home_group_id", name="uq_fund_opening_home"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    start_date: Mapped[date] = mapped_column(Date)
    amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    created_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class FundMonthClosure(Base):
    __tablename__ = "fund_month_closures"
    __table_args__ = (UniqueConstraint("home_group_id", "period", name="uq_fund_closure_home_period"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    period: Mapped[str] = mapped_column(String(7), index=True)
    status: Mapped[str] = mapped_column(String(32), default="abierto")
    snapshot: Mapped[dict] = mapped_column(JSON)
    input_hash: Mapped[str] = mapped_column(String(64))
    agreed_closing_balance: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    created_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class FundClosureApproval(Base):
    __tablename__ = "fund_closure_approvals"
    __table_args__ = (UniqueConstraint("closure_id", "user_id", name="uq_fund_approval_closure_user"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    closure_id: Mapped[int] = mapped_column(ForeignKey("fund_month_closures.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    approved_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class FundManualMovement(Base):
    __tablename__ = "fund_manual_movements"

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    date: Mapped[date] = mapped_column(Date, index=True)
    from_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    to_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    note: Mapped[str | None] = mapped_column(String(240), nullable=True)
    created_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class FundMpAssignment(Base):
    __tablename__ = "fund_mp_assignments"
    __table_args__ = (UniqueConstraint("earning_id", name="uq_fund_mp_assignment_earning"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    earning_id: Mapped[int] = mapped_column(ForeignKey("earnings.id"), index=True)
    integration_id: Mapped[int] = mapped_column(ForeignKey("mercadopago_integrations.id"), index=True)
    contributor_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    classification: Mapped[str] = mapped_column(String(32), default="pending")
    stable_origin_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    updated_by_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class FundMpOriginRule(Base):
    __tablename__ = "fund_mp_origin_rules"
    __table_args__ = (UniqueConstraint("integration_id", "stable_origin_id", name="uq_fund_mp_origin_rule"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    integration_id: Mapped[int] = mapped_column(ForeignKey("mercadopago_integrations.id"), index=True)
    stable_origin_id: Mapped[str] = mapped_column(String(120))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class ReceiptImport(Base):
    __tablename__ = "receipt_imports"

    id: Mapped[int] = mapped_column(primary_key=True)
    home_group_id: Mapped[int] = mapped_column(ForeignKey("home_groups.id"), index=True)
    uploaded_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    expense_id: Mapped[int | None] = mapped_column(ForeignKey("expenses.id"), nullable=True)
    category_id: Mapped[int | None] = mapped_column(ForeignKey("categories.id"), nullable=True)
    filename: Mapped[str] = mapped_column(String(255))
    status: Mapped[str] = mapped_column(String(40), default="uploaded")
    raw_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class ReceiptItem(Base):
    __tablename__ = "receipt_items"

    id: Mapped[int] = mapped_column(primary_key=True)
    receipt_import_id: Mapped[int] = mapped_column(ForeignKey("receipt_imports.id"), index=True)
    description: Mapped[str] = mapped_column(String(240))
    subcategory_id: Mapped[int | None] = mapped_column(ForeignKey("subcategories.id"), nullable=True)
    suggested_subcategory_name: Mapped[str | None] = mapped_column(String(80), nullable=True)
    quantity: Mapped[Decimal | None] = mapped_column(Numeric(14, 3), nullable=True)
    unit_price: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    total_amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    status: Mapped[str] = mapped_column(String(40), default="accepted")
