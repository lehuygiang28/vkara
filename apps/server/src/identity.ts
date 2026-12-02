import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export type DeviceCredential = {
    deviceId: string;
    secret: string;
    secretHash: string;
};

export function hashSecret(value: string): string {
    return createHash('sha256').update(value).digest('base64url');
}

export function secretsMatch(expectedHash: string, presented: string): boolean {
    const actual = Buffer.from(hashSecret(presented));
    const expected = Buffer.from(expectedHash);
    if (actual.length !== expected.length) return false;
    return timingSafeEqual(actual, expected);
}

export function mintDevice(): DeviceCredential {
    const deviceId = randomBytes(16).toString('base64url');
    const secret = randomBytes(32).toString('base64url');
    return { deviceId, secret, secretHash: hashSecret(secret) };
}

export function randomRoomCode(): string {
    return randomInt(0, 10_000).toString().padStart(4, '0');
}
