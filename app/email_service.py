from __future__ import annotations

import json
import os
import smtplib
import ssl
import threading
from collections import defaultdict
from datetime import datetime
from email.message import EmailMessage
from pathlib import Path
from typing import Any

from app.processor import _sanitize_filename, build_excel_bytes
from app.sheets_service import (
    VET_TZ,
    get_emails_sent_today,
    log_email_send,
    normalize_key,
)

CONTACTS_FILE = Path(__file__).resolve().parent / "email_contacts.json"

_email_lock = threading.Lock()
_contacts_cache: list[dict[str, str]] | None = None
_local_sent_today: dict[str, set[str]] = defaultdict(set)  # {"YYYY-MM-DD": {"a@b.com"}}


def load_contacts() -> list[dict[str, str]]:
    global _contacts_cache
    with _email_lock:
        if _contacts_cache is not None:
            return [dict(c) for c in _contacts_cache]
        if CONTACTS_FILE.is_file():
            raw = json.loads(CONTACTS_FILE.read_text(encoding="utf-8"))
            items = raw.get("contactos", []) if isinstance(raw, dict) else raw
            cleaned = [
                {
                    "referidor": str(c.get("referidor", "")).strip(),
                    "responsable": str(c.get("responsable", "")).strip(),
                    "email": str(c.get("email", "")).strip().lower(),
                }
                for c in items
                if c.get("referidor") and c.get("email")
            ]
            _contacts_cache = cleaned
            return [dict(c) for c in _contacts_cache]
        _contacts_cache = []
        return []


