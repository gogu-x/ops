import { ref } from 'vue'
import { defineStore } from 'pinia'
import api from '../api/client'
import { hasUserPermission, type UserPermission } from '../utils/permissions'
import { clearSession } from '../utils/sso'

export interface User {
  id: string
  username: string
  role: string
  project_ids?: string[]
  permissions?: string[]
  disabled: boolean
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref<User | null>(JSON.parse(sessionStorage.getItem('ops_user') || 'null'))

  function hasPermission(permission: UserPermission) {
    return hasUserPermission(user.value, permission)
  }

  function logout() {
    user.value = null
    clearSession(sessionStorage)
  }

  async function loadCurrentUser() {
    const token = sessionStorage.getItem('ops_access_token')
    if (!token) return
    try {
      const { data } = await api.get<{ data: User }>('/me')
      if (sessionStorage.getItem('ops_access_token') !== token) return
      user.value = data.data
      sessionStorage.setItem('ops_user', JSON.stringify(data.data))
    } catch {
      // The API client clears the session on 401. Keep cached permissions on network errors.
      if (!sessionStorage.getItem('ops_access_token')) user.value = null
    }
  }

  return { user, hasPermission, loadCurrentUser, logout }
})
