"""Restaurant branding. Every staff member's dashboard reads its restaurant's theme;
only owners change it. The restaurant always comes from the verified membership."""

from typing import Literal

from fastapi import APIRouter, Depends, File, UploadFile
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import ANY_STAFF, OWNER_ONLY, StaffContext
from app.schemas.branding import BrandingIn, BrandingSettingsOut
from app.services import branding_service as svc

router = APIRouter(prefix="/branding", tags=["branding"])

AssetKind = Literal["logo", "favicon"]


@router.get("", response_model=BrandingSettingsOut)
def get_branding(ctx: StaffContext = Depends(ANY_STAFF), db: Session = Depends(get_db)):
    return svc.get_for_staff(db, ctx)


@router.put("", response_model=BrandingSettingsOut)
def update_branding(data: BrandingIn, ctx: StaffContext = Depends(OWNER_ONLY), db: Session = Depends(get_db)):
    return svc.update(db, ctx, data)


@router.post("/{kind}", response_model=BrandingSettingsOut)
async def upload_asset(
    kind: AssetKind,
    file: UploadFile = File(...),
    ctx: StaffContext = Depends(OWNER_ONLY),
    db: Session = Depends(get_db),
):
    content = await file.read(svc.ASSETS[kind][1] + 1)
    return svc.upload_asset(db, ctx, kind, content, file.content_type or "")


@router.delete("/{kind}", response_model=BrandingSettingsOut)
def remove_asset(kind: AssetKind, ctx: StaffContext = Depends(OWNER_ONLY), db: Session = Depends(get_db)):
    return svc.remove_asset(db, ctx, kind)
