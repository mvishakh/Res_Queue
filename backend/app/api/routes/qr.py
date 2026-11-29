from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.errors import AppError
from app.core.security import OWNER_ONLY, QUEUE_STAFF, StaffContext
from app.services import qr_service
from app.services.qr_service import PublicJoinIn, PublicJoinInfo, PublicJoinOut, QrInfoOut, QrSettingsIn
from app.utils.ratelimit import RateLimiter

router = APIRouter(prefix="/qr", tags=["qr"])
public_router = APIRouter(prefix="/public/join", tags=["public"])

# 5 self-registrations per client IP per 10 minutes, per API instance
join_limiter = RateLimiter(max_events=5, window_seconds=600)


class TooManyRequests(AppError):
    status_code = 429
    code = "rate_limited"


# ---------------------------------------------------------------------------
# QR management (Queue Manager Dashboard) — always scoped to the caller's restaurant
# ---------------------------------------------------------------------------


@router.get("", response_model=QrInfoOut)
def qr_info(ctx: StaffContext = Depends(QUEUE_STAFF), db: Session = Depends(get_db)):
    return qr_service.get_info(db, ctx)[1]


def _download(content: bytes, media_type: str, filename: str, download: bool) -> Response:
    headers = {"Cache-Control": "no-store"}
    if download:
        headers["Content-Disposition"] = f'attachment; filename="{filename}"'
    return Response(content=content, media_type=media_type, headers=headers)


@router.get("/code.svg", response_class=Response)
def qr_svg(download: bool = False, ctx: StaffContext = Depends(QUEUE_STAFF), db: Session = Depends(get_db)):
    restaurant, info = qr_service.get_info(db, ctx)
    return _download(qr_service.render_svg(info.join_url), "image/svg+xml",
                     f"{qr_service.file_stem(restaurant)}-queue-qr.svg", download)


@router.get("/code.png", response_class=Response)
def qr_png(
    download: bool = False,
    scale: int = Query(default=16, ge=4, le=40),
    ctx: StaffContext = Depends(QUEUE_STAFF),
    db: Session = Depends(get_db),
):
    restaurant, info = qr_service.get_info(db, ctx)
    return _download(qr_service.render_png(info.join_url, scale), "image/png",
                     f"{qr_service.file_stem(restaurant)}-queue-qr.png", download)


@router.post("/regenerate", response_model=QrInfoOut)
def regenerate(ctx: StaffContext = Depends(OWNER_ONLY), db: Session = Depends(get_db)):
    """Issue a new registration URL. Previously printed QR codes stop working."""
    return qr_service.regenerate_link(db, ctx)


@router.patch("", response_model=QrInfoOut)
def update_qr_settings(data: QrSettingsIn, ctx: StaffContext = Depends(OWNER_ONLY), db: Session = Depends(get_db)):
    return qr_service.update_settings(db, ctx, data)


# ---------------------------------------------------------------------------
# Public self-registration (opened by scanning the QR code)
# ---------------------------------------------------------------------------


@public_router.get("/{join_code}", response_model=PublicJoinInfo)
def join_info(join_code: str, db: Session = Depends(get_db)):
    return qr_service.public_info(db, join_code)


@public_router.post("/{join_code}", response_model=PublicJoinOut, status_code=status.HTTP_201_CREATED)
def join(join_code: str, data: PublicJoinIn, request: Request, db: Session = Depends(get_db)):
    client = request.client.host if request.client else "unknown"
    if not join_limiter.allow(f"{client}:{join_code.lower()}"):
        raise TooManyRequests("Too many registrations from this device. Please wait a few minutes or see the host.")
    return qr_service.public_join(db, join_code, data)
