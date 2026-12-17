"""Route class owning the request's database sessions."""

from typing import Callable

from fastapi import Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.routing import APIRoute, APIRouter

from app.platform.auth.identity import SESSION_STATE


class PlatformRoute(APIRoute):
    """Commit the request's sessions when the handler succeeded; always close them.

    Sessions are registered by ``request_session`` (``tenant_session`` and the
    staff session) in a list this route puts on ``request.state``. The commit
    and the close happen here rather than in the dependency's teardown because
    FastAPI changed when yield-dependency teardown runs (0.104: after the
    response is sent; 0.106+: before the route returns). Owning the lifecycle
    here keeps one rule in every version: a response with status < 400 commits;
    an error response, or an exception from the handler or from the commit
    itself, leaves the work uncommitted and the close rolls it back.
    """

    def get_route_handler(self) -> Callable:
        handler = super().get_route_handler()

        async def route(request: Request) -> Response:
            sessions: list = []
            setattr(request.state, SESSION_STATE, sessions)
            try:
                response = await handler(request)
                if response.status_code < 400:
                    for session in sessions:
                        await run_in_threadpool(session.commit)
                return response
            finally:
                setattr(request.state, SESSION_STATE, None)
                for session in sessions:
                    await run_in_threadpool(session.close)

        return route


def platform_api_router(**kwargs) -> APIRouter:
    return APIRouter(route_class=PlatformRoute, **kwargs)
