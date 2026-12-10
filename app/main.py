from __future__ import annotations

import os
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote

import requests
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.processor import (
    _sanitize_filename,
    build_all_zip_bytes,
    build_excel_bytes,
    filter_records,
    parse_and_merge,
    summarize_by_referidor,
)
from app.email_service import (
    add_or_update_contact,
    build_email_dispatch_preview,
    delete_contact,
    get_smtp_config,
    load_contacts,
    send_emails_batch,
)
from app.sheets_service import (
    CANALES_VALIDOS,
    ESTADOS_VALIDOS,
    REFERIDORES_LISTA_CERRADA,
    is_configured as sheets_is_configured,
    list_email_logs as sheets_list_email_logs,
    list_seguimientos as sheets_list_seguimientos,
    save_seguimiento as sheets_save_seguimiento,
)

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"

SESSION_TTL_SECONDS = 3600  # 60 minutes auto-expiration

app = FastAPI(title="Segmentador de Referidores — XtraCash / BOVEM", version="1.0.0")

_lock = threading.Lock()
_current_dataset: dict[str, Any] | None = None
_last_updated_ts: float = 0.0


def _get_active_dataset() -> dict[str, Any]:
    global _current_dataset, _last_updated_ts
    with _lock:
        if _current_dataset is None:
            raise HTTPException(
                status_code=404,
                detail="No hay datos cargados actualmente. Sube DATA ORIGEN y REFERIDORES para comenzar.",
            )
        if time.time() - _last_updated_ts > SESSION_TTL_SECONDS:
            _current_dataset = None
            _last_updated_ts = 0.0
            raise HTTPException(
                status_code=410,
                detail="La sesión temporal expiró por inactividad. Vuelve a cargar los archivos.",
            )
        _last_updated_ts = time.time()
        return _current_dataset


def _parse_vencimientos_param(vencimientos: str | None) -> list[str] | None:
    if not vencimientos:
        return None
    parts = [p.strip() for p in vencimientos.split(",") if p.strip()]
    return parts if parts else None


def _recalc_if_needed(dataset: dict[str, Any], tasa: float | None) -> tuple[list[dict[str, Any]], float]:
    active_tasa = dataset["tasa"]
    if tasa is not None and tasa > 0 and abs(tasa - active_tasa) > 1e-6:
        # Update dataset in-place with new tasa
        with _lock:
            for rec in dataset["records"]:
                rec["pago_minimo_usd"] = round(rec["pago_minimo_bs"] / tasa, 2)
                rec["pago_total_usd"] = round(rec["pago_total_bs"] / tasa, 2)
            dataset["tasa"] = tasa
        active_tasa = tasa
    return dataset["records"], active_tasa


def _content_disposition(filename: str) -> str:
    ascii_fallback = filename.encode("ascii", "ignore").decode("ascii") or "archivo.xlsx"
    encoded = quote(filename)
    return f"attachment; filename=\"{ascii_fallback}\"; filename*=UTF-8''{encoded}"


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/bcv-rate")
def get_bcv_rate() -> JSONResponse:
    """Fetch official BCV USD/Bs rate from public API."""
    endpoints = [
        ("https://ve.dolarapi.com/v1/dolares/oficial", lambda d: (d.get("promedio"), d.get("fechaActualizacion"))),
        ("https://pydolarve.org/api/v1/dollar?page=bcv", lambda d: (d.get("monitors", {}).get("usd", {}).get("price"), d.get("datetime", {}).get("date"))),
    ]
    for url, extractor in endpoints:
        try:
            resp = requests.get(url, timeout=5)
            if resp.status_code == 200:
                data = resp.json()
                rate, updated = extractor(data)
                if rate and float(rate) > 0:
                    return JSONResponse(
                        {
                            "ok": True,
                            "rate": round(float(rate), 4),
                            "updated_at": updated or "",
                            "source": "BCV Oficial",
                        }
                    )
        except Exception:
            continue

    return JSONResponse(
        {
            "ok": False,
            "message": "No se pudo consultar la tasa BCV automáticamente. Ingrésala manualmente.",
        },
        status_code=200,
    )


