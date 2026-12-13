import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import api from '../api/client'
import type { UserPermission } from '../api/users'

export interface User {
  id: string
  username: string
  role: string
  project_ids?: string[]
  permissions?: string[]
  disabled: boolean
}

export function hasUserPermission(user: { role?: string; permissions?: string[] } | null, permission: UserPermission) {
  if (user?.role === 'admin') return true
  const permissions = user?.permissions || []
  if (permissions.includes(permission)) return true
  const module = permission.split('.')[0]
  if (!['services', 'hosts', 'service_types'].includes(module)) return false
  return permissions.includes(module + '.manage') ||
    (permission === module + '.view' && permissions.some(item => item.startsWith(module + '.')))
}

export const useAuthStore = defineStore('auth', () => {
  const accessToken = ref(sessionStorage.getItem('ops_access_token') || '')
  const user = ref<User | null>(JSON.parse(sessionStorage.getItem('ops_user') || 'null'))
  const isAuthenticated = computed(() => Boolean(accessToken.value))

  function hasPermission(permission: UserPermission) {
    return hasUserPermission(user.value, permission)
  }

  function clear() {
    accessToken.value = ''
    user.value = null
    sessionStorage.removeItem('ops_access_token')
    sessionStorage.removeItem('ops_user')
  }

  async function loadCurrentUser() {
    if (!accessToken.value) return
    try {
      const { data } = await api.get('/me')
      user.value = data.data
      sessionStorage.setItem('ops_user', JSON.stringify(data.data))
    } catch (error: any) {
      if (error?.response?.status === 401) clear()
    }
  }

  return { accessToken,user,isAuthenticated,hasPermission,loadCurrentUser,logout:clear,clear }
})
