FROM python:3.13-trixie

ENV PYTHONDONTWRITEBYTECODE=1 \
  PYTHONUNBUFFERED=1

WORKDIR /app

# Ensure TLS trust store + network diagnostics for Neo4j Aura, etc.
RUN apt-get update && apt-get install -y --no-install-recommends \
  ca-certificates \
  dnsutils \
  iputils-ping \
  telnet \
  && rm -rf /var/lib/apt/lists/*

# Install pytorch (CPU wheels) first, then other deps
COPY requirements.txt ./
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch torchvision torchaudio \
  && pip install --no-cache-dir -r requirements.txt

# Copy project
COPY . /app

# Ensure imports like `ws.*` and flat imports inside flask_api work
ENV PYTHONPATH=/app:/app/flask_api

EXPOSE 5000

# Start with Gunicorn
CMD ["gunicorn","-w","1","-k","gthread","-b","0.0.0.0:5000","flask_api.main:app","--timeout","1200","--graceful-timeout","60","--threads","4","--limit-request-line","16384","--limit-request-field_size","16384"]
