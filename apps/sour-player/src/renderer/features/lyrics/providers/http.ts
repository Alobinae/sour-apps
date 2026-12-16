import { fetch } from '@tauri-apps/plugin-http';

// Requests to the lyrics sites go through the desktop shell (no CORS there), as the Electron main process
// did with axios.

interface GetOptions {
    headers?: Record<string, string>;
    params?: Record<string, number | string | undefined>;
    timeout?: number;
}

const withParams = (url: string, params?: GetOptions['params']) => {
    if (!params) {
        return url;
    }
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== '') {
            search.set(key, String(value));
        }
    }
    const query = search.toString();
    return query ? `${url}${url.includes('?') ? '&' : '?'}${query}` : url;
};

const request = async (url: string, options: GetOptions = {}) => {
    const controller = new AbortController();
    const timer = options.timeout
        ? window.setTimeout(() => controller.abort(), options.timeout)
        : undefined;
    try {
        const response = await fetch(withParams(url, options.params), {
            headers: options.headers,
            method: 'GET',
            signal: controller.signal,
        });
        if (!response.ok) {
            throw new Error(`${new URL(url).host} answered ${response.status}`);
        }
        return response;
    } finally {
        window.clearTimeout(timer);
    }
};

export const getJson = async <T>(url: string, options?: GetOptions): Promise<T> =>
    (await request(url, options)).json() as Promise<T>;

export const getText = async (url: string, options?: GetOptions): Promise<string> =>
    (await request(url, options)).text();
