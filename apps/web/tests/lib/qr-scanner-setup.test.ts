import { describe, expect, it, vi } from 'vitest';

const qrScannerCaptures = vi.hoisted(() => ({
    instances: [] as Array<{
        video: HTMLVideoElement;
        onDecode: (data: string) => void;
        options: {
            calculateScanRegion: (video: HTMLVideoElement) => unknown;
        };
    }>,
}));

const QrScanner = vi.hoisted(() =>
    vi.fn().mockImplementation(function QrScannerMock(
        this: { setInversionMode: ReturnType<typeof vi.fn> },
        video: HTMLVideoElement,
        onDecode: (data: string) => void,
        options: {
            calculateScanRegion: (video: HTMLVideoElement) => unknown;
        },
    ) {
        this.setInversionMode = vi.fn();
        qrScannerCaptures.instances.push({ video, onDecode, options });
    }),
);

vi.mock('qr-scanner', () => ({ default: QrScanner }));

import {
    calculateTvFriendlyScanRegion,
    createQrScanner,
} from '@/lib/qr-scanner-setup';

describe('qr scanner setup', () => {
    it('centers a large square scan region and caps downscale', () => {
        const wide = { videoWidth: 1920, videoHeight: 1080 } as HTMLVideoElement;
        const region = calculateTvFriendlyScanRegion(wide);
        const size = Math.floor(1080 * 0.92);
        expect(region).toEqual({
            x: Math.floor((1920 - size) / 2),
            y: Math.floor((1080 - size) / 2),
            width: size,
            height: size,
            downScaledWidth: 400,
            downScaledHeight: 400,
        });

        const tall = { videoWidth: 720, videoHeight: 1280 } as HTMLVideoElement;
        const tallRegion = calculateTvFriendlyScanRegion(tall);
        expect(tallRegion.height).toBe(tallRegion.width);
        expect(tallRegion.downScaledHeight).toBe(400);
    });

    it('wires the scanner to the video element, decode handler, and TV-friendly scan region', () => {
        const video = { videoWidth: 100, videoHeight: 100 } as HTMLVideoElement;
        const onDecode = vi.fn();
        const scanner = createQrScanner(video, onDecode);

        expect(QrScanner).toHaveBeenCalledOnce();
        expect(qrScannerCaptures.instances[0]?.video).toBe(video);

        const [, decodeHandler, options] = QrScanner.mock.calls[0] as [
            HTMLVideoElement,
            (result: { data: string }) => void,
            { calculateScanRegion: typeof calculateTvFriendlyScanRegion },
        ];
        expect(options.calculateScanRegion).toBe(calculateTvFriendlyScanRegion);
        decodeHandler({ data: 'room:1234' });
        expect(onDecode).toHaveBeenCalledWith('room:1234');

        const probe = { videoWidth: 640, videoHeight: 480 } as HTMLVideoElement;
        expect(options.calculateScanRegion(probe)).toEqual(calculateTvFriendlyScanRegion(probe));
        expect(calculateTvFriendlyScanRegion(probe).x).toBeGreaterThan(0);
        expect(calculateTvFriendlyScanRegion(probe).y).toBeGreaterThan(0);

        expect(scanner.setInversionMode).toHaveBeenCalledWith('both');
    });
});