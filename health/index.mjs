// Vercel Node function. Never expose the private binding to the Vite bundle.
import { createServer } from 'node:http';

const server = createServer(async (req, res) => {
  if (req.url.split('?')[0] !== '/healthz') {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.writeHead(405).end();
  }

  let ok = false;
  try {
    const target = new URL('healthz', process.env.ETL_URL);
    const response = await fetch(target, {
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
    });
    ok = response.ok && (await response.json()).ok === true;
  } catch {
    // Missing binding, timeout or invalid response. Keep internal details private.
  }
  res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok }));
});

server.listen(Number(process.env.PORT) || 3001);
