const crypto = require('node:crypto');

const WEB_TOKEN = /^web_[a-f0-9]{64}$/;
const digest = value => crypto.createHash('sha256').update(value).digest('hex');

function webTokenQuery(token) {
    return { webSessions: { $elemMatch: { hash: digest(token), expiresAt: { $gt: new Date() } } } };
}

function registerWebQr(app, users) {
    const requests = new Map();
    const random = () => crypto.randomBytes(24).toString('hex');
    const validId = value => typeof value === 'string' && /^[a-f0-9]{48}$/.test(value);
    const timer = setInterval(() => {
        for (const [id, item] of requests) if (item.expiresAt <= Date.now()) requests.delete(id);
    }, 60000);
    timer.unref();
    app.use('/api/auth/web-qr', (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (!req.secure) return res.status(403).json({ error: 'Usa la página segura para iniciar sesión con QR.' });
        next();
    });
    app.post('/api/auth/web-qr/request', (req, res) => {
        if (requests.size >= 1000) return res.status(429).json({ error: 'Intenta generar el QR en unos minutos.' });
        const id = random();
        const secret = random();
        requests.set(id, { secret, expiresAt: Date.now() + 120000 });
        res.json({ id, secret, expiresIn: 120 });
    });
    app.post('/api/auth/web-qr/status', (req, res) => {
        const { id, secret } = req.body || {};
        const item = validId(id) && requests.get(id);
        if (!item || !validId(secret) || !crypto.timingSafeEqual(Buffer.from(secret), Buffer.from(item.secret)) ||
            item.expiresAt <= Date.now()) return res.status(404).json({ error: 'El código expiró. Genera otro.' });
        if (!item.token) return res.json({ status: 'pending' });
        requests.delete(id);
        res.json({ status: 'approved', token: item.token, username: item.username });
    });
    app.post('/api/auth/web-qr/approve', async (req, res, next) => {
        const { id } = req.body || {};
        const appToken = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
        if (!appToken) return res.status(401).json({ error: 'Inicia sesión en la app.' });
        const item = validId(id) && requests.get(id);
        if (!item || item.expiresAt <= Date.now() || item.approving || item.token) {
            return res.status(404).json({ error: 'El código expiró o ya fue usado.' });
        }
        item.approving = true;
        try {
            const token = 'web_' + crypto.randomBytes(32).toString('hex');
            const account = await users().findOneAndUpdate({ token: appToken }, {
                $push: { webSessions: { $each: [{ hash: digest(token), expiresAt: new Date(Date.now() + 7 * 86400000) }], $slice: -10 } }
            }, { projection: { username: 1 } });
            if (!account) return res.status(401).json({ error: 'Inicia sesión nuevamente en la app.' });
            item.token = token;
            item.username = account.username;
            res.json({ success: true });
        } catch (error) { next(error); }
        finally { item.approving = false; }
    });
    app.post('/api/auth/web-qr/logout', async (req, res, next) => {
        const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
        try {
            if (WEB_TOKEN.test(token || '')) {
                await users().updateOne(webTokenQuery(token), { $pull: { webSessions: { hash: digest(token) } } });
            }
            res.sendStatus(204);
        } catch (error) { next(error); }
    });
}

module.exports = { registerWebQr, webTokenQuery, WEB_TOKEN };
