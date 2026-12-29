import asyncio
from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import get_current_user, require_home_member
from app.config import get_settings
from app.database import SessionLocal, get_db
from app.models import FundMonthClosure, Membership, MercadoPagoFundPeriod, MercadoPagoIntegration, User
from app.schemas import MercadoPagoFundRoleUpdate, MercadoPagoIntegrationRead, MercadoPagoSyncAccepted, MercadoPagoSyncRequest, MercadoPagoTokenUpdate
from app.services.audit import log_action
from app.services.fund import validate_period
from app.services.mercadopago import MercadoPagoClient, MercadoPagoError, claim_mercadopago_sync, execute_mercadopago_sync_job

router = APIRouter(prefix="/households/{home_group_id}/mercadopago", tags=["mercadopago"])
_sync_tasks: set[asyncio.Task[None]] = set()


async def cancel_running_sync_tasks() -> None:
    tasks = list(_sync_tasks)
    for task in tasks:
        task.cancel()
    if tasks:
        await asyncio.gather(*tasks, return_exceptions=True)
    _sync_tasks.clear()


@router.get("/integrations", response_model=list[MercadoPagoIntegrationRead])
def list_integrations(
    home_group_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[MercadoPagoIntegrationRead]:
    require_home_member(home_group_id, user, db)
    integration = db.scalar(
        select(MercadoPagoIntegration).where(
            MercadoPagoIntegration.home_group_id == home_group_id,
            MercadoPagoIntegration.user_id == user.id,
        )
    )
    return [_integration_read(user.id, integration)]


@router.get("/fund-accounts")
def fund_accounts(
    home_group_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict]:
    require_home_member(home_group_id, user, db)
    integrations = {
        item.user_id: item for item in db.scalars(
            select(MercadoPagoIntegration).where(MercadoPagoIntegration.home_group_id == home_group_id)
        )
    }
    members = db.execute(
        select(Membership, User).join(User, User.id == Membership.user_id)
        .where(Membership.home_group_id == home_group_id)
    ).all()
    return [{
        "user_id": member.id,
        "display_name": member.display_name,
        "connected": member.id in integrations,
        "nickname": integrations[member.id].mp_nickname if member.id in integrations else None,
        "fund_role": integrations[member.id].fund_role if member.id in integrations else "personal",
    } for _, member in members]


@router.put("/integrations/{member_user_id}", response_model=MercadoPagoIntegrationRead)
async def upsert_integration(
    home_group_id: int,
    member_user_id: int,
    payload: MercadoPagoTokenUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MercadoPagoIntegrationRead:
    require_home_member(home_group_id, user, db)
    _require_own_integration(member_user_id, user)
    existing = db.scalar(
        select(MercadoPagoIntegration).where(
            MercadoPagoIntegration.home_group_id == home_group_id,
            MercadoPagoIntegration.user_id == member_user_id,
        )
    )
    if existing is not None and existing.last_sync_status == "running":
        raise HTTPException(status_code=409, detail="Hay una sincronizacion de Mercado Pago en curso")
    token = payload.access_token.strip()
    settings = get_settings()
    client = MercadoPagoClient(
        token,
        api_base_url=settings.mercadopago_api_base_url,
        identity_base_url=settings.mercadopago_identity_base_url,
        debug_http=settings.mercadopago_debug_http_enabled,
        debug_http_max_chars=settings.mercadopago_debug_http_max_chars,
    )
    try:
        account = await client.validate_token()
    except MercadoPagoError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    integration = existing
    if integration is None:
        integration = MercadoPagoIntegration(home_group_id=home_group_id, user_id=member_user_id, access_token=token)
        db.add(integration)
    integration.access_token = token
    integration.enabled = payload.enabled
    integration.mp_user_id = account.mp_user_id
    integration.mp_nickname = account.nickname
    integration.mp_site_id = account.site_id
    integration.last_sync_status = "connected"
    integration.last_sync_error = None
    integration.updated_at = datetime.utcnow()
    db.flush()
    log_action(db, home_group_id, user.id, "mercadopago_connect", "mercadopago_integration", f"Mercado Pago conectado para usuario #{member_user_id}", integration.id)
    db.commit()
    db.refresh(integration)
    return _integration_read(member_user_id, integration)


@router.post("/integrations/{member_user_id}/sync", response_model=MercadoPagoSyncAccepted, status_code=202)
async def sync_now(
    home_group_id: int,
    member_user_id: int,
    payload: MercadoPagoSyncRequest | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MercadoPagoSyncAccepted:
    require_home_member(home_group_id, user, db)
    _require_own_integration(member_user_id, user)
    integration = db.scalar(
        select(MercadoPagoIntegration).where(
            MercadoPagoIntegration.home_group_id == home_group_id,
            MercadoPagoIntegration.user_id == member_user_id,
        )
    )
    if integration is None or not integration.enabled:
        raise HTTPException(status_code=404, detail="Integracion Mercado Pago no conectada")
    if payload and bool(payload.start_date) != bool(payload.end_date):
        raise HTTPException(status_code=400, detail="Para sincronizar un rango, completa las fechas Desde y Hasta")
    if payload and payload.regenerate and not (payload.start_date and payload.end_date):
        raise HTTPException(status_code=400, detail="Para regenerar un reporte, completa las fechas Desde y Hasta")
    settings = get_settings()
    if not claim_mercadopago_sync(db, integration.id):
        raise HTTPException(status_code=409, detail="Hay una sincronizacion de Mercado Pago en curso")
    custom_range = bool(payload and payload.start_date and payload.end_date)
    task = asyncio.create_task(
        execute_mercadopago_sync_job(
            SessionLocal,
            integration.id,
            api_base_url=settings.mercadopago_api_base_url,
            identity_base_url=settings.mercadopago_identity_base_url,
            overlap_days=settings.mercadopago_sync_overlap_days,
            poll_interval_seconds=settings.mercadopago_report_poll_interval_seconds,
            poll_timeout_seconds=settings.mercadopago_report_poll_timeout_seconds,
            start_date=payload.start_date if payload else None,
            end_date=payload.end_date if payload else None,
            advance_cursor=not custom_range,
            force_regenerate=payload.regenerate if payload else False,
            debug_http=settings.mercadopago_debug_http_enabled,
            debug_http_max_chars=settings.mercadopago_debug_http_max_chars,
        )
    )
    _sync_tasks.add(task)
    task.add_done_callback(_sync_tasks.discard)
    return MercadoPagoSyncAccepted()


@router.patch("/integrations/{member_user_id}/fund-role", response_model=MercadoPagoIntegrationRead)
def update_fund_role(
    home_group_id: int,
    member_user_id: int,
    payload: MercadoPagoFundRoleUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MercadoPagoIntegrationRead:
    require_home_member(home_group_id, user, db)
    membership = db.scalar(select(Membership).where(
        Membership.home_group_id == home_group_id,
        Membership.user_id == user.id,
    ))
    if membership is None or membership.role != "owner":
        raise HTTPException(status_code=403, detail="Solo el administrador del hogar puede cambiar las cuentas del fondo")
    if payload.fund_role not in ("personal", "fondo_comun"):
        raise HTTPException(status_code=400, detail="El rol debe ser personal o fondo_comun")
    period = validate_period(payload.effective_period)
    start_date = date.fromisoformat(f"{period}-01")
    integration = db.scalar(
        select(MercadoPagoIntegration).where(
            MercadoPagoIntegration.home_group_id == home_group_id,
            MercadoPagoIntegration.user_id == member_user_id,
        )
    )
    if integration is None:
        raise HTTPException(status_code=404, detail="Integracion Mercado Pago no conectada")
    if integration.fund_role == payload.fund_role:
        return _integration_read(member_user_id, integration)
    affected_closure = db.scalar(select(FundMonthClosure.id).where(
        FundMonthClosure.home_group_id == home_group_id,
        FundMonthClosure.period >= period,
        FundMonthClosure.status != "abierto",
    ).limit(1))
    if affected_closure is not None:
        raise HTTPException(status_code=409, detail="Hay cierres desde este mes. Reabrilos antes de cambiar la cuenta del fondo")
    windows = list(db.scalars(select(MercadoPagoFundPeriod).where(
        MercadoPagoFundPeriod.integration_id == integration.id,
    ).order_by(MercadoPagoFundPeriod.start_date)))
    if windows and start_date < windows[-1].start_date:
        raise HTTPException(status_code=409, detail="El cambio debe ser posterior a los cambios de cuenta ya registrados")
    if payload.fund_role == "fondo_comun":
        if any(item.start_date <= start_date and (item.end_date is None or start_date < item.end_date) for item in windows):
            raise HTTPException(status_code=409, detail="La cuenta ya forma parte del fondo en este mes")
        db.add(MercadoPagoFundPeriod(integration_id=integration.id, start_date=start_date))
    else:
        active = next((item for item in reversed(windows) if item.start_date <= start_date and item.end_date is None), None)
        if active is None:
            if windows:
                raise HTTPException(status_code=409, detail="La cuenta no forma parte del fondo en ese mes")
            # A legacy common account has no window until the startup migration.
            active = MercadoPagoFundPeriod(integration_id=integration.id, start_date=date(1900, 1, 1))
            db.add(active)
        if active.start_date == start_date:
            db.delete(active)
        else:
            active.end_date = start_date
    integration.fund_role = payload.fund_role
    log_action(db, home_group_id, user.id, "mercadopago_fund_role", "mercadopago_integration", f"Rol del fondo: {payload.fund_role} desde {period}", integration.id)
    db.commit()
    db.refresh(integration)
    return _integration_read(member_user_id, integration)


@router.delete("/integrations/{member_user_id}")
def delete_integration(
    home_group_id: int,
    member_user_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    require_home_member(home_group_id, user, db)
    _require_own_integration(member_user_id, user)
    integration = db.scalar(
        select(MercadoPagoIntegration).where(
            MercadoPagoIntegration.home_group_id == home_group_id,
            MercadoPagoIntegration.user_id == member_user_id,
        )
    )
    if integration is not None:
        if integration.last_sync_status == "running":
            raise HTTPException(status_code=409, detail="Hay una sincronizacion de Mercado Pago en curso")
        log_action(db, home_group_id, user.id, "mercadopago_disconnect", "mercadopago_integration", f"Mercado Pago desconectado para usuario #{member_user_id}", integration.id)
        db.delete(integration)
        db.commit()
    return {"ok": True}


def _require_own_integration(member_user_id: int, user: User) -> None:
    if member_user_id != user.id:
        raise HTTPException(status_code=403, detail="Solo puedes administrar tu propia integracion de Mercado Pago")


def _integration_read(user_id: int, integration: MercadoPagoIntegration | None) -> MercadoPagoIntegrationRead:
    if integration is None:
        return MercadoPagoIntegrationRead(user_id=user_id, connected=False)
    return MercadoPagoIntegrationRead(
        user_id=user_id,
        connected=True,
        enabled=integration.enabled,
        fund_role=integration.fund_role,
        mp_user_id=integration.mp_user_id,
        mp_nickname=integration.mp_nickname,
        mp_site_id=integration.mp_site_id,
        last_sync_at=integration.last_sync_at.isoformat() if integration.last_sync_at else None,
        last_sync_status=integration.last_sync_status,
        last_sync_error=integration.last_sync_error,
        last_report_file_name=integration.last_report_file_name,
        last_sync_started_at=integration.last_sync_started_at.isoformat() if integration.last_sync_started_at else None,
        last_sync_completed_at=integration.last_sync_completed_at.isoformat() if integration.last_sync_completed_at else None,
        last_sync_begin_date=integration.last_sync_begin_date.isoformat() if integration.last_sync_begin_date else None,
        last_sync_end_date=integration.last_sync_end_date.isoformat() if integration.last_sync_end_date else None,
        last_sync_imported=integration.last_sync_imported,
        last_sync_ignored=integration.last_sync_ignored,
        last_sync_duplicates=integration.last_sync_duplicates,
        updated_at=integration.updated_at.isoformat() if integration.updated_at else None,
    )
