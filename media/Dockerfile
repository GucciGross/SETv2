FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg tesseract-ocr poppler-utils && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir faster-whisper==1.2.1
WORKDIR /app
COPY indexer.py .
ENV HF_HUB_OFFLINE=1 HOME=/tmp
USER 65534:65534
CMD ["python","indexer.py"]
