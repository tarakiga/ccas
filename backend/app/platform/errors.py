"""Domain errors raised by platform services; the API layer maps them to HTTP."""


class NotFound(Exception):
    pass


class Conflict(Exception):
    pass


class Forbidden(Exception):
    pass


class InUseError(Exception):
    """Removal refused because something still uses the thing."""

    def __init__(self, uses: list[str], message: str = "in use"):
        super().__init__(message)
        self.uses = uses


class ValidationFailed(Exception):
    def __init__(self, errors: dict[str, str]):
        super().__init__("validation failed")
        self.errors = errors
