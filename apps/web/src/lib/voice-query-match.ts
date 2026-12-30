import type { YouTubeVideo } from '@vkara/youtube';

export type VoiceMatchCandidate = {
    id: string;
    title: string;
    channels: string[];
};

const VI_FILLERS = [
    'tìm bài',
    'tim bai',
    'mở bài',
    'mo bai',
    'cho tôi nghe',
    'cho toi nghe',
    'bài hát',
    'bai hat',
    'hát karaoke',
    'hat karaoke',
];

const EN_FILLERS = [
    'search for',
    'look for',
    'find me',
    'play',
    'open',
    'listen to',
    'karaoke',
];

const GENERIC_CHANNEL_RE =
    /karaoke|official audio|nhạc|nhac|cover|lyrics|instrumental|mv|music video/i;

export function foldForVoiceMatch(text: string): string {
    return text
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .replace(/đ/gi, 'd')
        .toLowerCase();
}

export function stripVoiceFillers(transcript: string): string {
    let working = transcript.trim();
    if (!working) {
        return '';
    }

    const fillers = [...VI_FILLERS, ...EN_FILLERS].sort((a, b) => b.length - a.length);

    let changed = true;
    while (changed) {
        changed = false;
        const folded = foldForVoiceMatch(working);
        for (const filler of fillers) {
            if (!folded.startsWith(filler)) {
                continue;
            }
            const parts = working.split(/\s+/);
            const fillerWords = filler.split(/\s+/).length;
            working = parts.slice(fillerWords).join(' ').trim();
            changed = true;
            break;
        }
    }

    return working.trim();
}

function tokenOverlapScore(a: string, b: string): number {
    const aTokens = new Set(foldForVoiceMatch(a).split(/\s+/).filter(Boolean));
    const bTokens = new Set(foldForVoiceMatch(b).split(/\s+/).filter(Boolean));
    if (aTokens.size === 0 || bTokens.size === 0) {
        return 0;
    }
    let overlap = 0;
    for (const token of aTokens) {
        if (bTokens.has(token)) {
            overlap += 1;
        }
    }
    return overlap / Math.max(aTokens.size, bTokens.size);
}

function candidateLabel(candidate: VoiceMatchCandidate): string {
    const channel = candidate.channels.find((c) => c && !GENERIC_CHANNEL_RE.test(c));
    return channel ? `${candidate.title} ${channel}` : candidate.title;
}

export function scoreVoiceCandidate(query: string, candidate: VoiceMatchCandidate): number {
    const titleScore = tokenOverlapScore(query, candidate.title);
    const labelScore = tokenOverlapScore(query, candidateLabel(candidate));
    const nfcBonus =
        candidate.title.normalize('NFC').includes(query.normalize('NFC')) ||
        query.normalize('NFC').includes(candidate.title.normalize('NFC'))
            ? 0.15
            : 0;
    return Math.max(titleScore, labelScore) + nfcBonus;
}

export type VoiceQueryResolution = {
    searchQuery: string;
    matchedVideoId: string | null;
    confidence: number;
};

const MATCH_THRESHOLD = 0.55;

export function resolveVoiceSearchQuery(
    transcript: string,
    candidates: VoiceMatchCandidate[],
): VoiceQueryResolution {
    const cleaned = stripVoiceFillers(transcript);
    if (!cleaned) {
        return { searchQuery: '', matchedVideoId: null, confidence: 0 };
    }

    let best: { id: string; title: string; channels: string[]; score: number } | null = null;
    for (const candidate of candidates) {
        const score = scoreVoiceCandidate(cleaned, candidate);
        if (!best || score > best.score) {
            best = { ...candidate, score };
        }
    }

    if (best && best.score >= MATCH_THRESHOLD) {
        const channel = best.channels.find((c) => c && !GENERIC_CHANNEL_RE.test(c));
        const parts = [cleaned.replace(/\bkaraoke\b/gi, '').trim() || best.title];
        if (channel && !foldForVoiceMatch(parts.join(' ')).includes(foldForVoiceMatch(channel))) {
            parts.push(channel);
        }
        if (!/\bkaraoke\b/i.test(parts.join(' '))) {
            parts.push('karaoke');
        }
        return {
            searchQuery: parts.join(' ').replace(/\s+/g, ' ').trim(),
            matchedVideoId: best.id,
            confidence: best.score,
        };
    }

    const fallback = /\bkaraoke\b/i.test(cleaned) ? cleaned : `${cleaned} karaoke`;
    return { searchQuery: fallback, matchedVideoId: null, confidence: best?.score ?? 0 };
}

export function rerankSearchResultsForVoice(
    results: YouTubeVideo[],
    matchedVideoId: string | null,
): YouTubeVideo[] {
    if (!matchedVideoId) {
        return results;
    }
    const idx = results.findIndex((v) => v.id === matchedVideoId);
    if (idx <= 0) {
        return results;
    }
    const copy = [...results];
    const [match] = copy.splice(idx, 1);
    if (match) {
        copy.unshift(match);
    }
    return copy;
}