import { describe, expect, it } from 'vitest';
import { collectTikTokItemCoverUrls } from '../src/cover';

import {
    getTikTokThumbnailUrl,
    normalizeTikTokThumbnails,
    pickTikTokThumbnailUrl,
} from '../src/thumbnails';
import {
    getVideoThumbnailSrcSet,
    getVideoThumbnailUrl as resolveVideoThumbnailUrl,
} from '../src/thumbnails-resolver';

it('collects distinct cover choices when a photo post has no slide metadata', () => {
    const cover = 'https://p16.tiktokcdn.com/photo';
    const share = 'https://p16.tiktokcdn.com/share';
    const avatar = 'https://p16.tiktokcdn.com/avatar';
    const item = { id: 'photo', desc: '', createTime: 0 };
    expect(
        collectTikTokItemCoverUrls({
            ...item,
            imagePost: {
                cover: { imageURL: { urlList: [cover, '', 'data:image/png,test'] } },
                shareCover: { imageURL: { urlList: [cover, share] } },
            },
            author: {
                uniqueId: 'singer',
                nickname: 'Singer',
                avatarLarger: avatar,
                avatarMedium: avatar,
            },
        }),
    ).toEqual([cover, share, avatar]);
    expect(collectTikTokItemCoverUrls({ ...item, imagePost: { shareCover: {} } })).toEqual([]);
});

it('prefers original art, then falls back to the largest measured CDN image', () => {
    const base = 'https://p16.tiktokcdn.com/';
    const variants = [
        { url: base + 'large', width: 540, height: 960 },
        { url: base + 'small', width: 100, height: 100 },
        { url: base + 'unknown-b' },
        { url: base + 'unknown-a' },
    ];
    expect(pickTikTokThumbnailUrl({ thumbnails: variants })).toBe(base + 'large');
    expect(
        pickTikTokThumbnailUrl({ thumbnails: [...variants, { url: base + 'origin.image' }] }),
    ).toBe(base + 'origin.image');
    expect(pickTikTokThumbnailUrl({ thumbnails: undefined })).toBe('');
});

it('only offers a YouTube srcset for videos without TikTok artwork or identity', () => {
    const video = { id: 'clip', url: 'https://www.youtube.com/watch?v=clip', thumbnails: [] };
    expect(getVideoThumbnailSrcSet({ video })).toContain('/vi/clip/mqdefault.jpg 320w');
    expect(
        getVideoThumbnailSrcSet({
            video: { ...video, url: 'https://www.tiktok.com/@a/video/123' },
        }),
    ).toBeUndefined();
    expect(
        getVideoThumbnailSrcSet({
            video: { ...video, thumbnails: [{ url: 'https://p16.tiktokcdn.com/a' }] },
        }),
    ).toBeUndefined();
});

describe('normalizeTikTokThumbnails', () => {
    it('keeps only TikTok CDN thumbnails', () => {
        const tiktokUrl =
            'https://p16-common-sign.tiktokcdn.com/tos-alisg-i-photomode-sg/cover~tplv-photomode-image.jpeg';
        const normalized = normalizeTikTokThumbnails([
            { url: tiktokUrl, width: 540, height: 960 },
            {
                url: 'https://i.ytimg.com/vi/7575874238628891922/maxresdefault.jpg',
                width: 1280,
                height: 720,
            },
        ]);

        expect(normalized).toHaveLength(1);
        expect(normalized[0]?.url).toBe(tiktokUrl);
    });
});

describe('pickTikTokThumbnailUrl', () => {
    it('ignores synthetic YouTube thumbnails mixed into TikTok payloads', () => {
        const tiktokUrl =
            'https://p19-common-sign.tiktokcdn.com/tos-alisg-i-photomode-sg/cover~tplv-photomode-image.jpeg';
        const picked = pickTikTokThumbnailUrl({
            thumbnails: [
                {
                    url: 'https://i.ytimg.com/vi/7575874238628891922/maxresdefault.jpg',
                    width: 1280,
                    height: 720,
                },
                { url: tiktokUrl, width: 540, height: 960 },
            ],
        });

        expect(picked).toBe(tiktokUrl);
    });
});

describe('getVideoThumbnailUrl (TikTok resolver)', () => {
    it('returns TikTok CDN art for room-synced videos', () => {
        const tiktokUrl =
            'https://p19-common-sign.tiktokcdn.com/tos-alisg-i-photomode-sg/cover~tplv-photomode-image.jpeg';
        const url = resolveVideoThumbnailUrl({
            video: {
                id: '7575874238628891922',
                source: 'tiktok',
                url: 'https://www.tiktok.com/@user/video/7575874238628891922',
                thumbnails: [
                    {
                        url: 'https://i.ytimg.com/vi/7575874238628891922/maxresdefault.jpg',
                        width: 1280,
                        height: 720,
                    },
                    { url: tiktokUrl, width: 540, height: 960 },
                ],
            },
            size: 'list',
        });

        expect(url).toBe(tiktokUrl);
    });
});

describe('getTikTokThumbnailUrl', () => {
    it('returns empty string for non-TikTok videos', () => {
        expect(
            getTikTokThumbnailUrl({
                video: {
                    source: 'youtube',
                    url: 'https://www.youtube.com/watch?v=abc',
                    thumbnails: [],
                },
            }),
        ).toBe('');
    });
});
