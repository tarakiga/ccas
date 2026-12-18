"""Development sign-in: /api/v2/dev/token. Debug only.

``POST /dev/token {email}`` returns an HS256 token (``iss: "platform-dev"``,
``sub: "dev|<email>"``, verified email, 12 hours) for local development and
end-to-end tests. The route exists only while ``DEBUG`` and ``DEV_AUTH_SECRET``
are both set: the router is always included but every request is answered 404
otherwise, checked at request time so a settings change takes effect without a
restart and nothing is exposed when the condition is false. The token signs in
through the normal ``current_person`` rules; the organisation still comes only
from the host.
"""

import re

from fastapi import Depends, HTTPException, status

from app.platform.api import schemas as sc
from app.platform.api.routing import platform_api_router
from app.platform.auth.identity import dev_auth_enabled, issue_dev_token
from app.platform.errors import ValidationFailed

_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def dev_only() -> None:
    if not dev_auth_enabled():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not Found")


router = platform_api_router(
    prefix="/dev", tags=["platform: development"], include_in_schema=False,
    dependencies=[Depends(dev_only)],
)


@router.post("/token", response_model=sc.DevTokenOut)
def dev_token(body: sc.DevTokenIn) -> sc.DevTokenOut:
    email = body.email.strip()
    if not _EMAIL.match(email) or len(email) > 320:
        raise ValidationFailed({"email": "Enter a valid email address"})
    return sc.DevTokenOut(access_token=issue_dev_token(email))
