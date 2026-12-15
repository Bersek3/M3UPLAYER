const videoId = /^[A-Za-z0-9_-]{11}$/;

export function youtubeId(input) {
    let url;
    try { url = new URL(input); } catch { return null; }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
    const id = url.hostname === 'youtu.be' ? url.pathname.slice(1)
        : ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(url.hostname)
            ? (url.pathname === '/watch' ? url.searchParams.get('v') : /^\/(?:shorts|live|embed)\/([^/]+)$/.exec(url.pathname)?.[1])
            : null;
    return videoId.test(id ?? '') ? id : null;
}

export function youtubeUrl(id) {
    return `https://www.youtube.com/watch?v=${id}`;
}

export async function youtubeVideo(id) {
    const endpoint = new URL('https://www.youtube.com/oembed');
    endpoint.search = new URLSearchParams({ url: youtubeUrl(id), format: 'json' });
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('YouTube no pudo verificar ese video. Prueba con otro enlace público.');
    const data = await response.json();
    if (typeof data.title !== 'string' || !data.title.trim()) throw new Error('YouTube no devolvió el título del video.');
    return { id, title: data.title };
}

export async function searchYouTube(query, key) {
    const endpoint = new URL('https://www.googleapis.com/youtube/v3/search');
    endpoint.search = new URLSearchParams({
        part: 'snippet', type: 'video', videoCategoryId: '10', maxResults: '5', q: query
    });
    const response = await fetch(endpoint, { headers: { 'X-Goog-Api-Key': key }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('La búsqueda de YouTube no está disponible. Prueba pegando el enlace del video.');
    const data = await response.json();
    return (data.items ?? []).flatMap(item => {
        const id = item.id?.videoId, title = item.snippet?.title, channel = item.snippet?.channelTitle;
        return videoId.test(id ?? '') && title?.trim()
            ? [{ id, title, channel }] : [];
    });
}
