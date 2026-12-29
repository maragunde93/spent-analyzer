from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import MercadoPagoFundPeriod, MercadoPagoIntegration


def fund_periods(db: Session, home_group_id: int) -> dict[int, list[MercadoPagoFundPeriod]]:
    integration_ids = db.scalars(
        select(MercadoPagoIntegration.id).where(MercadoPagoIntegration.home_group_id == home_group_id)
    ).all()
    periods: dict[int, list[MercadoPagoFundPeriod]] = {item_id: [] for item_id in integration_ids}
    if integration_ids:
        for item in db.scalars(
            select(MercadoPagoFundPeriod).where(MercadoPagoFundPeriod.integration_id.in_(integration_ids))
        ):
            periods[item.integration_id].append(item)
    return periods


def is_fund_account(
    integration: MercadoPagoIntegration | None,
    movement_date: date,
    periods: dict[int, list[MercadoPagoFundPeriod]],
) -> bool:
    if integration is None:
        return False
    windows = periods.get(integration.id, [])
    if not windows:
        # Existing common integrations are covered by the startup backfill. This
        # also keeps in-memory test databases and older databases readable.
        return integration.fund_role == "fondo_comun"
    return any(item.start_date <= movement_date and (item.end_date is None or movement_date < item.end_date) for item in windows)
