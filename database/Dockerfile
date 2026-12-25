FROM python:3.11-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY config.py schema.py sync.py ./

CMD ["python", "-u", "sync.py"]
