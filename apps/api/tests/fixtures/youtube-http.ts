export const FIRST_VIDEO = 'HX3UcwUYMjM';
export const SECOND_VIDEO = 'kJQP7kiw5Fk';
export const THIRD_VIDEO = 'OPf0YbXqDm0';
export const PLAYLIST_ID = 'PL1234567890abcdef1234567890abcd';
export const QUERY = 'night drive karaoke';

const thumbnail = (id: string) => ({
    thumbnails: [{ url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, width: 480, height: 360 }],
});

export function videoRenderer(videoId: string, title: string) {
    return {
        videoId,
        title: { runs: [{ text: title }] },
        thumbnail: thumbnail(videoId),
        lengthText: { simpleText: '3:21' },
        viewCountText: { simpleText: '1.2K views' },
        shortBylineText: {
            runs: [
                {
                    text: 'Night Drive Karaoke',
                    navigationEndpoint: {
                        browseEndpoint: { browseId: 'UC1234567890abcdefghijkl' },
                    },
                },
            ],
        },
        ownerBadges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED' } }],
    };
}

export function searchPageWithDuplicates() {
    return {
        ...initialSearch,
        contents: {
            twoColumnSearchResultsRenderer: {
                primaryContents: {
                    sectionListRenderer: {
                        contents: searchItems([
                            videoRenderer(FIRST_VIDEO, 'Night Drive'),
                            videoRenderer(SECOND_VIDEO, 'After Hours'),
                            videoRenderer(FIRST_VIDEO, 'Night Drive'),
                        ]),
                    },
                },
            },
        },
    };
}

function continuationItem(token: string) {
    return {
        continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token } } },
    };
}

function searchItems(rows: ReturnType<typeof videoRenderer>[], token?: string) {
    return [
        { itemSectionRenderer: { contents: rows.map((videoRenderer) => ({ videoRenderer })) } },
        ...(token ? [continuationItem(token)] : []),
    ];
}

export const initialSearch = {
    estimatedResults: '3',
    contents: {
        twoColumnSearchResultsRenderer: {
            primaryContents: {
                sectionListRenderer: {
                    contents: searchItems(
                        [videoRenderer(FIRST_VIDEO, 'Night Drive'), videoRenderer(THIRD_VIDEO, '')],
                        'search-page-2',
                    ),
                },
            },
        },
    },
};

export function searchContinuation(videoId: string, title: string, token?: string) {
    return {
        onResponseReceivedCommands: [
            {
                appendContinuationItemsAction: {
                    continuationItems: searchItems([videoRenderer(videoId, title)], token),
                },
            },
        ],
    };
}

export function relatedPage(videoId: string, title: string, token?: string) {
    return {
        onResponseReceivedEndpoints: [
            {
                appendContinuationItemsAction: {
                    continuationItems: [
                        { compactVideoRenderer: videoRenderer(videoId, title) },
                        ...(token ? [continuationItem(token)] : []),
                    ],
                },
            },
        ],
    };
}

export const playlistBrowse = (includeVideos = true) => ({
    metadata: {
        playlistMetadataRenderer: {
            title: 'Late Night Karaoke',
            playlistUrl: `https://www.youtube.com/playlist?list=${PLAYLIST_ID}`,
        },
    },
    sidebar: {
        playlistSidebarRenderer: {
            items: [
                {
                    playlistSidebarPrimaryInfoRenderer: {
                        thumbnailRenderer: {
                            playlistVideoThumbnailRenderer: { thumbnail: thumbnail(FIRST_VIDEO) },
                        },
                        stats: [{ runs: [{ text: '3 videos' }] }, { simpleText: 'Updated today' }],
                    },
                },
            ],
        },
    },
    contents: {
        twoColumnBrowseResultsRenderer: {
            tabs: [
                {
                    tabRenderer: {
                        content: {
                            sectionListRenderer: {
                                contents: [
                                    {
                                        itemSectionRenderer: {
                                            contents: includeVideos
                                                ? [
                                                      {
                                                          playlistVideoRenderer: videoRenderer(
                                                              FIRST_VIDEO,
                                                              'Night Drive',
                                                          ),
                                                      },
                                                      continuationItem('playlist-page-2'),
                                                  ]
                                                : [{ playlistVideoListRenderer: { contents: [] } }],
                                        },
                                    },
                                ],
                            },
                        },
                    },
                },
            ],
        },
    },
});

export const playlistContinuation = {
    onResponseReceivedActions: [
        {
            appendContinuationItemsAction: {
                continuationItems: [
                    { playlistVideoRenderer: videoRenderer(SECOND_VIDEO, 'After Hours') },
                    { playlistVideoRenderer: videoRenderer(THIRD_VIDEO, 'City Lights') },
                ],
            },
        },
    ],
};
