const byId = id => document.getElementById(id);
const status = byId('status');
const planSelect = byId('plan');
const planName = byId('plan-name');
const selected = new Set();
let state = { plans: [], lists: [], users: [] };

function report(message, error = false) {
    status.textContent = message;
    status.dataset.error = String(error);
}

async function request(path = '', options = {}) {
    const response = await fetch('api/admin/tv' + path, {
        ...options,
        cache: 'no-store',
        headers: { ...options.headers, Authorization: 'Bearer ' + (localStorage.getItem('m3u_web_token') || '') }
    });
    if (response.status === 401 || response.status === 403) {
        byId('admin-content').hidden = true;
        throw new Error('Inicia sesión con la cuenta de administrador para acceder.');
    }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'No se pudo completar la operación.');
    return data;
}

function save(path, method, body) {
    return request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

function option(value, label) {
    return new Option(label, value);
}

function visibleChannels() {
    const query = byId('channel-filter').value.trim().toLocaleLowerCase();
    return state.lists.flatMap(list => list.channels
        .filter(channel => `${channel.name} ${channel.group || ''} ${list.name}`.toLocaleLowerCase().includes(query))
        .map(channel => ({ ...channel, list: list.name })));
}

function renderChannels() {
    const container = byId('channels');
    const legend = container.querySelector('legend');
    container.replaceChildren(legend);
    const fragment = document.createDocumentFragment();
    for (const channel of visibleChannels()) {
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = channel.id;
        checkbox.checked = selected.has(channel.id);
        label.append(checkbox, [channel.name, channel.group, channel.list].filter(Boolean).join(' · '));
        fragment.append(label);
    }
    container.append(fragment);
    renderChannelCount();
}

function renderChannelCount() {
    byId('channel-count').textContent = `${selected.size} canales seleccionados`;
}

function editPlan() {
    const plan = state.plans.find(item => item._id === planSelect.value);
    planName.value = plan?.name || '';
    selected.clear();
    for (const id of plan?.channelIds || []) selected.add(id);
    renderChannels();
}

function renderUsers() {
    const container = byId('users');
    const query = byId('user-filter').value.trim().toLocaleLowerCase();
    const fragment = document.createDocumentFragment();
    for (const user of state.users) {
        if (!`${user.username} ${user.email || ''}`.toLocaleLowerCase().includes(query)) continue;
        const form = document.createElement('form');
        const account = document.createElement('p');
        account.textContent = user.email ? `${user.username} · ${user.email}` : user.username;
        const plans = document.createElement('fieldset');
        const legend = document.createElement('legend');
        legend.textContent = 'Planes';
        plans.append(legend);
        const assigned = new Set(user.tvPlanIds || (user.tvPlanId ? [user.tvPlanId] : []));
        for (const plan of state.plans) {
            const label = document.createElement('label');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.value = plan._id;
            checkbox.checked = assigned.has(plan._id);
            label.append(checkbox, plan.name);
            plans.append(label);
        }
        const button = document.createElement('button');
        button.textContent = 'Guardar';
        form.append(account, plans, button);
        handleForm(form, async () => {
            const selectedIds = [...plans.querySelectorAll('input:checked')].map(input => input.value);
            const { planIds } = await save(`/users/${user._id}/plans`, 'PUT', { planIds: selectedIds });
            user.tvPlanIds = planIds;
            report(`Planes actualizados para ${user.username}.`);
        });
        fragment.append(form);
    }
    container.replaceChildren(fragment);
}

async function refresh(planId = planSelect.value, preserveDraft = false) {
    state = await request('/');
    planSelect.replaceChildren(option('', 'Nuevo plan'), ...state.plans.map(plan => option(plan._id, plan.name)));
    planSelect.value = planId;
    if (preserveDraft) renderChannels();
    else editPlan();
    const items = state.lists.map(list => {
        const item = document.createElement('li');
        item.textContent = `${list.name} · ${list.channels.length} canales`;
        return item;
    });
    byId('lists').replaceChildren(...items);
    renderUsers();
    byId('admin-content').hidden = false;
}

function handleForm(form, action) {
    form.addEventListener('submit', async event => {
        event.preventDefault();
        const button = event.submitter || form.querySelector('button:not([type=button])');
        button.disabled = true;
        report('Guardando…');
        try { await action(); }
        catch (error) { report(error.message, true); }
        finally { button.disabled = false; }
    });
}

handleForm(byId('list-form'), async () => {
    const form = byId('list-form');
    const body = new FormData(form);
    if (!body.get('m3uFile').name) body.delete('m3uFile');
    const result = await request('/lists', { method: 'POST', body });
    form.reset();
    await refresh(planSelect.value, true);
    report(`Lista importada con ${result.channelCount} canales.`);
});

handleForm(byId('plan-form'), async () => {
    const id = planSelect.value;
    const result = await save(id ? '/plans/' + id : '/plans', id ? 'PUT' : 'POST',
        { name: planName.value, channelIds: [...selected] });
    await refresh(result.id);
    report('Plan guardado.');
});

byId('channels').addEventListener('change', event => {
    const checkbox = event.target;
    if (checkbox.type !== 'checkbox') return;
    if (checkbox.checked) selected.add(checkbox.value);
    else selected.delete(checkbox.value);
    renderChannelCount();
});
byId('select-visible').addEventListener('click', () => {
    for (const channel of visibleChannels()) selected.add(channel.id);
    renderChannels();
});
byId('clear-visible').addEventListener('click', () => {
    for (const channel of visibleChannels()) selected.delete(channel.id);
    renderChannels();
});
planSelect.addEventListener('change', editPlan);
byId('channel-filter').addEventListener('input', renderChannels);
byId('user-filter').addEventListener('input', renderUsers);
refresh().then(() => report('')).catch(error => report(error.message, true));
