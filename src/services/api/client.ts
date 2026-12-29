import { auth } from '../../lib/firebase.ts';

const DEFAULT_TIMEOUT_MS = 15000;

function resolveBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL as string | undefined;
  if (!configured) return '';
  return configured.replace(/\/+$/, '');
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, status: number, code = 'API_ERROR', details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface ApiRequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  timeoutMs?: number;
  requiresAuth?: boolean;
}

async function getBearerToken(requiresAuth: boolean): Promise<string | null> {
  if (!requiresAuth) return null;
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new ApiError('Please sign in to continue.', 401, 'UNAUTHORIZED');
  }
  return user.getIdToken();
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const {
    body,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    requiresAuth = true,
    headers: rawHeaders,
    signal: callerSignal,
    ...rest
  } = options;

  const baseUrl = resolveBaseUrl();
  const url = `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
  const token = await getBearerToken(requiresAuth);

  const headers = new Headers(rawHeaders);
  headers.set('Accept', 'application/json');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let serializedBody: string | FormData | undefined;
  if (body instanceof FormData) {
    serializedBody = body;
  } else if (body !== undefined) {
    if (!headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    serializedBody = JSON.stringify(body);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort('timeout'), timeoutMs);
  const onCallerAbort = () => controller.abort(callerSignal?.reason);
  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timeoutId);
      throw new ApiError('Request was cancelled.', 0, 'ABORTED');
    }
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  try {
    const response = await fetch(url, {
      ...rest,
      headers,
      body: serializedBody,
      signal: controller.signal,
    });

    if (response.status === 204) {
      return undefined as T;
    }

    const contentType = response.headers.get('content-type') ?? '';
    const isJson = contentType.includes('application/json');
    const payload = isJson ? await response.json().catch(() => null) : await response.text().catch(() => '');

    if (!response.ok) {
      const errorObj =
        payload && typeof payload === 'object' && 'error' in payload
          ? (payload as { error?: { message?: string; code?: string; details?: unknown } }).error
          : undefined;
      const fallbackMessage =
        response.status === 401
          ? 'Your session has expired. Please sign in again.'
          : response.status === 403
            ? 'You do not have permission to perform this action.'
            : response.status === 404
              ? 'The requested record was not found.'
              : response.status >= 500
                ? 'A server error occurred. Please try again.'
                : `Request failed with status ${response.status}.`;
      throw new ApiError(
        errorObj?.message || fallbackMessage,
        response.status,
        errorObj?.code || `HTTP_${response.status}`,
        errorObj?.details,
      );
    }

    return payload as T;
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      const isTimeout = controller.signal.reason === 'timeout';
      throw new ApiError(
        isTimeout
          ? 'The request timed out. Please check your connection and try again.'
          : 'Request was cancelled.',
        isTimeout ? 408 : 0,
        isTimeout ? 'TIMEOUT' : 'ABORTED',
      );
    }
    throw new ApiError(
      err instanceof Error ? err.message : 'Network error. Please try again.',
      0,
      'NETWORK_ERROR',
    );
  } finally {
    clearTimeout(timeoutId);
    if (callerSignal) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }
}

export async function apiDownload(
  path: string,
  fallbackFilename: string,
): Promise<void> {
  const baseUrl = resolveBaseUrl();
  const url = `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
  const token = await getBearerToken(true);

  const headers = new Headers();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(url, { method: 'GET', headers });
  } catch (err) {
    throw new ApiError(
      err instanceof Error ? err.message : 'Network error while exporting document.',
      0,
      'NETWORK_ERROR',
    );
  }

  if (!response.ok) {
    const contentType = response.headers.get('content-type') ?? '';
    const payload = contentType.includes('application/json')
      ? await response.json().catch(() => null)
      : null;
    const errorObj =
      payload && typeof payload === 'object' && 'error' in payload
        ? (payload as { error?: { message?: string; code?: string } }).error
        : undefined;
    const fallbackMessage =
      response.status === 401
        ? 'Your session has expired. Please sign in again.'
        : response.status === 403
          ? 'You do not have permission to export this document.'
          : response.status === 404
            ? 'The requested document was not found.'
            : response.status === 429
              ? 'Too many export requests. Please wait a moment and try again.'
              : response.status >= 500
                ? 'A server error occurred while generating the document. Please try again.'
                : 'Unable to export document file.';
    throw new ApiError(
      errorObj?.message || fallbackMessage,
      response.status,
      errorObj?.code || `HTTP_${response.status}`,
    );
  }

  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') ?? '';
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  const asciiMatch = disposition.match(/filename="([^"]+)"/i);
  let filename = fallbackFilename;
  if (utf8Match?.[1]) {
    try {
      filename = decodeURIComponent(utf8Match[1].trim());
    } catch {
      filename = asciiMatch?.[1] || fallbackFilename;
    }
  } else if (asciiMatch?.[1]) {
    filename = asciiMatch[1];
  }
  const safeFilename = filename.replace(/[/\\]/g, '_').replace(/[\u0000-\u001f\u007f]/g, '').trim() || fallbackFilename;

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = safeFilename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export const apiClient = {
  get: <T>(path: string, options?: ApiRequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'GET' }),
  post: <T>(path: string, body?: unknown, options?: ApiRequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'POST', body }),
  put: <T>(path: string, body?: unknown, options?: ApiRequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'PUT', body }),
  patch: <T>(path: string, body?: unknown, options?: ApiRequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'PATCH', body }),
  delete: <T>(path: string, options?: ApiRequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'DELETE' }),
};
