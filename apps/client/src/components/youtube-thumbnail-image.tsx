import { useCallback, useEffect, useState, type ImgHTMLAttributes } from 'react';

import {
    getNextYouTubeThumbnailFallback,
    isYouTubeThumbnailHost,
    isYouTubeThumbnailPlaceholder,
} from '@vkara/youtube';

type YouTubeThumbnailImageProps = Omit<
    ImgHTMLAttributes<HTMLImageElement>,
    'src' | 'onError' | 'onLoad'
> & {
    src: string;
    videoId: string;
    size: 'list' | 'large';
};

/** Steps the thumbnail down maxres, sd, hq, then mq when a slot 404s. */
export function YouTubeThumbnailImage({
    src: initialSrc,
    videoId,
    size,
    srcSet: initialSrcSet,
    alt,
    ...imageProps
}: YouTubeThumbnailImageProps) {
    const [src, setSrc] = useState(initialSrc);
    const [srcSet, setSrcSet] = useState(initialSrcSet);

    useEffect(() => {
        setSrc(initialSrc);
        setSrcSet(initialSrcSet);
    }, [initialSrc, initialSrcSet, videoId]);

    const fallbackToNext = useCallback(
        (currentUrl: string) => {
            if (!isYouTubeThumbnailHost(currentUrl)) {
                return false;
            }
            const next = getNextYouTubeThumbnailFallback(currentUrl, videoId, size);
            if (next && next !== currentUrl) {
                setSrcSet(undefined);
                setSrc(next);
                return true;
            }
            return false;
        },
        [videoId, size],
    );

    const onError = useCallback(
        (event: React.SyntheticEvent<HTMLImageElement>) => {
            const img = event.currentTarget;
            fallbackToNext(img.currentSrc || img.src);
        },
        [fallbackToNext],
    );

    const onLoad = useCallback(
        (event: React.SyntheticEvent<HTMLImageElement>) => {
            const img = event.currentTarget;
            const loadedUrl = img.currentSrc || img.src;
            if (
                isYouTubeThumbnailHost(loadedUrl) &&
                isYouTubeThumbnailPlaceholder(img.naturalWidth, loadedUrl)
            ) {
                fallbackToNext(loadedUrl);
            }
        },
        [fallbackToNext],
    );

    return (
        <img
            {...imageProps}
            alt={alt}
            src={src}
            {...(srcSet ? { srcSet } : {})}
            onLoad={onLoad}
            onError={onError}
        />
    );
}
