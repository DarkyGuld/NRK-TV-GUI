FROM python:3.12-slim

LABEL org.opencontainers.image.title="NRK TV - GUI" \
      org.opencontainers.image.description="Uoffisiell lokal web-UI for NRK TV med Cast og nedlasting" \
      org.opencontainers.image.source="https://github.com/DarkyGuld/NRK-TV-GUI" \
      org.opencontainers.image.licenses="AGPL-3.0-only"

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOME=/tmp \
    XDG_CACHE_HOME=/tmp/.cache \
    NRK_WEB_HOST=0.0.0.0 \
    NRK_WEB_PORT=8765 \
    NRK_WEB_NO_OPEN=1 \
    NRK_WEB_OUTDIR=/downloads

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1000 nrk \
    && useradd --uid 1000 --gid nrk --create-home --shell /usr/sbin/nologin nrk \
    && mkdir -p /downloads \
    && chown -R nrk:nrk /downloads /home/nrk

WORKDIR /app

COPY --chown=nrk:nrk requirements.txt server.py start.sh LICENSE ./
COPY --chown=nrk:nrk static ./static

RUN pip install --no-cache-dir -r requirements.txt

USER nrk
VOLUME ["/downloads"]
EXPOSE 8765

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/api/health', timeout=3)" || exit 1

CMD ["python3", "-u", "server.py"]
