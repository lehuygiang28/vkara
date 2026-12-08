import { expect, it } from 'vitest';
import { formatUploadedAt } from '@/lib/format-uploaded-at';
import vi from '@/locales/vi';

const samples = [
    ['just now', 'Vừa xong'],
    ['1 second ago', '1 giây trước'],
    ['8 seconds ago', '8 giây trước'],
    ['1 minute ago', '1 phút trước'],
    ['7 minutes ago', '7 phút trước'],
    ['1 hour ago', '1 giờ trước'],
    ['6 hours ago', '6 giờ trước'],
    ['1 day ago', '1 ngày trước'],
    ['5 days ago', '5 ngày trước'],
    ['1 week ago', '1 tuần trước'],
    ['4 weeks ago', '4 tuần trước'],
    ['1 month ago', '1 tháng trước'],
    ['3 months ago', '3 tháng trước'],
    ['1 year ago', '1 năm trước'],
    ['2 years ago', '2 năm trước'],
    ['Streamed on May 4, 2025', 'Streamed on May 4, 2025'],
    ['', ''],
];

it.each(samples)('formats upload metadata %j as %j for Vietnamese readers', (raw, expected) => {
    const translate: Parameters<typeof formatUploadedAt>[1] = (key, ...[params]) => {
        const template = vi[key];
        return params && 'count' in params ? template.replace('{count}', String(params.count)) : template;
    };
    expect(formatUploadedAt(raw, translate)).toBe(expected);
});
