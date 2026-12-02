import { createContext, createElement, useContext, type ReactNode } from 'react';
import en from './en';
import vi from './vi';

type Dictionary = Record<string, string>;
type Params = Record<string, string | number>;

const dictionaries: Record<'vi' | 'en', Dictionary> = {
    vi: vi as Dictionary,
    en: en as Dictionary,
};

const LocaleContext = createContext<'vi' | 'en'>('vi');

function fill(template: string, params?: Params): string {
    if (!params) return template;
    let text = template;
    for (const [key, value] of Object.entries(params)) {
        text = text.split(`{${key}}`).join(String(value));
    }
    return text;
}

function translate(locale: 'vi' | 'en', key: string, params?: Params): string {
    const primary = dictionaries[locale][key];
    const fallback = dictionaries.vi[key];
    return fill(primary ?? fallback ?? key, params);
}

export function I18nProviderClient({
    locale,
    children,
}: {
    locale: string;
    children: ReactNode;
    fallback?: ReactNode;
}) {
    const value = locale === 'en' ? 'en' : 'vi';
    return createElement(LocaleContext.Provider, { value }, children);
}

export function useI18n() {
    const locale = useContext(LocaleContext);
    return (key: string, params?: Params) => translate(locale, key, params);
}

export function useScopedI18n(scope: string) {
    const t = useI18n();
    return (key: string, params?: Params) => t(`${scope}.${key}`, params);
}

export function useCurrentLocale() {
    return useContext(LocaleContext);
}

export type SUPPORTED_LOCALES = 'vi' | 'en';
