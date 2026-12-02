import { useLocation, useNavigate } from 'react-router';

export function usePathname(): string {
    return useLocation().pathname;
}

export function useSearchParams(): URLSearchParams {
    return new URLSearchParams(useLocation().search);
}

export function useRouter() {
    const navigate = useNavigate();
    return {
        push: (href: string) => navigate(href),
        replace: (href: string) => navigate(href, { replace: true }),
        back: () => navigate(-1),
        refresh: () => undefined,
    };
}

export function notFound(): never {
    throw new Error('Not found');
}

export function redirect(url: string): never {
    window.location.assign(url);
    throw new Error('redirect');
}
