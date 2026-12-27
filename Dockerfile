FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS ui
WORKDIR /client
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
FROM ui AS assets
COPY index.html vite.config.ts tsconfig.json ./
COPY src src
COPY public public
COPY scripts/compress.mjs scripts/
RUN npm run build

FROM python:3.13-slim@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f AS runtime
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 STOCK_DATA=/data HOME=/tmp
COPY requirements.txt .
RUN pip install --only-binary=:all: --no-cache-dir --disable-pip-version-check -r requirements.txt
FROM runtime AS app
RUN install -d -o 10001 -g 10001 -m 0700 /data
COPY server server
COPY --from=assets /client/dist dist
USER 10001:10001
EXPOSE 8080
CMD ["python","-m","gunicorn","--bind","0.0.0.0:8080","--threads","10","--workers","1","--timeout","60","--worker-tmp-dir","/tmp","server.app:app"]
