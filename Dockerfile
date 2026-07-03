# QA-Agent-Backend — FastAPI BFF (reference-style image)
# Build: docker build -t qa-agent-backend .
# Run:  docker run -p 8080:8080 --env-file .env qa-agent-backend

FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080 \
    APP_BASE_PATH=/qa-agent-backend

RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    && rm -rf /var/lib/apt/lists/*

COPY . .

RUN pip install --no-cache-dir --upgrade pip hatchling && \
    pip install --no-cache-dir .

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:8080${APP_BASE_PATH}/health" || exit 1

EXPOSE 8080

CMD ["python", "-m", "uvicorn", "app.main:create_asgi_app", "--factory", "--host", "0.0.0.0", "--port", "8080"]