@app.get("/api/status")
def get_status() -> dict[str, Any]:
    global _current_dataset, _last_updated_ts
    with _lock:
        if _current_dataset is None:
            return {"has_data": False}
        if time.time() - _last_updated_ts > SESSION_TTL_SECONDS:
            _current_dataset = None
            _last_updated_ts = 0.0
            return {"has_data": False}
        return {
            "has_data": True,
            "tasa": _current_dataset["tasa"],
            "created_at": _current_dataset["created_at"],
            "stats": _current_dataset["stats"],
            "ttl_minutes": int(SESSION_TTL_SECONDS / 60),
        }


@app.post("/api/process")
async def process_files(
    data_origen: UploadFile = File(...),
    referidores: UploadFile = File(...),
    tasa: float = Form(...),
) -> dict[str, Any]:
    global _current_dataset, _last_updated_ts

    if tasa <= 0:
        raise HTTPException(status_code=400, detail="La tasa del día debe ser mayor a 0.")

    origen_bytes = await data_origen.read()
    ref_bytes = await referidores.read()

    if not origen_bytes or not ref_bytes:
        raise HTTPException(status_code=400, detail="Ambos archivos Excel son obligatorios.")

    try:
        dataset = parse_and_merge(origen_bytes, ref_bytes, tasa)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Error al procesar los archivos Excel: {exc}",
        ) from exc

    # Replace previous temporary dataset in memory
    with _lock:
        _current_dataset = dataset
        _last_updated_ts = time.time()

    summary = summarize_by_referidor(dataset["records"])
    total_pmin = round(sum(r["pago_minimo_usd"] for r in dataset["records"]), 2)
    total_deuda = round(sum(r["pago_total_usd"] for r in dataset["records"]), 2)

    return {
        "ok": True,
        "tasa": dataset["tasa"],
        "created_at": dataset["created_at"],
        "stats": dataset["stats"],
        "kpis": {
            "total_clientes": len(dataset["records"]),
            "total_referidores": len(summary),
            "pago_minimo_usd": total_pmin,
            "pago_total_usd": total_deuda,
        },
        "referidores": summary,
    }


@app.get("/api/summary")
def get_summary(
    only_with_debt: bool = Query(False),
    only_overdue: bool = Query(False),
    vencimientos: str | None = Query(None),
    include_sin_referidor: bool = Query(True),
    tasa: float | None = Query(None),
) -> dict[str, Any]:
    dataset = _get_active_dataset()
    records, active_tasa = _recalc_if_needed(dataset, tasa)

    filtered = filter_records(
        records,
        only_with_debt=only_with_debt,
        only_overdue=only_overdue,
        vencimientos=_parse_vencimientos_param(vencimientos),
        include_sin_referidor=include_sin_referidor,
    )
    summary = summarize_by_referidor(filtered)
    total_pmin = round(sum(r["pago_minimo_usd"] for r in filtered), 2)
    total_deuda = round(sum(r["pago_total_usd"] for r in filtered), 2)

    return {
        "ok": True,
        "tasa": active_tasa,
        "created_at": dataset["created_at"],
        "stats": dataset["stats"],
        "kpis": {
            "total_clientes": len(filtered),
            "total_referidores": len(summary),
            "pago_minimo_usd": total_pmin,
            "pago_total_usd": total_deuda,
        },
        "referidores": summary,
    }


@app.get("/api/referidor-detail")
def get_referidor_detail(
    referidor: str = Query(...),
    only_with_debt: bool = Query(False),
    only_overdue: bool = Query(False),
    vencimientos: str | None = Query(None),
    include_sin_referidor: bool = Query(True),
) -> dict[str, Any]:
    dataset = _get_active_dataset()
    filtered = filter_records(
        dataset["records"],
        only_with_debt=only_with_debt,
        only_overdue=only_overdue,
        vencimientos=_parse_vencimientos_param(vencimientos),
        include_sin_referidor=include_sin_referidor,
    )
    rows = [r for r in filtered if r["referidor"] == referidor]
    rows.sort(key=lambda r: (-r["pago_minimo_usd"], r["nombre"].lower()))

    return {
        "ok": True,
        "referidor": referidor,
        "total": len(rows),
        "pago_minimo_usd": round(sum(r["pago_minimo_usd"] for r in rows), 2),
        "pago_total_usd": round(sum(r["pago_total_usd"] for r in rows), 2),
        "rows": rows,
    }


