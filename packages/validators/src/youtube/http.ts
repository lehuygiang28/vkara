import { z } from 'zod';

const nonBlank = z.string().trim().min(1);

export const youtubeSearchBodySchema = z.object({
    query: nonBlank,
    continuation: nonBlank.optional(),
});

export const youtubeSearchSuggestionsBodySchema = z.object({
    query: nonBlank,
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
