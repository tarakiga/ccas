"""Mapping platform errors to HTTP responses.

``install_platform_error_handlers`` also gives FastAPI's own request
validation errors the platform shape (``{"errors": {field: message}}``) on
``/api/v2`` only, and turns a database ``IntegrityError`` there (a race the
services' own checks could not see) into 409 ``{"detail": ...}``; every other
path keeps the handler that was installed before.
"""

import logging

from fastapi import FastAPI, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError

from app.platform.errors import Conflict, Forbidden, InUseError, NotFound, ValidationFailed
from app.platform.staff.identity_provider import IdentityProviderUnavailable

logger = logging.getLogger(__name__)

PREFIX = "/api/v2"

_SECTIONS = {"body", "query", "path", "header", "cookie"}


def _field(loc) -> str:
    parts = [str(p) for p in loc]
    if parts and parts[0] in _SECTIONS:
        parts = parts[1:]
    return ".".join(parts) or "request"


def validation_errors(exc: RequestValidationError) -> dict[str, str]:
    errors: dict[str, str] = {}
    for error in exc.errors():
        errors.setdefault(_field(error.get("loc", ())), str(error.get("msg", "Invalid value")))
    return errors


def _detail(exc: Exception, default: str) -> str:
    return str(exc) or default


async def _not_found(request: Request, exc: NotFound) -> JSONResponse:
    return JSONResponse(status_code=404, content={"detail": _detail(exc, "Not found")})


async def _forbidden(request: Request, exc: Forbidden) -> JSONResponse:
    return JSONResponse(status_code=403, content={"detail": _detail(exc, "Forbidden")})


async def _conflict(request: Request, exc: Conflict) -> JSONResponse:
    return JSONResponse(status_code=409, content={"detail": _detail(exc, "Conflict")})


async def _in_use(request: Request, exc: InUseError) -> JSONResponse:
    return JSONResponse(
        status_code=409, content={"detail": _detail(exc, "In use"), "uses": list(exc.uses)}
    )


async def _validation_failed(request: Request, exc: ValidationFailed) -> JSONResponse:
    return JSONResponse(status_code=422, content={"errors": dict(exc.errors)})


async def _provider_unavailable(request: Request, exc: IdentityProviderUnavailable) -> JSONResponse:
    logger.warning("identity provider unavailable on %s %s: %s: %s", request.method,
                   request.url.path, type(exc).__name__, exc)
    return JSONResponse(status_code=502, content={"detail": "Identity provider unavailable"})


def _is_platform(request: Request) -> bool:
    path = request.url.path
    return path == PREFIX or path.startswith(PREFIX + "/")


def install_platform_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(NotFound, _not_found)
    app.add_exception_handler(Forbidden, _forbidden)
    app.add_exception_handler(Conflict, _conflict)
    app.add_exception_handler(InUseError, _in_use)
    app.add_exception_handler(ValidationFailed, _validation_failed)
    app.add_exception_handler(IdentityProviderUnavailable, _provider_unavailable)

    previous = app.exception_handlers.get(
        RequestValidationError, request_validation_exception_handler
    )

    async def request_validation(request: Request, exc: RequestValidationError):
        if _is_platform(request):
            return JSONResponse(status_code=422, content={"errors": validation_errors(exc)})
        return await previous(request, exc)

    app.add_exception_handler(RequestValidationError, request_validation)

    previous_integrity = app.exception_handlers.get(IntegrityError)

    async def integrity(request: Request, exc: IntegrityError):
        if _is_platform(request):
            # Class and constraint only: the driver's message can carry row values.
            orig = getattr(exc, "orig", None)
            constraint = getattr(getattr(orig, "diag", None), "constraint_name", None)
            logger.warning("integrity error on %s %s: %s (%s, constraint %s)", request.method,
                           request.url.path, type(exc).__name__, type(orig).__name__, constraint)
            return JSONResponse(
                status_code=409, content={"detail": "That conflicts with existing data"}
            )
        if previous_integrity is not None:
            return await previous_integrity(request, exc)
        raise exc

    app.add_exception_handler(IntegrityError, integrity)
