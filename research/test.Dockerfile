# Isolated offline sources and delayed provider fixture.
FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:latest /uv /bin/
WORKDIR /app
ENV UV_LINK_MODE=copy PYTHONUNBUFFERED=1 UV_NO_PROGRESS=true OTEL_SDK_DISABLED=true CREWAI_DISABLE_TELEMETRY=true
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-install-project
ENV PATH="/app/.venv/bin:$PATH"
COPY app ./app
COPY test_*.py ./
