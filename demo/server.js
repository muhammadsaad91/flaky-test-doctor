// A tiny shop that misbehaves on a schedule, so each demo test is flaky for a known reason.
const http = require('node:http');

const calls = {};
let cartCount = 0;

const html = (body, script) => `<!doctype html><html lang="en"><title>Demo shop</title>${body}<script>${script}</script></html>`;

const pages = {
  // The discount arrives late on some loads, but Pay is clickable straight away.
  '/checkout': html('<h1>Checkout</h1><p>Price: <b data-testid="price">$100</b></p><button id="pay">Pay</button><p role="status"></p>', `
    let price = 100;
    fetch('/api/discount').then(r => r.json()).then(d => { price -= d.off; document.querySelector('b').textContent = '$' + price; });
    pay.onclick = () => { document.querySelector('[role=status]').textContent = 'Paid $' + price; };`),
  // The reviews API fails on some loads.
  '/product': html('<h1>Keyboard</h1><ul></ul>', `
    fetch('/api/reviews').then(r => r.json()).then(list => { for (const t of list) { const li = document.createElement('li'); li.textContent = t; document.querySelector('ul').append(li); } });`),
  // Two searches are sent. Whichever answers last is shown.
  '/search': html('<h1>Search</h1><p data-testid="result"></p>', `
    for (const q of ['key', 'keyboard']) fetch('/api/search/' + q).then(r => r.text()).then(t => { document.querySelector('p').textContent = t; });`),
  // The cart lives on the server and is shared by every test.
  '/cart': html('<h1>Cart</h1><button id="add">Add</button><p data-testid="count"></p>', `
    const show = r => r.text().then(t => { document.querySelector('p').textContent = t; });
    fetch('/api/cart').then(show);
    add.onclick = () => fetch('/api/cart', { method: 'POST' }).then(show);`),
  // Random in the browser itself: nothing on the network explains it.
  '/banner': html('<h1>Offer</h1><p></p>', `document.querySelector('p').textContent = Math.random() < 0.5 ? 'Sale' : 'New';`),
};

http.createServer((req, res) => {
  const n = (calls[req.url] = (calls[req.url] || 0) + 1);
  const send = (status, body, delay = 20) => setTimeout(() => { res.statusCode = status; res.end(body); }, delay);
  if (pages[req.url]) { res.setHeader('content-type', 'text/html'); return res.end(pages[req.url]); }
  if (req.url === '/api/discount') return send(200, '{"off":10}', n % 3 === 0 ? 1600 : 100);
  if (req.url === '/api/reviews') return n % 3 === 0 ? send(503, '{"error":"busy"}') : send(200, '["Great","Good"]');
  if (req.url === '/api/search/key') return send(200, 'Results for key', n % 3 === 0 ? 160 : 40);
  if (req.url === '/api/search/keyboard') return send(200, 'Results for keyboard', 100);
  if (req.url === '/api/cart') { if (req.method === 'POST') cartCount++; return send(200, String(cartCount)); }
  send(404, '');
}).listen(Number(process.env.PORT) || 4174, '127.0.0.1');
