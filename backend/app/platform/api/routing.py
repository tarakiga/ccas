"""Route class committing the request's tenant session before the response is sent."""

from typing import Callable

from fastapi import Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.routing import APIRoute, APIRouter

from app.platform.auth.identity import SESSION_STATE


class PlatformRoute(APIRoute):
    """Commit the per-request session when the handler succeeded.

    The session is closed (and anything uncommitted rolled back) by the
    ``tenant_session`` dependency afterwards; an exception raised by the handler
    or by the commit never reaches the commit, so the work is rolled back.
    """

    def get_route_handler(self) -> Callable:
        handler = super().get_route_handler()

        async def route(request: Request) -> Response:
            response = await handler(request)
            session = getattr(request.state, SESSION_STATE, None)
            if session is not None and response.status_code < 400:
                await run_in_threadpool(session.commit)
            return response

        return route


def platform_api_router() -> APIRouter:
    return APIRouter(route_class=PlatformRoute)
