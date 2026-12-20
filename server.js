const http = require('http');
const fs = require('fs');
const path = require('path');

const root = __dirname;
const port = process.env.PORT || 5000;

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  let pathname = decodeURIComponent(url.pathname);

  if (req.method === 'POST' && pathname === '/api/ocr/detect') {
    return sendJson(res, 501, { error: 'OCR endpoint not implemented yet. Run the Flask/Python backend for Phase 4 OCR.', regions: [] });
  }
  if (req.method === 'POST' && pathname.startsWith('/api/')) {
    return sendJson(res, 501, { error: 'Backend endpoint not implemented in static preview server. Use Flask (python app.py) for API features.' });
  }

  if (pathname === '/' || pathname === '/index.html') {
    pathname = '/templates/index.html';
  }
  if (pathname === '/video') {
    pathname = '/templates/video.html';
  }


  const safePath = path.normalize(pathname).replace(/^([\\/])+/, '');
  const filePath = path.join(root, safePath);

  if (!filePath.startsWith(root)) {
    res.writeHead(403); return res.end('Forbidden');
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Image Text Editor running at http://127.0.0.1:${port}`);
  console.log('Press Ctrl+C to stop.');
});
