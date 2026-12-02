import { createResultCache } from './result-cache.ts';

const PLAYABLE = new Set(['OK', 'LIVE_STREAM']);

const BLOCKED = [
    /Playback on other websites has been disabled/i,
    /not available to play in embedded players/i,
    /embedding has been disabled/i,
    /Phát trên các trang web khác đã bị tắt/i,
];

export function embedHtmlBlocksPlayback(html: string): boolean {
    if (BLOCKED.some((pattern) => pattern.test(html))) return true;
    const marker = 'previewPlayabilityStatus';
    const idx = html.indexOf(marker);
    if (idx < 0) return true;
    const chunk = html.slice(idx, idx + 2000);
    const status = chunk.match(/status\\":\\"([A-Z_]+)/)?.[1] ?? chunk.match(/"status":"([A-Z_]+)"/)?.[1];
    if (!status) return true;
    if (PLAYABLE.has(status)) return false;
    return status === 'ERROR' || status === 'UNPLAYABLE';
}

const BASES = ['https://www.youtube-nocookie.com/embed/', 'https://www.youtube.com/embed/'] as const;
let cursor = 0;
const embeds = createResultCache<boolean>(200);

export async function videoIsEmbeddable(videoId: string, origin: string): Promise<boolean> {
    return embeds.get(`${origin}\n${videoId}`, () => loadEmbed(videoId, origin));
}

async function loadEmbed(videoId: string, origin: string): Promise<boolean> {
    const base = BASES[cursor % BASES.length]!;
    cursor += 1;
    const url = `${base}${videoId}?origin=${encodeURIComponent(origin)}&enablejsapi=1&playsinline=1`;
    const response = await fetch(url, {
        headers: {
            'user-agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            accept: 'text/html',
            referer: `${origin}/`,
        },
    });
    if (!response.ok) return false;
    return !embedHtmlBlocksPlayback(await response.text());
}
