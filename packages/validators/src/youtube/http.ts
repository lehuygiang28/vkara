import { z } from 'zod';

const nonBlank = z.string().trim().min(1);
const searchQuery = nonBlank.max(200);
/** The client sends `karaoke ` plus the typed query, so search allows that prefix. */
const KARAOKE_PREFIX = 'karaoke ';
const youtubeSearchQuery = nonBlank.max(200 + KARAOKE_PREFIX.length);

export const youtubeSearchBodySchema = z.object({
    query: youtubeSearchQuery,
    continuation: nonBlank.optional(),
});

export const youtubeSearchSuggestionsBodySchema = z.object({
    query: searchQuery,
});

export const youtubePlaylistDetailsBodySchema = z.object({
    playlistUrlOrId: nonBlank,
    videoLimit: z.number().int().positive().max(200).optional(),
    fetchAll: z.boolean().optional(),
});

export const youtubeRelatedBodySchema = z.object({
    videoId: nonBlank,
    continuation: nonBlank.optional(),
});

export const youtubeCheckEmbeddableBodySchema = z.object({
    videoIds: z.array(nonBlank).min(1).max(20),
});
