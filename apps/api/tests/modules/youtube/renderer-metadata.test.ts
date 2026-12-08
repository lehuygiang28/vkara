import { describe, expect, it } from 'vitest';

import {
    extractRendererMetadata,
    mergeRendererMetadata,
    normalizeLockupChannelLabel,
} from '@/modules/youtube/renderer-metadata';

describe('extractRendererMetadata lockup playlists', () => {
    it('parses Vietnamese view counts and ignores relative upload dates', () => {
        const metadata = extractRendererMetadata({
            lockupViewModel: {
                contentId: 'kXUjz4xQKRo',
                contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
                metadata: {
                    lockupMetadataViewModel: {
                        metadata: {
                            contentMetadataViewModel: {
                                metadataRows: [
                                    {
                                        metadataParts: [
                                            { text: { content: 'Phương Mỹ Chi and 2 more' } },
                                        ],
                                    },
                                    {
                                        metadataParts: [
                                            { text: { content: '31.1M lượt xem' } },
                                            { text: { content: '2 tuần trước' } },
                                        ],
                                    },
                                ],
                            },
                        },
                    },
                },
            },
        });

        expect(metadata.viewCountByVideoId.get('kXUjz4xQKRo')).toBe(31_100_000);
        expect(metadata.channelNameByVideoId.get('kXUjz4xQKRo')).toBe('Phương Mỹ Chi');
    });

    it('normalizes collab lockup channel labels', () => {
        expect(normalizeLockupChannelLabel('Phương Mỹ Chi and 2 more')).toBe('Phương Mỹ Chi');
        expect(normalizeLockupChannelLabel('Phương Mỹ Chi and DTAP')).toBe(
            'Phương Mỹ Chi and DTAP',
        );
    });

    it('reads mix panel renderer view counts', () => {
        const metadata = extractRendererMetadata({
            playlistPanelVideoRenderer: {
                videoId: 'mixVideo1111',
                shortViewsText: { simpleText: '2.5M views' },
            },
        });

        expect(metadata.viewCountByVideoId.get('mixVideo1111')).toBe(2_500_000);
    });

    it('uses the direct count first and finds nested audience counts for live renders without one', () => {
        const metadata = extractRendererMetadata([
            {
                compactVideoRenderer: {
                    videoId: 'direct',
                    viewCountText: { content: '1.2K views' },
                    shortViewCountText: { simpleText: '2K views' },
                    badges: [{ label: { simpleText: '99 watching' } }],
                },
            },
            {
                videoRenderer: {
                    videoId: 'live',
                    viewCountText: { runs: [{}] },
                    badges: [
                        { label: { content: 'LIVE' } },
                        { label: { runs: [{ text: '714 ' }, { text: 'watching' }] } },
                    ],
                },
            },
            {
                playlistVideoRenderer: {
                    videoId: 'no-views',
                    viewCountText: { simpleText: 'No views' },
                },
            },
        ]);

        expect(metadata.viewCountByVideoId).toEqual(
            new Map([
                ['direct', 1200],
                ['live', 714],
            ]),
        );
    });

    it('joins split lockup text without dropping a count that has no trailing upload date', () => {
        const metadata = extractRendererMetadata({
            lockupViewModel: {
                contentId: 'split',
                contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
                metadata: {
                    lockupMetadataViewModel: {
                        metadata: {
                            contentMetadataViewModel: {
                                metadataRows: [
                                    {
                                        metadataParts: [
                                            { text: { runs: [{ text: ' Artist' }, {}] } },
                                            { text: { simpleText: ' and 2 more ' } },
                                        ],
                                    },
                                    {
                                        metadataParts: [
                                            { text: { content: '4.2K' } },
                                            { text: { simpleText: ' views' } },
                                            { text: {} },
                                        ],
                                    },
                                ],
                            },
                        },
                    },
                },
            },
        });

        expect(metadata.viewCountByVideoId.get('split')).toBe(4200);
        expect(metadata.channelNameByVideoId.get('split')).toBe('Artist');
    });

    it('preserves compact multipliers in localized live audience labels', () => {
        const metadata = extractRendererMetadata({
            contents: [
                {
                    videoRenderer: {
                        videoId: 'live-vi',
                        badges: [{ label: { content: '1.2K đang xem' } }],
                    },
                },
                {
                    compactVideoRenderer: {
                        videoId: 'live-en',
                        shortViewCountText: { simpleText: '2.5K watching now' },
                    },
                },
            ],
        });

        expect(metadata.viewCountByVideoId).toEqual(
            new Map([
                ['live-vi', 1200],
                ['live-en', 2500],
            ]),
        );
    });

    it('keeps artist verification from duplicate cards and ignores lockups without video metadata', () => {
        const metadata = extractRendererMetadata({
            contents: [
                {
                    compactVideoRenderer: {
                        videoId: 'artist',
                        ownerBadges: [
                            { metadataBadgeRenderer: { label: 'Premium' } },
                            {
                                metadataBadgeRenderer: {
                                    style: 'BADGE_STYLE_TYPE_VERIFIED_ARTIST',
                                },
                            },
                        ],
                        shortViewCountText: { runs: [{ text: '1,234 ' }, { text: 'views' }] },
                    },
                },
                { playlistVideoRenderer: { videoId: 'artist' } },
                {
                    lockupViewModel: {
                        contentType: 'LOCKUP_CONTENT_TYPE_PLAYLIST',
                        contentId: 'playlist',
                    },
                },
                { lockupViewModel: { contentType: 'LOCKUP_CONTENT_TYPE_VIDEO' } },
                {
                    lockupViewModel: {
                        contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
                        contentId: 'sparse',
                        metadata: {
                            lockupMetadataViewModel: {
                                metadata: {
                                    contentMetadataViewModel: {
                                        metadataRows: [
                                            { metadataParts: [{ text: { content: ' ' } }] },
                                            {
                                                metadataParts: [
                                                    { text: { simpleText: '1,204 views' } },
                                                ],
                                            },
                                        ],
                                    },
                                },
                            },
                        },
                    },
                },
                {
                    lockupViewModel: {
                        contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
                        contentId: 'loading',
                    },
                },
            ],
        });

        expect(metadata).toEqual({
            verifiedByVideoId: new Map([['artist', true]]),
            viewCountByVideoId: new Map([
                ['artist', 1234],
                ['sparse', 1204],
            ]),
            channelNameByVideoId: new Map(),
        });
    });

    it('does not infer counts from empty metadata parts or an upload date by itself', () => {
        const metadataRows = [
            { metadataParts: [{ text: { simpleText: '' } }, { text: {} }] },
            { metadataParts: [{ text: {} }, { text: { content: 'yesterday' } }] },
        ];
        const metadata = extractRendererMetadata({
            contents: [
                null,
                {
                    compactVideoRenderer: {
                        videoId: 'loading',
                        shortViewCountText: {},
                        badges: [null, { label: { content: 'LIVE' } }],
                    },
                },
                {
                    lockupViewModel: {
                        contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
                        contentId: 'lockup',
                        metadata: {
                            lockupMetadataViewModel: {
                                metadata: { contentMetadataViewModel: { metadataRows } },
                            },
                        },
                    },
                },
            ],
        });

        expect(metadata.viewCountByVideoId.size).toBe(0);
        expect(metadata.channelNameByVideoId.size).toBe(0);
    });
});

