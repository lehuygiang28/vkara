import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router';
import Locale from 'intl-locale-textinfo-polyfill';

import { ActionFeedbackHost } from '@/components/action-feedback';
import { AppErrorBoundary } from '@/components/sentry/app-error-boundary';
import YoutubePlayerPage from '@/components/pages/youtube';
import TvPage from '@/components/pages/tv/tv-page';
import { Toaster } from '@/components/ui/toaster';
import { isAppLocale } from '@/lib/locale-path';
import { queryClient } from '@/query/client';
import { I18nProvider } from '@/providers/i18n-provider';
import { ThemeProvider } from '@/providers/theme-provider';
import { WebSocketProvider } from '@/providers/websocket-provider';

import '@/styles/globals.css';
import '@/styles/tv-root-scale.css';
import '@/styles/tv-tokens.css';

function Shell({ children }: { children: React.ReactNode }) {
    const { locale } = useParams();
    if (!locale || !isAppLocale(locale)) {
        return <Navigate to="/vi" replace />;
    }
    const dir = new Locale(locale).textInfo.direction;
    if (typeof document !== 'undefined') {
        document.documentElement.lang = locale;
        document.documentElement.dir = dir;
    }
    return (
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
            <I18nProvider locale={locale}>
                <WebSocketProvider>
                    <AppErrorBoundary>{children}</AppErrorBoundary>
                    <ActionFeedbackHost />
                    <Toaster />
                </WebSocketProvider>
            </I18nProvider>
        </ThemeProvider>
    );
}

function Home() {
    return (
        <Shell>
            <YoutubePlayerPage />
        </Shell>
    );
}

function Tv() {
    return (
        <Shell>
            <TvPage />
        </Shell>
    );
}

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <QueryClientProvider client={queryClient}>
            <BrowserRouter>
                <Routes>
                    <Route path="/" element={<Navigate to="/vi" replace />} />
                    <Route path="/:locale" element={<Home />} />
                    <Route path="/:locale/tv" element={<Tv />} />
                </Routes>
            </BrowserRouter>
        </QueryClientProvider>
    </StrictMode>,
);
