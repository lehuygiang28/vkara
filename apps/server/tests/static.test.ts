import { describe, expect, it } from 'vitest';

import { createRoomActor } from '../src/actor';
import { createApp } from '../src/app';
import { memoryRoomStore } from '../src/store';

describe('client shell', () => {
    it('serves the phone page without storing the HTML', async () => {
        const actor = createRoomActor({ store: memoryRoomStore() });
        const { app } = createApp(actor);
        const response = await app.request('http://localhost/vi');
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('no-store, must-revalidate');
        const html = await response.text();
        expect(html).toContain('tv-polyfills.js');
    });
});
