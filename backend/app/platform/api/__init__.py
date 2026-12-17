"""The /api/v2 router: every route is authenticated; all but /staff are tenant-scoped.

Mount with ``app.include_router(platform_router, prefix="/api/v2")`` and call
``install_platform_error_handlers(app)``.
"""

from fastapi import APIRouter

from app.platform.api import (
    alerts, audit, items, org, people, staff, views, workflow, workspaces,
)
from app.platform.api.errors import install_platform_error_handlers

platform_router = APIRouter()
for _module in (org, people, workspaces, workflow, items, views, alerts, audit, staff):
    platform_router.include_router(_module.router)

__all__ = ["platform_router", "install_platform_error_handlers"]
