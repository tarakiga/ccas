"""Organisation settings, branches, departments, roles and option lists."""

import uuid

from fastapi import Depends, Response, status
from sqlalchemy.orm import Session

from app.platform.api import schemas as sc
from app.platform.api.routing import platform_api_router
from app.platform.auth.identity import actor_for, current_person, tenant_session
from app.platform.auth.levels import require
from app.platform.org import service
from app.platform.org.models import Person
from app.platform.tenancy import service as tenancy

router = platform_api_router()
ADMIN = require("admin")


# --- organisation settings --------------------------------------------------------------------


# Everyone in the organisation reads its settings (the web app's session needs its time zone,
# working week and formats); only an administrator changes them.
@router.get("/organisation", response_model=sc.OrganisationOut, tags=["platform: organisation"])
def get_organisation(
    person: Person = Depends(current_person), s: Session = Depends(tenant_session)
):
    return tenancy.current_organisation(s)


@router.put("/organisation", response_model=sc.OrganisationOut, tags=["platform: organisation"])
def put_organisation(
    body: sc.OrganisationUpdate, person: Person = Depends(ADMIN),
    s: Session = Depends(tenant_session),
):
    return tenancy.update_organisation(
        s, actor=actor_for(person), changes=body.model_dump(exclude_unset=True)
    )


# --- branches ---------------------------------------------------------------------------------


@router.get("/branches", response_model=list[sc.BranchOut], tags=["platform: organisation"])
def list_branches(
    include_archived: bool = False, person: Person = Depends(current_person),
    s: Session = Depends(tenant_session),
):
    return service.list_branches(s, include_archived=include_archived)


@router.post("/branches", response_model=sc.BranchOut, status_code=status.HTTP_201_CREATED,
             tags=["platform: organisation"])
def create_branch(
    body: sc.BranchIn, person: Person = Depends(ADMIN), s: Session = Depends(tenant_session)
):
    return service.create_branch(
        s, actor=actor_for(person), name=body.name, kind=body.kind, city=body.city
    )


@router.put("/branches/{branch_id}", response_model=sc.BranchOut,
            tags=["platform: organisation"])
def update_branch(
    branch_id: uuid.UUID, body: sc.BranchIn, person: Person = Depends(ADMIN),
    s: Session = Depends(tenant_session),
):
    return service.update_branch(
        s, branch_id, actor=actor_for(person), name=body.name, kind=body.kind, city=body.city
    )


@router.post("/branches/{branch_id}/archive", response_model=sc.BranchOut,
             tags=["platform: organisation"])
def archive_branch(
    branch_id: uuid.UUID, person: Person = Depends(ADMIN), s: Session = Depends(tenant_session)
):
    return service.archive_branch(s, branch_id, actor=actor_for(person))


# --- departments ------------------------------------------------------------------------------


@router.get("/departments", response_model=list[sc.DepartmentOut],
            tags=["platform: organisation"])
def list_departments(person: Person = Depends(current_person), s: Session = Depends(tenant_session)):
    return service.list_departments(s)


@router.post("/departments", response_model=sc.DepartmentOut,
             status_code=status.HTTP_201_CREATED, tags=["platform: organisation"])
def create_department(
    body: sc.DepartmentIn, person: Person = Depends(ADMIN), s: Session = Depends(tenant_session)
):
    return service.create_department(s, actor=actor_for(person), name=body.name)


@router.put("/departments/{department_id}", response_model=sc.DepartmentOut,
            tags=["platform: organisation"])
def rename_department(
    department_id: uuid.UUID, body: sc.DepartmentIn, person: Person = Depends(ADMIN),
    s: Session = Depends(tenant_session),
):
    return service.rename_department(s, department_id, actor=actor_for(person), name=body.name)


@router.put("/departments/{department_id}/head", response_model=sc.DepartmentOut,
            tags=["platform: organisation"])
def set_department_head(
    department_id: uuid.UUID, body: sc.DepartmentHeadIn, person: Person = Depends(ADMIN),
    s: Session = Depends(tenant_session),
):
    return service.set_department_head(s, department_id, body.person_id, actor=actor_for(person))


@router.delete("/departments/{department_id}", status_code=status.HTTP_204_NO_CONTENT,
               tags=["platform: organisation"])
