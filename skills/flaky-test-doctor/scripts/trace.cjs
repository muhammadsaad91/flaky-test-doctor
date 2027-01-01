// Reads network calls and page errors out of a Playwright trace.zip.
const fs = require('node:fs');
const zlib = require('node:zlib');

// Minimal zip reader (central directory, stored or deflated entries).
function readZip(file, wanted) {
  const buf = fs.readFileSync(file);
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error(`not a zip file: ${file}`);
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const out = [];
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (!wanted(name)) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    out.push({ name, text: (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8') });
  }
  return out;
}

const STATIC = /\.(js|mjs|css|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|map)$/i;

// /orders/123 and /orders/456 are the same endpoint. Query strings are dropped.
function endpointOf(method, url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || STATIC.test(u.pathname)) return null;
  const path = u.pathname
    .split('/')
    .map((s) => (/^\d+$/.test(s) || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(s) || /^[0-9a-f]{16,}$/i.test(s) ? ':id' : s))
    .join('/');
  return `${method} ${u.host}${path}`;
}

// How long the server took to start answering. Time spent receiving the body is left
// out because it also grows when the test machine itself is busy.
function serverTime(snapshot) {
  const wait = snapshot.timings?.wait;
  return wait >= 0 ? wait : snapshot.time;
}

function readTrace(file) {
  const requests = [];
  const pageErrors = [];
  for (const { name, text } of readZip(file, (n) => /\.(network|trace)$/.test(n))) {
    for (const line of text.split('\n')) {
      if (!line) continue;
      const e = JSON.parse(line);
      if (name.endsWith('.network') && e.type === 'resource-snapshot') {
        const s = e.snapshot;
        const endpoint = endpointOf(s.request.method, s.request.url);
        if (!endpoint) continue;
        const status = s.response?.status ?? -1;
        const answered = status > 0 && s.time >= 0;
        const start = Date.parse(s.startedDateTime);
        requests.push({ endpoint, status: answered ? status : null, ms: answered ? serverTime(s) : null, start, end: answered ? start + s.time : Infinity });
      }
      if (e.type === 'event' && e.method === 'pageError') {
        const err = e.params?.error;
        pageErrors.push(String(err?.error?.message || err?.message || err?.value || 'page error').split('\n')[0]);
      }
    }
  }
  requests.sort((a, b) => a.start - b.start);
  return { requests, pageErrors };
}

module.exports = { readTrace, endpointOf, serverTime };
