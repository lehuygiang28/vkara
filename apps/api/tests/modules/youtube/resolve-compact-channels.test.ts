import { describe, expect, it, vi } from 'vitest';
import { BaseChannel, Client, Video, VideoCompact } from 'youtubei';

import { resolveCompactVideoChannels } from '@/modules/youtube/resolve-compact-channels';
import { redis } from '@/redis';

describe('resolveCompactVideoChannels', () => {
    it('falls back to full video channels when compact search omits channel', async () => {
        const compact = {
            id: 'SlQR9iu09bQ',
            title: 'SON TUNG M-TP x TYGA | COME MY WAY | OFFICIAL MUSIC VIDEO',
            channel: {},
            getVideo: async () => ({
                channels: [
                    { id: 'UClyA28-01x4z60eWQ2kiNbA', name: 'Sơn Tùng M-TP Official' },
                    { id: 'UC-Eh1lR_tWVtv9AvxLybMtQ', name: 'Tyga' },
                ],
            }),
        } as never;

        const client = {} as never;
        const redisClient = {
            get: async () => null,
            set: async () => 'OK',
        } as never;

        const channels = await resolveCompactVideoChannels(compact, redisClient, true, client);

        expect(channels.map((channel) => channel.name)).toEqual(['Sơn Tùng M-TP Official', 'Tyga']);
    });

    it('uses lockup channel label before calling getVideo', async () => {
        const compact = {
            id: 'kXUjz4xQKRo',
            title: 'CHON MAT GUI VANG',
            channel: {},
            getVideo: async () => {
                throw new Error('should not be called');
            },
        } as never;

        const channels = await resolveCompactVideoChannels(
            compact,
            { get: async () => null, set: async () => 'OK' } as never,
            false,
            {} as never,
            'Phương Mỹ Chi',
        );

        expect(channels).toEqual([{ name: 'Phương Mỹ Chi', verified: false }]);
    });

    it('preserves the compact channel name and metadata when only its ID is missing', async () => {
        const client = new Client();
        const channel = new BaseChannel({ client, name: 'Night Duets' });
        const compact = new VideoCompact({ client, id: 'karaoke0001', channel });
        const request = vi.spyOn(compact, 'getVideo');
        expect(await resolveCompactVideoChannels(compact, redis, true, client)).toEqual([
            { name: 'Night Duets', verified: true },
        ]);
        expect(request).not.toHaveBeenCalled();
    });

    it('uses a full video single-channel fallback without dropping a name-only channel', async () => {
        const client = new Client();
        const compact = new VideoCompact({ client, id: 'karaoke0002' });
        const channel = new BaseChannel({ client, name: 'Night Duets' });
        vi.spyOn(compact, 'getVideo').mockResolvedValue(new Video({ client, channel }));
        expect(await resolveCompactVideoChannels(compact, redis, true, client)).toEqual([
            { name: 'Night Duets', verified: true },
        ]);
    });

    it('returns no channels when full data is missing, empty or unavailable', async () => {
        const client = new Client();
        const compact = new VideoCompact({ client, id: 'karaoke0003' });
        const lookup = vi
            .spyOn(compact, 'getVideo')
            .mockResolvedValueOnce(new Video({ client }))
            .mockRejectedValueOnce(new Error('provider unavailable'));
        expect(await resolveCompactVideoChannels(compact, redis)).toEqual([]);
        expect(lookup).not.toHaveBeenCalled();
        expect(await resolveCompactVideoChannels(compact, redis, false, client)).toEqual([]);
        expect(await resolveCompactVideoChannels(compact, redis, false, client)).toEqual([]);
        expect(lookup).toHaveBeenCalledTimes(2);
    });
});
