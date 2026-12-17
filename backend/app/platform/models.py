"""Registry of every platform model module, so PlatformBase.metadata is complete.

Import this module (Alembic env, tests) to register all platform tables.
Add each new platform model module here.
"""

from app.platform.db import PlatformBase  # noqa: F401
from app.platform.tenancy import models as tenancy_models  # noqa: F401
from app.platform.org import models as org_models  # noqa: F401
from app.platform.audit import models as audit_models  # noqa: F401
from app.platform.workspaces import models as workspaces_models  # noqa: F401
from app.platform.workflow import models as workflow_models  # noqa: F401
from app.platform.items import models as items_models  # noqa: F401
from app.platform.escalation import models as escalation_models  # noqa: F401
