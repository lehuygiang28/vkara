import type { ImgHTMLAttributes } from 'react';

export type ImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & {
    src: string | { src: string };
    fill?: boolean;
    priority?: boolean;
    unoptimized?: boolean;
};

export default function Image({
    src,
    alt,
    fill: _fill,
    priority: _priority,
    unoptimized: _unoptimized,
    ...rest
}: ImageProps) {
    const resolved = typeof src === 'string' ? src : src.src;
    return <img src={resolved} alt={alt ?? ''} {...rest} />;
}
