"""The /api/v2 router.

Every route is authenticated and all but /staff are tenant-scoped, except
``/public`` (no sign-in: branding before sign-in) and ``/dev`` (debug-only
development sign-in; answers 404 unless ``DEBUG`` and ``DEV_AUTH_SECRET``).

Mount with ``app.include_router(platform_router, prefix="/api/v2")`` and call
``install_platform_error_handlers(app)``.
"""

from fastapi import APIRouter

from app.platform.api import (
    alerts, audit, dev, items, org, people, public, staff, views, workflow, workspaces,
)
from app.platform.api.errors import install_platform_error_handlers

platform_router = APIRouter()
for _module in (
    public, dev, org, people, workspaces, workflow, items, views, alerts, audit, staff,
):
    platform_router.include_router(_module.router)

__all__ = ["platform_router", "install_platform_error_handlers"]
