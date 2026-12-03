FROM python:3.12-slim

WORKDIR /app

RUN pip install --no-cache-dir uv

COPY pyproject.toml uv.lock* ./
RUN uv sync --frozen --no-dev || uv sync --no-dev

COPY alembic.ini ./
COPY alembic ./alembic
COPY alembic_app ./alembic_app
COPY app ./app
COPY scripts ./scripts

# Never run the API as root.
RUN useradd --create-home --uid 10001 organum && mkdir -p /app/data && chown -R organum /app/data
USER organum

# The startup checks must know the API listens on every interface.
ENV ORGANUM_BIND_HOST=0.0.0.0
EXPOSE 8000

CMD [".venv/bin/uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]

