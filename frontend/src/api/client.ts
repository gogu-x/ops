import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { clearSession } from '../utils/sso'

const api = axios.create({
  baseURL: '/api',
  timeout: 15000,
})

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = sessionStorage.getItem('ops_access_token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

api.interceptors.response.use(
  (response) => response,
  (error: AxiosError) => {
    if (error.response?.status === 401) {
      clearSession(sessionStorage)
      location.replace('/login')
    }
    return Promise.reject(error)
  }
)
export default api
