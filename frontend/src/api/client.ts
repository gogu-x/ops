import { clearSession } from '../utils/sso'

export interface RequestOptions {
  params?: Record<string, string | number | boolean | undefined>
  timeout?: number
}

export class ApiError extends Error {
  status?: number
  response?: { status?: number; data?: { error?: string; code?: string } }

  constructor(message: string, status?: number, data?: { error?: string; code?: string }) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.response = { status, data }
  }
}

export function getErrorMessage(error: unknown, fallback = '操作失败'): string {
  if (error instanceof ApiError) return error.response?.data?.error || error.message || fallback
  const maybe = error as { response?: { data?: { error?: string } }; message?: string } | null
  return maybe?.response?.data?.error || maybe?.message || fallback
}

function buildUrl(path: string, params?: RequestOptions['params']): string {
  const url = path.startsWith('/api') ? path : `/api${path.startsWith('/') ? path : `/${path}`}`
  if (!params) return url
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `${url}?${qs}` : url
}

async function request<T>(method: string, path: string, body?: unknown, options?: RequestOptions): Promise<{ data: T }> {
  const token = sessionStorage.getItem('ops_access_token')
  const headers: Record<string, string> = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  const controller = new AbortController()
  const timeoutMs = options?.timeout ?? 15000
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)

  try {
    const res = await fetch(buildUrl(path, options?.params), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })

    if (res.status === 401) {
      clearSession(sessionStorage)
      location.replace('/login')
      throw new ApiError('登录已失效', 401)
    }

    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      const msg = (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string')
        ? data.error
        : `请求失败 (${res.status})`
      throw new ApiError(msg, res.status, data)
    }

    return { data: data as T }
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('请求超时，请稍后重试')
    }
    throw error
  } finally {
    window.clearTimeout(timer)
  }
}

const api = {
  get<T>(path: string, options?: RequestOptions) {
    return request<T>('GET', path, undefined, options)
  },
  post<T>(path: string, body?: unknown, options?: RequestOptions) {
    return request<T>('POST', path, body, options)
  },
  put<T>(path: string, body?: unknown, options?: RequestOptions) {
    return request<T>('PUT', path, body, options)
  },
  delete<T>(path: string, options?: RequestOptions) {
    return request<T>('DELETE', path, undefined, options)
  },
}

export default api
