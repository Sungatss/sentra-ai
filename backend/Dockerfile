FROM python:3.12-slim AS base
WORKDIR /srv
RUN mkdir /ipc /workspace /state && chown 10001:10001 /ipc /workspace /state
ENV PYTHONDONTWRITEBYTECODE=1
COPY sandbox backend/sandbox
USER 10001:10001
CMD ["python","-m","backend.sandbox.server"]

FROM base AS api
USER root
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app backend/app
USER 10001:10001
CMD ["uvicorn","backend.app.main:app","--host","0.0.0.0","--port","8000","--no-access-log"]