def remove_department(
    department_id: uuid.UUID, person: Person = Depends(ADMIN),
    s: Session = Depends(tenant_session),
):
    service.remove_department(s, department_id, actor=actor_for(person))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- roles ------------------------------------------------------------------------------------


@router.get("/roles", response_model=list[sc.RoleOut], tags=["platform: organisation"])
def list_roles(person: Person = Depends(current_person), s: Session = Depends(tenant_session)):
    return service.list_roles(s)


@router.post("/roles", response_model=sc.RoleOut, status_code=status.HTTP_201_CREATED,
             tags=["platform: organisation"])
def create_role(body: sc.RoleIn, person: Person = Depends(ADMIN), s: Session = Depends(tenant_session)):
    return service.create_role(
        s, actor=actor_for(person), department_id=body.department_id, name=body.name,
        level=body.level,
    )


@router.put("/roles/{role_id}", response_model=sc.RoleOut, tags=["platform: organisation"])
def update_role(
    role_id: uuid.UUID, body: sc.RoleIn, person: Person = Depends(ADMIN),
    s: Session = Depends(tenant_session),
):
    return service.update_role(
        s, role_id, actor=actor_for(person), department_id=body.department_id, name=body.name,
        level=body.level,
    )


@router.delete("/roles/{role_id}", status_code=status.HTTP_204_NO_CONTENT,
               tags=["platform: organisation"])
def remove_role(
    role_id: uuid.UUID, person: Person = Depends(ADMIN), s: Session = Depends(tenant_session)
):
    service.remove_role(s, role_id, actor=actor_for(person))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- option lists -----------------------------------------------------------------------------


def _option_list_out(option_list, values) -> sc.OptionListOut:
    out = sc.OptionListOut.model_validate(option_list)
    out.values = [sc.OptionValueOut.model_validate(v) for v in values]
    return out


@router.get("/option-lists", response_model=list[sc.OptionListOut],
            tags=["platform: organisation"])
def list_option_lists(
    person: Person = Depends(current_person), s: Session = Depends(tenant_session)
):
    return [_option_list_out(ol, values) for ol, values in service.list_option_lists(s)]


@router.post("/option-lists", response_model=sc.OptionListOut,
             status_code=status.HTTP_201_CREATED, tags=["platform: organisation"])
def create_option_list(
    body: sc.OptionListIn, person: Person = Depends(ADMIN), s: Session = Depends(tenant_session)
):
    option_list = service.create_option_list(
        s, actor=actor_for(person), name=body.name, values=body.values
    )
    return _option_list_out(option_list, service.option_values(s, option_list.id))


@router.put("/option-lists/{list_id}", response_model=sc.OptionListOut,
            tags=["platform: organisation"])
def rename_option_list(
    list_id: uuid.UUID, body: sc.OptionListRename, person: Person = Depends(ADMIN),
    s: Session = Depends(tenant_session),
):
    option_list = service.rename_option_list(s, list_id, body.name, actor=actor_for(person))
    return _option_list_out(option_list, service.option_values(s, option_list.id))


@router.post("/option-lists/{list_id}/values", response_model=sc.OptionValueOut,
             status_code=status.HTTP_201_CREATED, tags=["platform: organisation"])
def add_option_value(
    list_id: uuid.UUID, body: sc.OptionValueIn, person: Person = Depends(ADMIN),
    s: Session = Depends(tenant_session),
):
    return service.add_option_value(
        s, list_id, actor=actor_for(person), label=body.label, colour=body.colour
    )


@router.put("/option-values/{value_id}", response_model=sc.OptionValueOut,
            tags=["platform: organisation"])
def update_option_value(
    value_id: uuid.UUID, body: sc.OptionValueUpdate, person: Person = Depends(ADMIN),
    s: Session = Depends(tenant_session),
):
    colour = body.colour if "colour" in body.model_fields_set else service.KEEP
    return service.update_option_value(
        s, value_id, actor=actor_for(person), label=body.label, position=body.position,
        colour=colour,
    )


@router.post("/option-values/{value_id}/archive", response_model=sc.OptionValueOut,
             tags=["platform: organisation"])
def archive_option_value(
    value_id: uuid.UUID, person: Person = Depends(ADMIN), s: Session = Depends(tenant_session)
):
    return service.archive_option_value(s, value_id, actor=actor_for(person))
