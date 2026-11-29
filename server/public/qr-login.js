(function (root) {
    'use strict';
    const element = id => document.getElementById(id);
    const qr = element('web-qr-login');
    const image = element('web-qr-image');
    const status = element('web-qr-status');
    const renew = element('web-qr-renew');
    const secureLink = element('web-qr-secure');
    const dialog = element('android-qr-dialog');
    const preview = element('android-qr-preview');
    const scanStatus = element('android-qr-status');
    const confirm = element('android-qr-confirm');
    const securePage = root.location.protocol === 'https:' && root.location.hostname === 'pyroprod.cl';
    const android = root.location.hostname === 'appassets.androidplatform.net';
    const androidButtons = [element('btn-android-qr'), element('btn-android-qr-login')];
    let tokenFor = () => null;
    let acceptLogin;
    let browserRequest;
    let camera;
    let decoder;
    let scanInterval;
    let scanGeneration = 0;
    let pendingId;
    let queuedLink;
    let presentedLink;
    const linkBase = 'https://pyroprod.cl/m3u/link-app.html#qr=';
    const validId = id => typeof id === 'string' && /^[a-f0-9]{48}$/.test(id);

    async function post(action, body, { token, signal } = {}) {
        const endpoint = android ? 'https://pyroprod.cl/m3u/' : './';
        const response = await fetch(endpoint + 'api/auth/web-qr/' + action, {
            method: 'POST', cache: 'no-store', signal,
            headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
            body: JSON.stringify(body)
        });
        if (response.status === 204) return;
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'No se pudo vincular la cuenta.');
        return data;
    }

    function hide() {
        browserRequest?.abort();
        browserRequest = null;
        qr.hidden = true;
        image.replaceChildren();
    }

    async function show() {
        hide();
        if (android || tokenFor()) return;
        qr.hidden = false;
        secureLink.hidden = securePage;
        renew.hidden = true;
        status.textContent = '';
        if (!securePage) return;
        const request = new AbortController();
        browserRequest = request;
        const { signal } = request;
        status.textContent = 'Generando QR…';
        try {
            const { id, secret } = await post('request', {}, { signal });
            if (signal.aborted) return;
            new root.QRCode(image, { text: linkBase + id, width: 168, height: 168 });
            status.textContent = 'Escanea con la cámara de tu Android y abre M3U Player.';
            while (!signal.aborted) {
                await new Promise(resolve => setTimeout(resolve, 1800));
                if (signal.aborted) return;
                const result = await post('status', { id, secret }, { signal });
                if (result.status === 'approved' && !signal.aborted) {
                    hide();
                    await acceptLogin(result);
                    return;
                }
            }
        } catch (error) {
            if (signal.aborted) return;
            image.replaceChildren();
            status.textContent = error.message;
            renew.hidden = false;
        }
    }

    function stopCamera() {
        clearInterval(scanInterval);
        camera?.getTracks().forEach(track => track.stop());
        camera = null;
        preview.srcObject = null;
        preview.hidden = true;
    }

    function stopScan() {
        if (dialog.hidden) return false;
        ++scanGeneration;
        queuedLink = null;
        stopCamera();
        dialog.hidden = true;
        return true;
    }

    function showLink() {
        if (!android || !queuedLink || !tokenFor()) return;
        if (typeof root.AndroidApp?.confirmWebLogin === 'function') {
            if (presentedLink === queuedLink) return;
            presentedLink = queuedLink;
            root.AndroidApp.confirmWebLogin(queuedLink);
            return;
        }
        ++scanGeneration;
        stopCamera();
        pendingId = queuedLink;
        dialog.hidden = false;
        scanStatus.textContent = 'Encontramos tu sesión. Confirma el acceso si este navegador es tuyo.';
        confirm.hidden = false;
    }

    async function startScan() {
        if (!tokenFor() || !dialog.hidden) return;
        const generation = ++scanGeneration;
        pendingId = null;
        confirm.hidden = true;
        scanStatus.textContent = 'Activa la cámara para escanear.';
        dialog.hidden = false;
        try {
            if (!decoder) decoder = new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = 'jsQR-1.4.0.js';
                script.onload = () => resolve(root.jsQR);
                script.onerror = () => reject(new Error('No se pudo cargar el lector QR.'));
                document.head.append(script);
            }).catch(error => { decoder = null; throw error; });
            const decode = await decoder;
            if (generation !== scanGeneration) return;
            const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } });
            if (generation !== scanGeneration) {
                stream.getTracks().forEach(track => track.stop());
                return;
            }
            camera = stream;
            preview.srcObject = stream;
            preview.hidden = false;
            await preview.play();
            if (generation !== scanGeneration) return;
            scanStatus.textContent = 'Apunta la cámara al QR de la página.';
            const canvas = document.createElement('canvas');
            const context = canvas.getContext('2d', { willReadFrequently: true });
            scanInterval = setInterval(() => {
                if (!preview.videoWidth) return;
                canvas.width = Math.min(640, preview.videoWidth);
                canvas.height = Math.round(canvas.width * preview.videoHeight / preview.videoWidth);
                context.drawImage(preview, 0, 0, canvas.width, canvas.height);
                const frame = context.getImageData(0, 0, canvas.width, canvas.height);
                const code = decode(frame.data, frame.width, frame.height, { inversionAttempts: 'dontInvert' });
                const value = code?.data || '';
                const id = value.startsWith(linkBase) ? value.slice(linkBase.length) : /^m3uplayer:web:([a-f0-9]{48})$/.exec(value)?.[1];
                if (!validId(id)) return;
                pendingId = id;
                stopCamera();
                scanStatus.textContent = 'Código leído. Confirma solo si este navegador es tuyo.';
                confirm.hidden = false;
                confirm.focus();
            }, 160);
        } catch {
            if (generation !== scanGeneration) return;
            stopCamera();
            scanStatus.textContent = 'No se pudo abrir la cámara. Revisa el permiso e inténtalo otra vez.';
        }
    }

    confirm.onclick = async () => {
        const token = tokenFor();
        if (!pendingId || !token) return;
        const generation = scanGeneration;
        confirm.disabled = true;
        try {
            await post('approve', { id: pendingId }, { token });
            if (generation !== scanGeneration) return;
            queuedLink = null;
            confirm.hidden = true;
            scanStatus.textContent = 'Listo. Ya puedes volver al navegador.';
        } catch (error) {
            if (generation === scanGeneration) scanStatus.textContent = error.message;
        } finally { confirm.disabled = false; }
    };
    renew.onclick = show;
    element('android-qr-close').onclick = stopScan;
    for (const button of androidButtons) button.onclick = startScan;

    root.M3UWebQr = {
        init(getToken, onLogin) { tokenFor = getToken; acceptLogin = onLogin; },
        update() {
            const token = tokenFor();
            for (const button of androidButtons) button.hidden = !android || !token;
            if (token) showLink();
            else if (queuedLink && !dialog.hidden) {
                const id = queuedLink;
                stopScan();
                queuedLink = id;
            }
        },
        openLink(id) {
            if (!android || !validId(id)) return;
            queuedLink = id;
            showLink();
        },
        async answerLink(id, approved) {
            if (id !== presentedLink || id !== queuedLink) return;
            queuedLink = presentedLink = null;
            const token = tokenFor();
            if (!approved || !token) return;
            try {
                await post('approve', { id }, { token });
                root.AndroidApp.showWebLoginResult('Listo. Ya puedes volver al navegador.');
            } catch (error) {
                root.AndroidApp.showWebLoginResult(error.message);
            }
        },
        show, hide, stopScan,
        logout(token) { if (securePage && /^web_/.test(token || '')) post('logout', {}, { token }).catch(() => {}); }
    };
}(window));