describe('mergeRendererMetadata', () => {
    it('ORs verified flags and lets later pages override view counts', () => {
        const first = extractRendererMetadata({
            videoRenderer: {
                videoId: 'vid1',
                viewCountText: { simpleText: '100 views' },
            },
        });
        const second = extractRendererMetadata({
            videoRenderer: {
                videoId: 'vid1',
                viewCountText: { simpleText: '200 views' },
                ownerBadges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED' } }],
            },
        });

        const merged = mergeRendererMetadata(first, second);

        expect(merged.viewCountByVideoId.get('vid1')).toBe(200);
        expect(merged.verifiedByVideoId.get('vid1')).toBe(true);
    });

    it('retains the first channel label and verification when later pages disagree', () => {
        const first = {
            channelNameByVideoId: new Map([['song', 'First Artist']]),
            verifiedByVideoId: new Map([['song', true]]),
            viewCountByVideoId: new Map([['song', 100]]),
        };
        const second = {
            channelNameByVideoId: new Map([
                ['song', 'Other Artist'],
                ['extra', 'New Artist'],
            ]),
            verifiedByVideoId: new Map([
                ['song', false],
                ['extra', false],
            ]),
            viewCountByVideoId: new Map([['song', 240]]),
        };

        expect(mergeRendererMetadata(first, second)).toEqual({
            channelNameByVideoId: new Map([
                ['song', 'First Artist'],
                ['extra', 'New Artist'],
            ]),
            verifiedByVideoId: new Map([
                ['song', true],
                ['extra', false],
            ]),
            viewCountByVideoId: new Map([['song', 240]]),
        });
    });
});