@app.get("/api/download/referidor")
def download_referidor_excel(
    referidor: str = Query(...),
    only_with_debt: bool = Query(False),
    only_overdue: bool = Query(False),
    vencimientos: str | None = Query(None),
    include_sin_referidor: bool = Query(True),
    include_pago_total: bool = Query(True),
) -> Response:
    dataset = _get_active_dataset()
    filtered = filter_records(
        dataset["records"],
        only_with_debt=only_with_debt,
        only_overdue=only_overdue,
        vencimientos=_parse_vencimientos_param(vencimientos),
        include_sin_referidor=include_sin_referidor,
    )
    rows = [r for r in filtered if r["referidor"] == referidor]
    if not rows:
        raise HTTPException(status_code=404, detail="No hay registros para este referidor con los filtros actuales.")

    xlsx_bytes = build_excel_bytes(rows, include_pago_total=include_pago_total, sheet_title="Cartera")
    safe_name = _sanitize_filename(referidor)
    date_tag = datetime.now().strftime("%Y-%m-%d")
    filename = f"{safe_name}_{date_tag}.xlsx"

    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": _content_disposition(filename)},
    )


@app.get("/api/download/zip")
def download_all_zip(
    only_with_debt: bool = Query(False),
    only_overdue: bool = Query(False),
    vencimientos: str | None = Query(None),
    include_sin_referidor: bool = Query(True),
    include_pago_total: bool = Query(True),
) -> Response:
    dataset = _get_active_dataset()
    filtered = filter_records(
        dataset["records"],
        only_with_debt=only_with_debt,
        only_overdue=only_overdue,
        vencimientos=_parse_vencimientos_param(vencimientos),
        include_sin_referidor=include_sin_referidor,
    )
    if not filtered:
        raise HTTPException(status_code=404, detail="No hay registros para exportar con los filtros actuales.")

    zip_bytes = build_all_zip_bytes(filtered, include_pago_total=include_pago_total)
    date_tag = datetime.now().strftime("%Y-%m-%d")
    filename = f"Referidores_Segmentados_{date_tag}.zip"

    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={"Content-Disposition": _content_disposition(filename)},
    )


@app.get("/api/download/consolidado")
def download_consolidado(
    only_with_debt: bool = Query(False),
    only_overdue: bool = Query(False),
    vencimientos: str | None = Query(None),
    include_sin_referidor: bool = Query(True),
    include_pago_total: bool = Query(True),
) -> Response:
    dataset = _get_active_dataset()
    filtered = filter_records(
        dataset["records"],
        only_with_debt=only_with_debt,
        only_overdue=only_overdue,
        vencimientos=_parse_vencimientos_param(vencimientos),
        include_sin_referidor=include_sin_referidor,
    )
    if not filtered:
        raise HTTPException(status_code=404, detail="No hay registros para exportar con los filtros actuales.")

    xlsx_bytes = build_excel_bytes(filtered, include_pago_total=include_pago_total, sheet_title="Consolidado")
    date_tag = datetime.now().strftime("%Y-%m-%d")
    filename = f"Consolidado_Referidores_{date_tag}.xlsx"

    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": _content_disposition(filename)},
    )


@app.post("/api/clear")
def clear_session() -> dict[str, Any]:
    global _current_dataset, _last_updated_ts
    with _lock:
        _current_dataset = None
        _last_updated_ts = 0.0
    return {"ok": True, "message": "Datos temporales eliminados de memoria."}


# ==========================================
# SEGUIMIENTO DE REFERIDORES (API DIRECTA)
# ==========================================


class SeguimientoPayload(BaseModel):
    referidor: str = Field(..., min_length=1, max_length=150)
    canal: str = Field(..., min_length=1, max_length=40)
    estado: str = Field(..., min_length=1, max_length=60)
    fecha_respuesta: str = Field(default="", max_length=40)
    cantidad_referidos_morosos: int = Field(..., gt=0)
    monto_minimo_usd: float = Field(..., gt=0)
    observaciones: str = Field(..., min_length=1, max_length=2000)


