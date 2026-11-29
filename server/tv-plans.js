const express = require('express');
const { BSON, ObjectId } = require('mongodb');
const { webTokenQuery, WEB_TOKEN } = require('./web-qr');

function assignedPlanIds(account) {
    return account?.tvPlanIds ?? (account?.tvPlanId ? [account.tvPlanId] : []);
}

function registerTvPlans(app, { database, authenticate, upload, parseM3UContent, fetchPublicSource }) {
    const admin = express.Router();
    app.use('/api/admin/tv', authenticate, admin);

    admin.use((req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
        const adminId = process.env.TV_ADMIN_USER_ID;
        if (!token || !ObjectId.isValid(adminId) || req.user.userId !== adminId) {
            return res.status(403).json({ error: 'Acceso de administrador requerido' });
        }
        const credential = WEB_TOKEN.test(token) ? webTokenQuery(token) : { token };
        database().collection('users').findOne({ _id: new ObjectId(adminId), ...credential }, { projection: { _id: 1 } })
            .then(account => account ? next() : res.status(403).json({ error: 'Sesión de administrador inválida' }))
            .catch(next);
    });

    const route = handler => (req, res, next) => Promise.resolve(handler(req, res, database())).catch(next);
    admin.get('/access', (req, res) => res.json({ admin: true }));

    admin.get('/', route(async (req, res, db) => {
        const [users, plans, lists] = await Promise.all([
            db.collection('users').find({}, { projection: { username: 1, email: 1, tvPlanId: 1, tvPlanIds: 1 } }).sort({ username: 1 }).toArray(),
            db.collection('tvPlans').find().sort({ name: 1 }).toArray(),
            db.collection('tvChannelLists').find().sort({ name: 1 }).toArray()
        ]);
        res.json({
            users: users.map(user => {
                const ids = assignedPlanIds(user);
                return { ...user, tvPlanId: ids[0] || null, tvPlanIds: ids };
            }),
            plans,
            lists: lists.map(({ _id, name, channels }) => ({
                _id, name, channels: channels.map(({ id, name, group }) => ({ id, name, group }))
            }))
        });
    }));

    admin.post('/lists', upload.single('m3uFile'), route(async (req, res, db) => {
        const name = String(req.body.name || '').trim().slice(0, 120);
        const url = typeof req.body.url === 'string' ? req.body.url.trim() : '';
        if (!name || Boolean(req.file) === Boolean(url)) {
            return res.status(400).json({ error: 'Indica el nombre y una sola fuente M3U' });
        }
        let source;
        try {
            source = req.file ? { body: req.file.buffer } : await fetchPublicSource(url);
        } catch {
            return res.status(400).json({ error: 'No se pudo descargar la lista M3U' });
        }
        const channels = parseM3UContent(source.body.toString('utf8'), source.url || '', name)
            .filter(channel => /^https?:\/\//i.test(channel.url))
            .map(channel => ({ ...channel, id: new ObjectId().toString() }));
        if (!channels.length || channels.length > 10000) {
            return res.status(400).json({ error: 'La lista debe contener entre 1 y 10.000 canales HTTP o HTTPS' });
        }
        const list = { name, channels };
        if (BSON.calculateObjectSize(list) > 15 * 1024 * 1024) {
            return res.status(413).json({ error: 'La lista es demasiado grande para guardarla. Divídela en archivos más pequeños.' });
        }
        const { insertedId } = await db.collection('tvChannelLists').insertOne(list);
        res.status(201).json({ id: insertedId, channelCount: channels.length });
    }));

    const savePlan = route(async (req, res, db) => {
        const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
        const { channelIds } = req.body;
        const { id } = req.params;
        if (!name || name.length > 120 || (id && !ObjectId.isValid(id)) ||
            !Array.isArray(channelIds) || channelIds.length > 10000 ||
            !channelIds.every(value => typeof value === 'string' && ObjectId.isValid(value))) {
            return res.status(400).json({ error: 'Nombre o canales del plan inválidos' });
        }
        const selected = [...new Set(channelIds)];
        const matched = await db.collection('tvChannelLists').aggregate([
            { $match: { 'channels.id': { $in: selected } } },
            { $unwind: '$channels' },
            { $match: { 'channels.id': { $in: selected } } },
            { $count: 'total' }
        ]).next();
        if ((matched?.total || 0) !== selected.length) {
            return res.status(400).json({ error: 'Hay canales que ya no están en el catálogo' });
        }
        const plan = { name, channelIds: selected };
        if (!id) {
            const { insertedId } = await db.collection('tvPlans').insertOne(plan);
            return res.status(201).json({ id: insertedId });
        }
        const result = await db.collection('tvPlans').updateOne({ _id: new ObjectId(id) }, { $set: plan });
        if (!result.matchedCount) return res.status(404).json({ error: 'Plan no encontrado' });
        res.json({ id });
    });
    admin.post('/plans', savePlan);
    admin.put('/plans/:id', savePlan);

    admin.put(['/users/:id/plan', '/users/:id/plans'], route(async (req, res, db) => {
        const { id } = req.params;
        const { planId, planIds = planId === null ? [] : [planId] } = req.body;
        if (!ObjectId.isValid(id) || !Array.isArray(planIds) || planIds.length > 1000 ||
            !planIds.every(value => typeof value === 'string' && ObjectId.isValid(value))) {
            return res.status(400).json({ error: 'Usuario o plan inválido' });
        }
        const ids = [...new Set(planIds.map(value => value.toLowerCase()))].map(value => new ObjectId(value));
        if (ids.length && await db.collection('tvPlans').countDocuments({ _id: { $in: ids } }) !== ids.length) {
            return res.status(404).json({ error: 'Plan no encontrado' });
        }
        const result = await db.collection('users').updateOne({ _id: new ObjectId(id) },
            { $set: { tvPlanIds: ids }, $unset: { tvPlanId: '' } });
        if (!result.matchedCount) return res.status(404).json({ error: 'Usuario no encontrado' });
        res.json({ planId: ids[0] || null, planIds: ids });
    }));

    admin.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'La lista supera el tamaño permitido' });
        console.error('Error administrando planes TV:', err.name);
        res.status(500).json({ error: 'No se pudo completar la operación' });
    });
}

async function accountTvPlan(db, userId) {
    const account = await db.collection('users').findOne({ _id: new ObjectId(userId) }, { projection: { tvPlanId: 1, tvPlanIds: 1 } });
    const planIds = assignedPlanIds(account);
    if (!planIds.length) return null;
    const documents = await db.collection('tvPlans').find({ _id: { $in: planIds } }).toArray();
    const planOrder = new Map(planIds.map((id, index) => [String(id), index]));
    documents.sort((a, b) => planOrder.get(String(a._id)) - planOrder.get(String(b._id)));
    const plans = documents.map(({ _id, name }) => ({ id: String(_id), name }));
    const channelIds = [...new Set(documents.flatMap(plan => plan.channelIds || []))];
    const lists = await db.collection('tvChannelLists').aggregate([
        { $match: { 'channels.id': { $in: channelIds } } },
        { $project: { name: 1, channels: { $filter: { input: '$channels', as: 'channel', cond: { $in: ['$$channel.id', channelIds] } } } } }
    ]).toArray();
    return { plans, lists };
}

module.exports = { accountTvPlan, registerTvPlans };
