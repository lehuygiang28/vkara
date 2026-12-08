import { describe, expect, it, vi } from 'vitest';

const QrScanner = vi.hoisted(() =>
    vi.fn().mockImplementation(function QrScannerMock(
        this: { setInversionMode: ReturnType<typeof vi.fn> },
        _video: HTMLVideoElement,
        _onDecode: (data: string) => void,
        options: { calculateScanRegion: (video: HTMLVideoElement) => unknown },
    ) {
        this.setInversionMode = vi.fn();
        options.calculateScanRegion({
            videoWidth: 1920,
            videoHeight: 1080,
        } as HTMLVideoElement);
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
        expect(region.width).toBe(Math.floor(1080 * 0.92));
        expect(region.downScaledWidth).toBe(400);

        const tall = { videoWidth: 720, videoHeight: 1280 } as HTMLVideoElement;
        const tallRegion = calculateTvFriendlyScanRegion(tall);
        expect(tallRegion.height).toBe(tallRegion.width);
        expect(tallRegion.downScaledHeight).toBe(400);
    });

    it('creates a scanner with inversion enabled', () => {
        const video = { videoWidth: 100, videoHeight: 100 } as HTMLVideoElement;
        const onDecode = vi.fn();
        const scanner = createQrScanner(video, onDecode);

        expect(QrScanner).toHaveBeenCalled();
        expect(scanner.setInversionMode).toHaveBeenCalledWith('both');
    });
});