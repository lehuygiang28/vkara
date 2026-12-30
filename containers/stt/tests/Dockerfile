FROM python:3.12-slim-bookworm

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg espeak-ng curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir requests

WORKDIR /work
COPY test_contract.py ./
COPY fixtures ./fixtures

CMD ["python3", "test_contract.py"]