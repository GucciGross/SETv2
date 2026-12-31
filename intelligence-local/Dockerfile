FROM python:3.12-slim
WORKDIR /models
RUN pip install --no-cache-dir onnxruntime==1.22.1 tokenizers==0.21.4 numpy==2.2.6
COPY download.py ./
RUN python download.py
COPY --chmod=0644 service.py NOTICE LICENSE ./
ENV TOKENIZERS_PARALLELISM=false OMP_NUM_THREADS=2
USER 65534:65534
CMD ["python","-B","service.py"]