def add_or_update_contact(referidor: str, responsable: str, email: str) -> list[dict[str, str]]:
    global _contacts_cache
    ref_clean = referidor.strip()
    resp_clean = responsable.strip() or ref_clean
    email_clean = email.strip().lower()
    if not ref_clean or not email_clean or "@" not in email_clean:
        raise ValueError("Referidor y correo electrónico válido son obligatorios.")

    contacts = load_contacts()
    ref_key = normalize_key(ref_clean)
    updated = False
    for c in contacts:
        if normalize_key(c["referidor"]) == ref_key:
            c["referidor"] = ref_clean
            c["responsable"] = resp_clean
            c["email"] = email_clean
            updated = True
            break
    if not updated:
        contacts.append({"referidor": ref_clean, "responsable": resp_clean, "email": email_clean})

    with _email_lock:
        _contacts_cache = contacts
        try:
            CONTACTS_FILE.write_text(
                json.dumps({"contactos": contacts}, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
        except Exception:
            pass
    return [dict(c) for c in contacts]


def delete_contact(referidor: str) -> list[dict[str, str]]:
    global _contacts_cache
    ref_key = normalize_key(referidor)
    contacts = [c for c in load_contacts() if normalize_key(c["referidor"]) != ref_key]
    with _email_lock:
        _contacts_cache = contacts
        try:
            CONTACTS_FILE.write_text(
                json.dumps({"contactos": contacts}, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
        except Exception:
            pass
    return [dict(c) for c in contacts]


def get_smtp_config() -> dict[str, Any]:
    host = os.getenv("SMTP_HOST", "mail.bovem-capital.com").strip() or "mail.bovem-capital.com"
    port_str = os.getenv("SMTP_PORT", "465").strip() or "465"
    user = os.getenv("SMTP_USER", "").strip()
    password = os.getenv("SMTP_PASSWORD", "").strip()
    from_name = os.getenv("SMTP_FROM_NAME", "Info - Bovem Capital").strip() or "Info - Bovem Capital"
    use_ssl = os.getenv("SMTP_USE_SSL", "false").strip().lower() in ("1", "true", "yes")
    try:
        port = int(port_str)
    except ValueError:
        port = 587
    return {
        "configured": bool(user and password),
        "host": host,
        "port": port,
        "user": user,
        "password": password,
        "from_name": from_name,
        "use_ssl": use_ssl or port == 465,
    }


def _build_demo_records_for_contacts(contacts: list[dict[str, str]]) -> list[dict[str, Any]]:
    """Generate sample client rows for test contacts so the user can test Outlook delivery end-to-end."""
    demo_templates = [
        ("V18371354", "Carlos Mendoza", "04141234567", "cmendoza@ejemplo.com", 425.50, 950.00, "0-30D"),
        ("V21456789", "María Fernanda Rojas", "04249876543", "mrojas@ejemplo.com", 810.25, 1620.00, "Venc. 60"),
        ("V15223344", "Luis Eduardo Pérez", "04125556677", "lperez@ejemplo.com", 315.00, 630.00, "Venc. 30"),
    ]
    records: list[dict[str, Any]] = []
    for idx, c in enumerate(contacts):
        ref_name = c["referidor"]
        for j, tpl in enumerate(demo_templates):
            doc, nombre, tel, mail, pmin, ptot, venc = tpl
            mult = 1.0 + (idx * 0.25) + (j * 0.1)
            records.append(
                {
                    "documento": f"{doc}",
                    "nombre": f"{nombre} (Prueba)",
                    "telefono": tel,
                    "email": mail,
                    "pago_minimo_bs": 0.0,
                    "pago_minimo_usd": round(pmin * mult, 2),
                    "pago_total_bs": 0.0,
                    "pago_total_usd": round(ptot * mult, 2),
                    "tipo_vencimiento": venc,
                    "referidor": ref_name,
                }
            )
    return records


def _get_combined_sent_today() -> set[str]:
    today_str = datetime.now(VET_TZ).strftime("%Y-%m-%d")
    sent = set(_local_sent_today.get(today_str, set()))
    try:
        sent |= get_emails_sent_today()
    except Exception:
        pass
    return sent


def build_email_dispatch_preview(
    records: list[dict[str, Any]] | None,
    use_demo_data: bool = False,
) -> list[dict[str, Any]]:
    """
    Group contacts by email address so each responsable receives ONE consolidated email
    with ALL their associated referidores and clients.
    """
    contacts = load_contacts()
    sent_today = _get_combined_sent_today()

    source_records = records or []
    if use_demo_data:
        source_records = _build_demo_records_for_contacts(contacts)

    # Index records by normalized referidor key (only clients with pago_minimo_usd > 0)
    recs_by_ref: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for rec in source_records:
        if rec.get("pago_minimo_usd", 0) > 0:
            recs_by_ref[normalize_key(rec.get("referidor", ""))].append(rec)

    # Group contacts by email
    groups_by_email: dict[str, dict[str, Any]] = {}
    for c in contacts:
        email = c["email"].lower()
        if email not in groups_by_email:
            groups_by_email[email] = {
                "email": email,
                "responsable": c["responsable"] or c["referidor"],
                "referidores": [],
                "records": [],
            }
        g = groups_by_email[email]
        if c["referidor"] not in g["referidores"]:
            g["referidores"].append(c["referidor"])
        ref_records = recs_by_ref.get(normalize_key(c["referidor"]), [])
        g["records"].extend(ref_records)

    preview: list[dict[str, Any]] = []
    for email, g in groups_by_email.items():
        recs = g["records"]
        total_monto = round(sum(r["pago_minimo_usd"] for r in recs), 2)
        already_sent = email in sent_today
        preview.append(
            {
                "email": email,
                "responsable": g["responsable"],
                "referidores": g["referidores"],
                "cantidad_usuarios": len(recs),
                "monto_total_usd": total_monto,
                "enviado_hoy": already_sent,
                "puede_enviar": (len(recs) > 0) and (not already_sent),
            }
        )

    return preview


def _format_usd(amount: float) -> str:
    return f"${amount:,.2f}"


def _build_email_message(
    *,
    smtp_cfg: dict[str, Any],
    to_email: str,
    responsable: str,
    referidores: list[str],
    fecha_corte: str,
    cantidad_usuarios: int,
    monto_total_usd: float,
    attachment_bytes: bytes,
    attachment_name: str,
) -> EmailMessage:
    monto_fmt = _format_usd(monto_total_usd)
    refs_line_txt = ""
    refs_line_html = ""
    if len(referidores) > 1:
        refs_joined = ", ".join(referidores)
        refs_line_txt = f"- Referidores incluidos: {refs_joined}\n"
        refs_line_html = f"<li><strong>Referidores incluidos:</strong> {refs_joined}</li>"

    subject_refs = referidores[0] if len(referidores) == 1 else f"{responsable} ({len(referidores)} referidores)"
    subject = f"Reporte de Morosidad — {subject_refs} | Corte al {fecha_corte}"

    plain_body = (
        f"Hola {responsable},\n\n"
        f"Te comparto el reporte actualizado con la data de morosidad correspondiente a los usuarios asociados a tu gestión. "
        f"El objetivo es que puedas realizar el seguimiento preventivo y acompañarlos en la regularización de sus pagos.\n\n"
        f"Detalle del reporte:\n"
        f"- Corte al: {fecha_corte}\n"
        f"- Total de usuarios con saldo pendiente: {cantidad_usuarios}\n"
        f"- Monto total vencido: {monto_fmt}\n"
        f"{refs_line_txt}\n"
        f"Adjunto encontrarás el listado detallado con el estatus de cada cliente. Agradezco mucho tu apoyo con este seguimiento "
        f"para mantener nuestra cartera al día. Si necesitas algún dato adicional o apoyo con algún caso en particular, quedo a tu disposición.\n\n"
        f"Saludos cordiales,\n"
        f"{smtp_cfg['from_name']}\n"
    )

    html_body = f"""<!DOCTYPE html>
<html lang="es">
<body style="font-family: Calibri, Arial, sans-serif; color: #1e293b; line-height: 1.55; max-width: 640px;">
  <p>Hola <strong>{responsable}</strong>,</p>
  <p>
    Te comparto el reporte actualizado con la data de morosidad correspondiente a los usuarios asociados a tu gestión.
    El objetivo es que puedas realizar el seguimiento preventivo y acompañarlos en la regularización de sus pagos.
  </p>
  <div style="background: #f8fafc; border-left: 4px solid #2b4c7e; padding: 14px 18px; border-radius: 6px; margin: 16px 0;">
    <p style="margin: 0 0 8px 0; font-weight: bold; color: #2b4c7e;">Detalle del reporte:</p>
    <ul style="margin: 0; padding-left: 20px;">
      <li><strong>Corte al:</strong> {fecha_corte}</li>
      <li><strong>Total de usuarios con saldo pendiente:</strong> {cantidad_usuarios}</li>
      <li><strong>Monto total vencido:</strong> {monto_fmt}</li>
      {refs_line_html}
    </ul>
  </div>
  <p>
    Adjunto encontrarás el listado detallado con el estatus de cada cliente. Agradezco mucho tu apoyo con este seguimiento
    para mantener nuestra cartera al día. Si necesitas algún dato adicional o apoyo con algún caso en particular, quedo a tu disposición.
  </p>
  <p style="margin-top: 20px;">
    Saludos cordiales,<br/>
    <strong>{smtp_cfg['from_name']}</strong>
  </p>
</body>
</html>"""

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = f"{smtp_cfg['from_name']} <{smtp_cfg['user']}>"
    msg["To"] = to_email
    msg.set_content(plain_body)
    msg.add_alternative(html_body, subtype="html")
    msg.add_attachment(
        attachment_bytes,
        maintype="application",
        subtype="vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename=attachment_name,
    )
    return msg


def _send_smtp(smtp_cfg: dict[str, Any], msg: EmailMessage) -> None:
    context = ssl.create_default_context()
    if smtp_cfg["use_ssl"]:
        with smtplib.SMTP_SSL(smtp_cfg["host"], smtp_cfg["port"], timeout=30, context=context) as server:
            server.login(smtp_cfg["user"], smtp_cfg["password"])
            server.send_message(msg)
    else:
        with smtplib.SMTP(smtp_cfg["host"], smtp_cfg["port"], timeout=30) as server:
            server.ehlo()
            server.starttls(context=context)
            server.ehlo()
            server.login(smtp_cfg["user"], smtp_cfg["password"])
            server.send_message(msg)


def send_emails_batch(
    *,
    records: list[dict[str, Any]] | None,
    fecha_corte: str,
    target_emails: list[str] | None = None,
    use_demo_data: bool = False,
) -> list[dict[str, Any]]:
    smtp_cfg = get_smtp_config()
    if not smtp_cfg["configured"]:
        raise RuntimeError(
            "Faltan las variables de entorno SMTP_USER y SMTP_PASSWORD en Render para enviar correos."
        )

    contacts = load_contacts()
    sent_today = _get_combined_sent_today()
    today_str = datetime.now(VET_TZ).strftime("%Y-%m-%d")
    corte_clean = fecha_corte.strip() or today_str

    source_records = records or []
    if use_demo_data:
        source_records = _build_demo_records_for_contacts(contacts)

    recs_by_ref: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for rec in source_records:
        if rec.get("pago_minimo_usd", 0) > 0:
            recs_by_ref[normalize_key(rec.get("referidor", ""))].append(rec)

    # Group by email
    groups: dict[str, dict[str, Any]] = {}
    for c in contacts:
        email = c["email"].lower()
        if email not in groups:
            groups[email] = {
                "email": email,
                "responsable": c["responsable"] or c["referidor"],
                "referidores": [],
                "records": [],
            }
        g = groups[email]
        if c["referidor"] not in g["referidores"]:
            g["referidores"].append(c["referidor"])
        g["records"].extend(recs_by_ref.get(normalize_key(c["referidor"]), []))

    target_set = {e.strip().lower() for e in target_emails} if target_emails else None
    results: list[dict[str, Any]] = []

    for email, g in groups.items():
        if target_set is not None and email not in target_set:
            continue

        recs = g["records"]
        responsable = g["responsable"]
        referidores = g["referidores"]
        monto_total = round(sum(r["pago_minimo_usd"] for r in recs), 2)

        if email in sent_today:
            results.append(
                {
                    "email": email,
                    "responsable": responsable,
                    "referidores": referidores,
                    "status": "OMITIDO",
                    "detail": "Ya se envió un correo a este destinatario hoy.",
                }
            )
            continue

        if not recs:
            results.append(
                {
                    "email": email,
                    "responsable": responsable,
                    "referidores": referidores,
                    "status": "OMITIDO",
                    "detail": "Sin usuarios con saldo pendiente para enviar.",
                }
            )
            continue

        safe_name = _sanitize_filename(responsable)
        attachment_name = f"Reporte_Morosidad_{safe_name}_{corte_clean}.xlsx"
        xlsx_bytes = build_excel_bytes(recs, include_pago_total=False, sheet_title="Cartera")

        msg = _build_email_message(
            smtp_cfg=smtp_cfg,
            to_email=email,
            responsable=responsable,
            referidores=referidores,
            fecha_corte=corte_clean,
            cantidad_usuarios=len(recs),
            monto_total_usd=monto_total,
            attachment_bytes=xlsx_bytes,
            attachment_name=attachment_name,
        )

        try:
            _send_smtp(smtp_cfg, msg)
            sent_today.add(email)
            _local_sent_today[today_str].add(email)

            log_rec = log_email_send(
                fecha_corte=corte_clean,
                responsable=responsable,
                email=email,
                referidores=referidores,
                cantidad_usuarios=len(recs),
                monto_total_usd=monto_total,
                archivo_adjunto=attachment_name,
                estado_envio="ENVIADO",
                detalle="Envío exitoso" + (" (Prueba)" if use_demo_data else ""),
            )
            results.append(
                {
                    "email": email,
                    "responsable": responsable,
                    "referidores": referidores,
                    "status": "ENVIADO",
                    "detail": "Correo enviado correctamente.",
                    "log": log_rec,
                }
            )
        except Exception as exc:
            log_rec = log_email_send(
                fecha_corte=corte_clean,
                responsable=responsable,
                email=email,
                referidores=referidores,
                cantidad_usuarios=len(recs),
                monto_total_usd=monto_total,
                archivo_adjunto=attachment_name,
                estado_envio="ERROR",
                detalle=str(exc),
            )
            results.append(
                {
                    "email": email,
                    "responsable": responsable,
                    "referidores": referidores,
                    "status": "ERROR",
                    "detail": str(exc),
                    "log": log_rec,
                }
            )

    return results
