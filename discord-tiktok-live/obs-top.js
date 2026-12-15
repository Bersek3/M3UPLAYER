import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

export function startObsTop(store, guildId, port = 3039) {
    const page = readFileSync(new URL('./obs-top.html', import.meta.url));
    const server = createServer((request, response) => {
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('X-Content-Type-Options', 'nosniff');
        if (request.headers.host !== `127.0.0.1:${server.address().port}` || request.method !== 'GET') {
            response.writeHead(403).end();
            return;
        }
        if (request.url === '/obs/top-canciones') {
            response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
            return;
        }
        if (request.url === '/obs/top-canciones.json') {
            const songs = store.top(guildId).map(({ title, votes }) => ({ title, votes }));
            response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(songs));
            return;
        }
        response.writeHead(404).end();
    });
    return server.listen(port, '127.0.0.1').unref();
}
