import sys
import json
import unittest
from datetime import date
from decimal import Decimal
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app.database import Base
from app.domain import Currency, ExpenseSource, ImportLineKind
from app.models import (
    Earning,
    Expense,
    FundMonthClosure,
    FundMonthConfig,
    FundManualMovement,
    FundMonthShare,
    FundOpeningBalance,
    FundMpAssignment,
    FundMpOriginRule,
    HomeGroup,
    ImportBatch,
    ImportLine,
    Membership,
    MercadoPagoIntegration,
    MercadoPagoFundPeriod,
    User,
)
from app.api.fund import approve_month, close_month, update_mp_contribution
from app.api.mercadopago import update_fund_role
from app.api.dashboard import dashboard
from app.schemas import FundMpContributionUpdate, MercadoPagoFundRoleUpdate
from app.services.fund import calculate_fund_summary


class HouseholdFundTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite:///:memory:", future=True)
        Base.metadata.create_all(self.engine)
        self.db = Session(self.engine)
        self.mauro = User(email="mauro@example.test", display_name="Mauro")
        self.mica = User(email="mica@example.test", display_name="Mica")
        self.home = HomeGroup(name="Casa")
        self.db.add_all([self.mauro, self.mica, self.home])
        self.db.flush()
        self.db.add_all([
            Membership(user_id=self.mauro.id, home_group_id=self.home.id, role="owner"),
            Membership(user_id=self.mica.id, home_group_id=self.home.id, role="member"),
        ])
        config = FundMonthConfig(home_group_id=self.home.id, period="2026-06", monthly_amount=Decimal("4000000"), created_by_user_id=self.mauro.id)
        self.db.add(config)
        self.db.flush()
        self.db.add_all([
            FundMonthShare(config_id=config.id, user_id=self.mauro.id, percentage=Decimal("76")),
            FundMonthShare(config_id=config.id, user_id=self.mica.id, percentage=Decimal("24")),
            FundOpeningBalance(home_group_id=self.home.id, start_date=date(2026, 6, 1), amount=Decimal("0"), created_by_user_id=self.mauro.id),
        ])
        self.db.commit()

    def tearDown(self):
        self.db.close()
        self.engine.dispose()

    def _expense(self, amount: str, payer: User | None = None, **kwargs) -> Expense:
        expense = Expense(
            home_group_id=self.home.id,
            date=kwargs.pop("expense_date", date(2026, 6, 10)),
            description=kwargs.pop("description", "Gasto compartido"),
            paid_by_user_id=(payer or self.mauro).id,
            uploaded_by_user_id=(payer or self.mauro).id,
            source=kwargs.pop("source", ExpenseSource.manual),
            currency=Currency.ARS,
            original_amount=Decimal(amount),
            amount_ars=Decimal(amount),
            is_shared=kwargs.pop("is_shared", True),
            **kwargs,
        )
        self.db.add(expense)
        self.db.commit()
        return expense

    def test_mauro_3_5m_proposes_460k_reimbursement_and_500k_to_fund(self):
        self._expense("3500000")
        result = calculate_fund_summary(self.db, self.home.id, "2026-06")

        self.assertEqual(result["totals"]["shared_expenses"], "3500000.00")
        self.assertEqual([(row["from_name"], row["to_name"], row["amount"]) for row in result["plan"]], [
            ("Mica", "Mauro", "460000.00"),
            ("Mica", "Fondo común", "500000.00"),
        ])
        self.assertEqual(result["totals"]["agreed_balance"], "500000.00")

    def test_mauro_4m_only_proposes_reimbursement_without_inflating_fund(self):
        self._expense("4000000")
        result = calculate_fund_summary(self.db, self.home.id, "2026-06")

        self.assertEqual(len(result["plan"]), 1)
        self.assertEqual(result["plan"][0]["amount"], "960000.00")
        self.assertEqual(result["plan"][0]["to_name"], "Mauro")
        self.assertEqual(result["totals"]["agreed_balance"], "0.00")

    def test_each_approval_records_only_own_fund_transfers_once(self):
        closed = close_month(self.home.id, "2026-06", self.mauro, self.db)
        self.assertEqual(closed["status"], "pendiente_aprobacion")
        self.assertEqual(self.db.query(FundManualMovement).count(), 0)

        mauro_approved = approve_month(self.home.id, "2026-06", self.mauro, self.db)
        self.assertEqual(mauro_approved["status"], "pendiente_aprobacion")
        self.assertEqual(mauro_approved["totals"]["verified_balance"], "3040000.00")
        self.assertEqual(mauro_approved["totals"]["difference"], "-960000.00")
        self.assertEqual([(row["from_name"], row["amount"]) for row in mauro_approved["plan"]], [("Mica", "960000.00")])
        self.assertEqual(self.db.query(FundManualMovement).count(), 1)

        approve_month(self.home.id, "2026-06", self.mauro, self.db)
        self.assertEqual(self.db.query(FundManualMovement).count(), 1)
        mica_approved = approve_month(self.home.id, "2026-06", self.mica, self.db)
        self.assertEqual(mica_approved["status"], "cerrado")
        self.assertEqual(mica_approved["plan"], [])
        self.assertEqual(mica_approved["totals"]["agreed_balance"], "4000000.00")
        self.assertEqual(mica_approved["totals"]["verified_balance"], "4000000.00")
        self.assertEqual(mica_approved["totals"]["difference"], "0.00")
        self.assertEqual({movement.date for movement in self.db.query(FundManualMovement)}, {date(2026, 6, 30)})

    def test_approval_registers_reimbursement_to_person_and_remainder_to_fund(self):
        self._expense("3500000")
        close_month(self.home.id, "2026-06", self.mauro, self.db)
        approved = approve_month(self.home.id, "2026-06", self.mica, self.db)
        transfers = {(movement.to_user_id, Decimal(movement.amount)) for movement in self.db.query(FundManualMovement)}
        self.assertEqual(transfers, {(None, Decimal("500000")), (self.mauro.id, Decimal("460000"))})
        self.assertEqual(approved["plan"], [])
        self.assertEqual(approved["totals"]["agreed_balance"], "500000.00")
        self.assertEqual(approved["totals"]["verified_balance"], "500000.00")
        self.assertEqual(approved["totals"]["difference"], "0.00")

    def test_stale_plan_cannot_be_approved_or_registered(self):
        close_month(self.home.id, "2026-06", self.mauro, self.db)
        self._expense("1000")
        with self.assertRaises(HTTPException) as error:
            approve_month(self.home.id, "2026-06", self.mauro, self.db)
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(self.db.query(FundManualMovement).count(), 0)

    def test_config_is_inherited_and_excess_uses_the_same_percentages(self):
        self._expense("5000000", expense_date=date(2026, 7, 8))
        result = calculate_fund_summary(self.db, self.home.id, "2026-07")

        self.assertTrue(result["config"]["inherited"])
        self.assertEqual(result["totals"]["financing_base"], "5000000.00")
        mauro = next(item for item in result["positions"] if item["user_id"] == self.mauro.id)
        mica = next(item for item in result["positions"] if item["user_id"] == self.mica.id)
        self.assertEqual((mauro["base_quota"], mauro["extra_quota"], mauro["quota"]), ("3040000.00", "760000.00", "3800000.00"))
        self.assertEqual((mica["base_quota"], mica["extra_quota"], mica["quota"]), ("960000.00", "240000.00", "1200000.00"))
        self.assertIn("Los gastos superan el fondo configurado por ARS 1.000.000.", result["alerts"])

    def test_excess_breakdown_matches_percentages_and_total_with_cents(self):
        self._expense("4158223")
        result = calculate_fund_summary(self.db, self.home.id, "2026-06")
        mauro = next(item for item in result["positions"] if item["user_id"] == self.mauro.id)
        mica = next(item for item in result["positions"] if item["user_id"] == self.mica.id)

        self.assertEqual((mauro["base_quota"], mauro["extra_quota"], mauro["quota"]), ("3040000.00", "120249.48", "3160249.48"))
        self.assertEqual((mica["base_quota"], mica["extra_quota"], mica["quota"]), ("960000.00", "37973.52", "997973.52"))
        self.assertEqual(Decimal(mauro["extra_quota"]) + Decimal(mica["extra_quota"]), Decimal("158223.00"))

    def test_excess_zeroes_agreed_balance_without_rewriting_verified_balance(self):
        opening = self.db.query(FundOpeningBalance).filter_by(home_group_id=self.home.id).one()
        opening.amount = Decimal("3900000")
        self._expense("4100000")
        self.db.commit()

        result = calculate_fund_summary(self.db, self.home.id, "2026-06")
        self.assertEqual(result["totals"]["agreed_opening_balance"], "3900000.00")
        self.assertEqual(result["totals"]["agreed_balance"], "0.00")
        self.assertEqual(result["totals"]["verified_balance"], "3900000.00")

    def test_card_uses_statement_period_and_warns_on_fallback(self):
        batch = ImportBatch(home_group_id=self.home.id, uploaded_by_user_id=self.mauro.id, filename="visa.pdf", source_type="bbva_visa_pdf", statement_period="2026-06", status="committed")
        self.db.add(batch)
        self.db.flush()
        line = ImportLine(import_batch_id=batch.id, home_group_id=self.home.id, date=date(2026, 5, 20), description="Compra", kind=ImportLineKind.purchase, currency=Currency.ARS, original_amount=Decimal("1000"), status="committed", fingerprint="card-1", raw_text="Compra")
        self.db.add(line)
        self.db.flush()
        self._expense("1000", expense_date=date(2026, 5, 20), source=ExpenseSource.import_pdf, import_line_id=line.id)

        june = calculate_fund_summary(self.db, self.home.id, "2026-06")
        may = calculate_fund_summary(self.db, self.home.id, "2026-05")
        self.assertEqual(june["totals"]["shared_expenses"], "1000.00")
        self.assertFalse(any("no tienen período" in alert for alert in june["alerts"]))
        self.assertFalse(may["activated"])

    def test_dashboard_charts_and_fund_assign_card_expenses_to_the_same_statement_month(self):
        september_card = ImportBatch(
            home_group_id=self.home.id, uploaded_by_user_id=self.mauro.id, filename="visa-septiembre.pdf",
            source_type="bbva_visa_pdf", statement_period="2026-09", status="committed",
        )
        october_card = ImportBatch(
            home_group_id=self.home.id, uploaded_by_user_id=self.mauro.id, filename="visa-octubre.pdf",
            source_type="bbva_visa_pdf", statement_period="2026-10", status="committed",
        )
        self.db.add_all([september_card, october_card])
        self.db.flush()
        august_purchase = ImportLine(
            import_batch_id=september_card.id, home_group_id=self.home.id, date=date(2026, 8, 25),
            description="Compra de agosto", kind=ImportLineKind.purchase, currency=Currency.ARS,
            original_amount=Decimal("236343"), status="committed", fingerprint="card-sep", raw_text="Compra",
        )
        september_purchase = ImportLine(
            import_batch_id=october_card.id, home_group_id=self.home.id, date=date(2026, 9, 25),
            description="Compra de septiembre", kind=ImportLineKind.purchase, currency=Currency.ARS,
            original_amount=Decimal("100000"), status="committed", fingerprint="card-oct", raw_text="Compra",
        )
        self.db.add_all([august_purchase, september_purchase])
        self.db.flush()
        self._expense("236343", expense_date=date(2026, 8, 25), source=ExpenseSource.import_pdf, import_line_id=august_purchase.id)
        self._expense("100000", expense_date=date(2026, 9, 25), source=ExpenseSource.import_pdf, import_line_id=september_purchase.id)
        self._expense("3921880", expense_date=date(2026, 9, 10))

        summary = dashboard(self.home.id, is_shared=True, user=self.mauro, db=self.db)
        fund = calculate_fund_summary(self.db, self.home.id, "2026-09")
        self.assertEqual(fund["totals"]["shared_expenses"], "4158223.00")
        self.assertEqual({row["period"]: row["amount_ars"] for row in summary.trend}, {
            "2026-09": Decimal("4158223.00"), "2026-10": Decimal("100000.00"),
        })
        self.assertEqual(summary.monthly_by_category[0]["period"], "2026-09")
        self.assertEqual(summary.monthly_by_category[0]["Sin categoria"], Decimal("4158223.00"))
        self.assertEqual(summary.cumulative_by_category[0]["Sin categoria"], Decimal("4158223.00"))
        self.assertEqual(summary.monthly_category_by_payer[0]["categories"][0]["total_amount_ars"], Decimal("4158223.00"))

    def test_dashboard_uses_purchase_month_when_card_statement_period_is_missing(self):
        batch = ImportBatch(
            home_group_id=self.home.id, uploaded_by_user_id=self.mauro.id, filename="sin-periodo.pdf",
            source_type="bbva_visa_pdf", period_label="20-Oct-26", statement_period=None, status="committed",
        )
        self.db.add(batch)
        self.db.flush()
        line = ImportLine(
            import_batch_id=batch.id, home_group_id=self.home.id, date=date(2026, 8, 20),
            description="Compra sin período", kind=ImportLineKind.purchase, currency=Currency.ARS,
            original_amount=Decimal("1000"), status="committed", fingerprint="card-fallback", raw_text="Compra",
        )
        self.db.add(line)
        self.db.flush()
        self._expense("1000", expense_date=date(2026, 8, 20), source=ExpenseSource.import_pdf, import_line_id=line.id)

        summary = dashboard(self.home.id, is_shared=True, user=self.mauro, db=self.db)
        fund = calculate_fund_summary(self.db, self.home.id, "2026-08")
        self.assertEqual(summary.trend[0]["period"], "2026-08")
        self.assertEqual(fund["totals"]["shared_expenses"], "1000.00")
        self.assertTrue(any("no tienen período" in alert for alert in fund["alerts"]))

    def test_common_mp_account_tracks_contributors_without_crediting_token_owner(self):
        integration = MercadoPagoIntegration(home_group_id=self.home.id, user_id=self.mauro.id, access_token="secret", fund_role="fondo_comun")
        self.db.add(integration)
        self.db.flush()
        batch = ImportBatch(home_group_id=self.home.id, uploaded_by_user_id=self.mauro.id, filename="mp.csv", source_type="mercadopago_account_money", status="committed")
        self.db.add(batch)
        self.db.flush()
        purchase = ImportLine(import_batch_id=batch.id, home_group_id=self.home.id, date=date(2026, 6, 5), description="Compra común", kind=ImportLineKind.purchase, currency=Currency.ARS, original_amount=Decimal("15000"), status="committed", fingerprint="mp-purchase", raw_text="{}")
        income = ImportLine(import_batch_id=batch.id, home_group_id=self.home.id, date=date(2026, 6, 3), description="Ingreso", kind=ImportLineKind.income, currency=Currency.ARS, original_amount=Decimal("10000"), status="committed", fingerprint="mp-income", raw_text="{}")
        self.db.add_all([purchase, income])
        self.db.flush()
        self._expense("15000", source=ExpenseSource.mercadopago, import_line_id=purchase.id)
        self.db.add(Earning(home_group_id=self.home.id, date=date(2026, 6, 3), description="Ingreso", user_id=self.mauro.id, uploaded_by_user_id=self.mauro.id, currency=Currency.ARS, original_amount=Decimal("10000"), amount_ars=Decimal("10000"), import_line_id=income.id))
        self.db.commit()

        result = calculate_fund_summary(self.db, self.home.id, "2026-06")
        mauro = next(item for item in result["positions"] if item["user_id"] == self.mauro.id)
        self.assertEqual(mauro["direct_paid"], "0.00")
        self.assertEqual(result["totals"]["verified_balance"], "-5000.00")
        self.assertEqual(result["mp_contributions"][0]["classification"], "pending")
        income.mercadopago_origin_id = "payer_document:dni:test"
        self.db.commit()
        refreshed = calculate_fund_summary(self.db, self.home.id, "2026-06")
        self.assertEqual(refreshed["mp_contributions"][0]["stable_origin_id"], "payer_document:dni:test")
        self.assertFalse(refreshed["mp_contributions"][0]["can_remember_origin"])

    def test_accidental_mp_activation_is_reversible_without_reclassifying_old_months(self):
        integration = MercadoPagoIntegration(home_group_id=self.home.id, user_id=self.mica.id, access_token="secret", fund_role="personal")
        self.db.add(integration)
        self.db.flush()
        batch = ImportBatch(home_group_id=self.home.id, uploaded_by_user_id=self.mica.id, filename="mica.csv", source_type="mercadopago_account_money", status="committed")
        self.db.add(batch)
        self.db.flush()
        for month in (9, 10):
            line = ImportLine(import_batch_id=batch.id, home_group_id=self.home.id, date=date(2026, month, 3), description="Ingreso Mica", kind=ImportLineKind.income, currency=Currency.ARS, original_amount=Decimal("100"), status="committed", fingerprint=f"mica-{month}", raw_text="{}")
            self.db.add(line)
            self.db.flush()
            self.db.add(Earning(home_group_id=self.home.id, date=line.date, description="Ingreso Mica", user_id=self.mica.id, uploaded_by_user_id=self.mica.id, currency=Currency.ARS, original_amount=Decimal("100"), amount_ars=Decimal("100"), import_line_id=line.id))
        self.db.commit()
        before = calculate_fund_summary(self.db, self.home.id, "2026-10")
        with self.assertRaises(HTTPException) as forbidden:
            update_fund_role(self.home.id, self.mica.id, MercadoPagoFundRoleUpdate(fund_role="fondo_comun", effective_period="2026-10"), self.mica, self.db)
        self.assertEqual(forbidden.exception.status_code, 403)

        update_fund_role(self.home.id, self.mica.id, MercadoPagoFundRoleUpdate(fund_role="fondo_comun", effective_period="2026-10"), self.mauro, self.db)
        self.assertEqual(calculate_fund_summary(self.db, self.home.id, "2026-09")["mp_contributions"], [])
        activated = calculate_fund_summary(self.db, self.home.id, "2026-10")
        self.assertEqual(len(activated["mp_contributions"]), 1)
        self.assertEqual(activated["totals"]["verified_balance"], "100.00")
        update_fund_role(self.home.id, self.mica.id, MercadoPagoFundRoleUpdate(fund_role="personal", effective_period="2026-10"), self.mauro, self.db)
        restored = calculate_fund_summary(self.db, self.home.id, "2026-10")
        self.assertEqual(restored["mp_contributions"], [])
        self.assertEqual(restored["totals"], before["totals"])
        self.assertEqual(self.db.query(FundMpAssignment).count(), 1)

    def test_received_reimbursement_does_not_look_like_a_negative_deposit(self):
        self.db.add_all([
            FundManualMovement(home_group_id=self.home.id, date=date(2026, 6, 20), from_user_id=self.mauro.id, to_user_id=None, amount=Decimal("100"), created_by_user_id=self.mauro.id),
            FundManualMovement(home_group_id=self.home.id, date=date(2026, 6, 21), from_user_id=self.mica.id, to_user_id=self.mauro.id, amount=Decimal("200"), created_by_user_id=self.mica.id),
        ])
        self.db.commit()
        position = next(item for item in calculate_fund_summary(self.db, self.home.id, "2026-06")["positions"] if item["user_id"] == self.mauro.id)
        self.assertEqual(position["fund_deposits"], "100.00")
        self.assertEqual(position["reimbursements_received"], "200.00")
        self.assertEqual(position["contributed"], "-100.00")

    def test_removing_common_wallet_preserves_earlier_months(self):
        integration = MercadoPagoIntegration(home_group_id=self.home.id, user_id=self.mauro.id, access_token="secret", fund_role="fondo_comun")
        self.db.add(integration)
        self.db.flush()
        batch = ImportBatch(home_group_id=self.home.id, uploaded_by_user_id=self.mauro.id, filename="mp.csv", source_type="mercadopago_account_money", status="committed")
        self.db.add(batch)
        self.db.flush()
        for month in (6, 7):
            line = ImportLine(import_batch_id=batch.id, home_group_id=self.home.id, date=date(2026, month, 5), description="Ingreso", kind=ImportLineKind.income, currency=Currency.ARS, original_amount=Decimal("100"), status="committed", fingerprint=f"income-{month}", raw_text="{}")
            self.db.add(line)
            self.db.flush()
            self.db.add(Earning(home_group_id=self.home.id, date=line.date, description="Ingreso", user_id=self.mauro.id, uploaded_by_user_id=self.mauro.id, currency=Currency.ARS, original_amount=Decimal("100"), amount_ars=Decimal("100"), import_line_id=line.id))
        self.db.commit()
        june = calculate_fund_summary(self.db, self.home.id, "2026-06")
        self.assertEqual(june["totals"]["verified_balance"], "100.00")
        update_fund_role(self.home.id, self.mauro.id, MercadoPagoFundRoleUpdate(fund_role="personal", effective_period="2026-07"), self.mauro, self.db)
        self.assertEqual(calculate_fund_summary(self.db, self.home.id, "2026-06")["totals"], june["totals"])
        self.assertEqual(calculate_fund_summary(self.db, self.home.id, "2026-07")["mp_contributions"], [])

    def test_wallet_role_cannot_change_a_closed_month(self):
        integration = MercadoPagoIntegration(home_group_id=self.home.id, user_id=self.mica.id, access_token="secret", fund_role="personal")
        self.db.add(integration)
        self.db.add(FundMonthClosure(home_group_id=self.home.id, period="2026-10", status="cerrado", snapshot={}, input_hash="test", agreed_closing_balance=Decimal("0"), created_by_user_id=self.mauro.id))
        self.db.commit()
        with self.assertRaises(HTTPException) as blocked:
            update_fund_role(self.home.id, self.mica.id, MercadoPagoFundRoleUpdate(fund_role="fondo_comun", effective_period="2026-10"), self.mauro, self.db)
        self.assertEqual(blocked.exception.status_code, 409)
        self.assertEqual(integration.fund_role, "personal")

    def test_backfilled_common_wallet_does_not_invalidate_an_unchanged_closure(self):
        integration = MercadoPagoIntegration(home_group_id=self.home.id, user_id=self.mauro.id, access_token="secret", fund_role="fondo_comun")
        self.db.add(integration)
        self.db.flush()
        batch = ImportBatch(home_group_id=self.home.id, uploaded_by_user_id=self.mauro.id, filename="mp.csv", source_type="mercadopago_account_money", status="committed")
        self.db.add(batch)
        self.db.flush()
        line = ImportLine(import_batch_id=batch.id, home_group_id=self.home.id, date=date(2026, 6, 5), description="Compra", kind=ImportLineKind.purchase, currency=Currency.ARS, original_amount=Decimal("100"), status="committed", fingerprint="purchase", raw_text="{}")
        self.db.add(line)
        self.db.flush()
        self._expense("100", source=ExpenseSource.mercadopago, import_line_id=line.id)
        before = calculate_fund_summary(self.db, self.home.id, "2026-06")
        self.db.add(FundMonthClosure(home_group_id=self.home.id, period="2026-06", status="cerrado", snapshot=before, input_hash=before["input_hash"], agreed_closing_balance=Decimal(before["totals"]["agreed_balance"]), created_by_user_id=self.mauro.id))
        self.db.add(MercadoPagoFundPeriod(integration_id=integration.id, start_date=date(1900, 1, 1)))
        self.db.commit()
        self.assertEqual(calculate_fund_summary(self.db, self.home.id, "2026-06")["status"], "cerrado")

    def test_mp_income_is_manual_even_with_matching_name_or_historical_origin_rule(self):
        integration = MercadoPagoIntegration(home_group_id=self.home.id, user_id=self.mauro.id, access_token="secret", fund_role="fondo_comun")
        self.db.add(integration)
        self.db.flush()
        batch = ImportBatch(home_group_id=self.home.id, uploaded_by_user_id=self.mauro.id, filename="mp.csv", source_type="mercadopago_account_money", status="committed")
        self.db.add(batch)
        self.db.flush()
        for index, (description, payer_name, origin) in enumerate([
            ("Varios", "MICAELA WENDY MOLTO ESPINOLA", "payer_document:cuil:mica"),
            ("Otro ingreso", "", "payer_document:cuil:mica"),
            ("Pago Debin", "", None),
        ]):
            line = ImportLine(import_batch_id=batch.id, home_group_id=self.home.id, date=date(2026, 6, index + 1), description=description, kind=ImportLineKind.income, currency=Currency.ARS, original_amount=Decimal("10000"), status="committed", fingerprint=f"income-{index}", raw_text=json.dumps({"PAYER_NAME": payer_name}), mercadopago_origin_id=origin)
            self.db.add(line)
            self.db.flush()
            self.db.add(Earning(home_group_id=self.home.id, date=line.date, description=description, user_id=self.mauro.id, uploaded_by_user_id=self.mauro.id, currency=Currency.ARS, original_amount=Decimal("10000"), amount_ars=Decimal("10000"), import_line_id=line.id))
        self.db.commit()

        initial = calculate_fund_summary(self.db, self.home.id, "2026-06")
        by_description = {row["description"]: row for row in initial["mp_contributions"]}
        self.assertIsNone(by_description["Varios"]["contributor_user_id"])
        self.assertIsNone(by_description["Varios"]["assignment_source"])
        self.assertEqual(by_description["Otro ingreso"]["classification"], "pending")
        self.assertEqual(by_description["Pago Debin"]["classification"], "pending")

        with self.assertRaises(HTTPException) as error:
            update_mp_contribution(self.home.id, by_description["Varios"]["earning_id"], FundMpContributionUpdate(classification="contribution", contributor_user_id=self.mica.id, remember_origin=True), self.mauro, self.db)
        self.assertEqual(error.exception.status_code, 400)
        self.db.add(FundMpOriginRule(home_group_id=self.home.id, integration_id=integration.id, stable_origin_id="payer_document:cuil:mica", user_id=self.mauro.id, created_by_user_id=self.mauro.id))
        update_mp_contribution(self.home.id, by_description["Varios"]["earning_id"], FundMpContributionUpdate(classification="contribution", contributor_user_id=self.mica.id), self.mauro, self.db)
        updated = calculate_fund_summary(self.db, self.home.id, "2026-06")
        by_description = {row["description"]: row for row in updated["mp_contributions"]}
        self.assertIsNone(by_description["Otro ingreso"]["contributor_user_id"])
        self.assertEqual(by_description["Varios"]["contributor_user_id"], self.mica.id)
        self.assertEqual(by_description["Varios"]["assignment_source"], "manual")
        self.assertFalse(by_description["Varios"]["can_remember_origin"])
        self.assertEqual(by_description["Pago Debin"]["classification"], "pending")

        update_mp_contribution(self.home.id, by_description["Otro ingreso"]["earning_id"], FundMpContributionUpdate(classification="excluded", contributor_user_id=None), self.mauro, self.db)
        manual = calculate_fund_summary(self.db, self.home.id, "2026-06")
        self.assertEqual(next(row for row in manual["mp_contributions"] if row["description"] == "Otro ingreso")["classification"], "excluded")

        # An assignment made by the old automatic classifier must stay unchanged.
        historical = self.db.query(FundMpAssignment).filter_by(earning_id=by_description["Pago Debin"]["earning_id"]).one()
        historical.classification = "contribution"
        historical.contributor_user_id = self.mauro.id
        historical.updated_by_user_id = None
        self.db.commit()
        preserved = calculate_fund_summary(self.db, self.home.id, "2026-06")
        row = next(row for row in preserved["mp_contributions"] if row["description"] == "Pago Debin")
        self.assertEqual(row["contributor_user_id"], self.mauro.id)
        self.assertEqual(row["classification"], "contribution")

    def test_personal_purchase_in_common_mp_account_requires_owner_repayment(self):
        integration = MercadoPagoIntegration(home_group_id=self.home.id, user_id=self.mauro.id, access_token="secret", fund_role="fondo_comun")
        self.db.add(integration)
        self.db.flush()
        batch = ImportBatch(home_group_id=self.home.id, uploaded_by_user_id=self.mauro.id, filename="mp.csv", source_type="mercadopago_account_money", status="committed")
        self.db.add(batch)
        self.db.flush()
        line = ImportLine(import_batch_id=batch.id, home_group_id=self.home.id, date=date(2026, 6, 5), description="Compra personal", kind=ImportLineKind.purchase, currency=Currency.ARS, original_amount=Decimal("2000"), status="committed", fingerprint="mp-personal", raw_text="{}")
        self.db.add(line)
        self.db.flush()
        self._expense("2000", payer=self.mica, source=ExpenseSource.mercadopago, import_line_id=line.id, is_shared=False)

        initial = calculate_fund_summary(self.db, self.home.id, "2026-06")
        self.assertEqual(initial["totals"]["shared_expenses"], "0.00")
        self.assertEqual(initial["totals"]["personal_outflows"], "2000.00")
        self.assertEqual(initial["totals"]["personal_to_repay"], "2000.00")
        self.assertEqual(initial["totals"]["verified_balance"], "-2000.00")
        self.assertEqual(next(row for row in initial["positions"] if row["user_id"] == self.mauro.id)["personal_to_repay"], "2000.00")
        self.assertEqual(len([row for row in initial["plan"] if row.get("reason") == "personal_mp_outflow"]), 1)

        self.db.add(FundManualMovement(home_group_id=self.home.id, date=date(2026, 6, 20), from_user_id=self.mauro.id, to_user_id=None, amount=Decimal("2000"), created_by_user_id=self.mauro.id))
        self.db.commit()
        repaid = calculate_fund_summary(self.db, self.home.id, "2026-06")
        self.assertEqual(repaid["totals"]["personal_to_repay"], "0.00")
        self.assertEqual(repaid["totals"]["verified_balance"], "0.00")
        self.assertEqual(next(row for row in repaid["positions"] if row["user_id"] == self.mauro.id)["contributed"], "0.00")
        self.assertFalse(any(row.get("reason") == "personal_mp_outflow" for row in repaid["plan"]))

        self.db.add(FundMonthClosure(home_group_id=self.home.id, period="2026-06", status="cerrado", snapshot=repaid, input_hash=repaid["input_hash"], agreed_closing_balance=Decimal(repaid["totals"]["agreed_balance"]), created_by_user_id=self.mauro.id))
        self.db.commit()
        line_expense = self.db.query(Expense).filter_by(import_line_id=line.id).one()
        line_expense.is_shared = True
        self.db.commit()
        self.assertEqual(calculate_fund_summary(self.db, self.home.id, "2026-06")["status"], "desactualizado")

    def test_closed_month_is_marked_stale_when_an_input_changes(self):
        expense = self._expense("3500000")
        original = calculate_fund_summary(self.db, self.home.id, "2026-06")
        self.db.add(FundMonthClosure(home_group_id=self.home.id, period="2026-06", status="cerrado", snapshot=original, input_hash=original["input_hash"], agreed_closing_balance=Decimal("500000"), created_by_user_id=self.mauro.id))
        self.db.commit()
        expense.amount_ars = Decimal("3600000")
        self.db.commit()

        changed = calculate_fund_summary(self.db, self.home.id, "2026-06")
        self.assertEqual(changed["status"], "desactualizado")


if __name__ == "__main__":
    unittest.main()
