import { describe, expect, it } from 'vitest';

import { buildStructuredData } from '@/lib/seo/structured-data';

describe('buildStructuredData', () => {
    it('names Lê Huy Giang as the application creator', () => {
        const schemas = buildStructuredData({
            locale: 'en',
            title: 'vkara',
            description: 'karaoke',
            siteName: 'vkara',
        });

        expect(schemas).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    '@type': 'WebApplication',
                    creator: {
                        '@type': 'Person',
                        name: 'Lê Huy Giang',
                        alternateName: '@lehuygiang28',
                        url: 'https://github.com/lehuygiang28',
                    },
                }),
            ]),
        );
    });
});
