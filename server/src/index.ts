import http from 'http';
import express from 'express';

const port = Number(process.env.PORT ?? 3001);
const app = express();

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

const server = http.createServer(app);
server.listen(port, () => {
  console.log(`Krikbuzz Live baseline server listening on :${port}`);
});