@app.get("/api/seguimiento/catalogos")
def get_seguimiento_catalogos() -> dict[str, Any]:
    return {
        "configured": sheets_is_configured(),
        "referidores": REFERIDORES_LISTA_CERRADA,
        "canales": CANALES_VALIDOS,
        "estados": ESTADOS_VALIDOS,
    }


@app.get("/api/seguimiento")
def list_seguimientos(referidor: str | None = Query(None)) -> dict[str, Any]:
    try:
        registros = sheets_list_seguimientos(referidor_filter=referidor)
        return {"ok": True, "registros": registros}
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Error al consultar el historial: {exc}") from exc


@app.post("/api/seguimiento")
def create_seguimiento(payload: SeguimientoPayload) -> dict[str, Any]:
    try:
        registro = sheets_save_seguimiento(
            referidor=payload.referidor,
            canal=payload.canal,
            estado=payload.estado,
            fecha_respuesta=payload.fecha_respuesta,
            cantidad_referidos_morosos=payload.cantidad_referidos_morosos,
            monto_minimo_usd=payload.monto_minimo_usd,
            observaciones=payload.observaciones,
        )
        return {
            "ok": True,
            "message": "Registro guardado exitosamente.",
            "registro": registro,
        }
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Error al guardar el registro: {exc}") from exc


# ==========================================
# ENVÍO DE CORREOS POR OUTLOOK (SMTP)
# ==========================================


class ContactPayload(BaseModel):
    referidor: str = Field(..., min_length=1, max_length=150)
    responsable: str = Field(..., min_length=1, max_length=150)
    email: str = Field(..., min_length=5, max_length=150)


class EmailSendPayload(BaseModel):
    fecha_corte: str = Field(..., min_length=4, max_length=30)
    target_emails: list[str] | None = None
    use_demo_data: bool = False


def _get_records_optional() -> list[dict[str, Any]]:
    with _lock:
        if _current_dataset is None:
            return []
        if time.time() - _last_updated_ts > SESSION_TTL_SECONDS:
            return []
        return _current_dataset.get("records", [])


@app.get("/api/emails/contacts")
def get_email_contacts() -> dict[str, Any]:
    smtp = get_smtp_config()
    return {
        "ok": True,
        "smtp_configured": smtp["configured"],
        "smtp_host": smtp["host"],
        "smtp_port": smtp["port"],
        "smtp_user": smtp["user"],
        "contacts": load_contacts(),
    }


@app.post("/api/emails/contacts")
def upsert_email_contact(payload: ContactPayload) -> dict[str, Any]:
    try:
        contacts = add_or_update_contact(payload.referidor, payload.responsable, payload.email)
        return {"ok": True, "contacts": contacts}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/emails/contacts")
def remove_email_contact(referidor: str = Query(...)) -> dict[str, Any]:
    contacts = delete_contact(referidor)
    return {"ok": True, "contacts": contacts}


@app.get("/api/emails/preview")
def preview_email_dispatch(use_demo_data: bool = Query(False)) -> dict[str, Any]:
    records = _get_records_optional()
    preview = build_email_dispatch_preview(records, use_demo_data=use_demo_data)
    smtp = get_smtp_config()
    return {
        "ok": True,
        "smtp_configured": smtp["configured"],
        "smtp_user": smtp["user"],
        "has_loaded_data": len(records) > 0,
        "use_demo_data": use_demo_data,
        "items": preview,
    }


@app.post("/api/emails/send")
def trigger_email_send(payload: EmailSendPayload) -> dict[str, Any]:
    records = _get_records_optional()
    try:
        results = send_emails_batch(
            records=records,
            fecha_corte=payload.fecha_corte,
            target_emails=payload.target_emails,
            use_demo_data=payload.use_demo_data,
        )
        return {"ok": True, "results": results}
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Error en envío de correos: {exc}") from exc


@app.get("/api/emails/logs")
def get_email_logs() -> dict[str, Any]:
    try:
        logs = sheets_list_email_logs()
        return {"ok": True, "logs": logs}
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Error consultando historial de envíos: {exc}") from exc


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
def serve_index() -> FileResponse:
    return FileResponse(
        STATIC_DIR / "index.html",
        headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
    )
