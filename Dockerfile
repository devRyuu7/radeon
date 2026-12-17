# Servidor do Vertex fora do Render (ex.: Fly.io). Mesmo comando do render.yaml.
FROM python:3.12-slim
WORKDIR /app
COPY servidor/requirements.txt servidor/requirements.txt
RUN pip install --no-cache-dir -r servidor/requirements.txt
COPY . .
ENV PORT=8080 PYTHONUNBUFFERED=1
EXPOSE 8080
CMD ["python", "servidor/rank_server.py", "--host", "0.0.0.0"]
