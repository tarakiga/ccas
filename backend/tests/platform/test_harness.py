from sqlalchemy import text


def test_runtime_role_cannot_bypass_rls(app_engine):
    with app_engine.connect() as conn:
        row = conn.execute(
            text("SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user")
        ).one()
    assert tuple(row) == (False, False)


def test_container_image_installs_platform_requirements():
    """The image needs the platform packages, including time-zone data (slim images lack it)."""
    from pathlib import Path

    backend = Path(__file__).resolve().parents[2]
    dockerfile = (backend / "Dockerfile").read_text()
    assert "COPY requirements-platform.txt" in dockerfile
    assert "pip install --no-cache-dir -r requirements-platform.txt" in dockerfile
    lines = (backend / "requirements-platform.txt").read_text().splitlines()
    assert any(line.startswith("tzdata==") for line in lines)
