import { NextResponse } from 'next/server';

import { env } from '@/env';

export function GET() {
    const sttUrl = env.STT_URL?.trim();

    return NextResponse.json({
        sttAvailable: Boolean(sttUrl),
    });
}