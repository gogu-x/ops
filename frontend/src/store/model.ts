import { makeAutoObservable, runInAction } from 'mobx'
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

export type Page = 'home' | 'services' | 'serviceTypes' | 'rollouts' | 'autoOpen' | 'projects' | 'hosts' | 'login'

export const pagePaths: Record<Page, string> = {
  home: '/',
  services: '/services',
  serviceTypes: '/services/types',
  rollouts: '/services/rollouts',
  autoOpen: '/services/auto-open',
  projects: '/projects',
  hosts: '/hosts',
  login: '/login',
}

const pathToPage: Record<string, Page> = {
  '/': 'home',
  '/services': 'services',
  '/services/types': 'serviceTypes',
  '/services/rollouts': 'rollouts',
  '/services/auto-open': 'autoOpen',
  '/projects': 'projects',
  '/hosts': 'hosts',
  '/login': 'login',
}

function readStoredUser(): User | null {
  try {
    return JSON.parse(sessionStorage.getItem('ops_user') || 'null')
  } catch {
    return null
  }
}

function parseQuery(search: string): Record<string, string> {
  const result: Record<string, string> = {}
  const params = new URLSearchParams(search)
  params.forEach((value, key) => {
    result[key] = value
  })
  return result
}

export class OpsModel {
  user: User | null = readStoredUser()
  page: Page = 'home'
  query: Record<string, string> = {}
  refreshTick = 0
  private onPopStateBound: () => void

  constructor() {
    makeAutoObservable(this, {}, { autoBind: true })
    this.syncFromLocation(true)
    this.onPopStateBound = () => this.syncFromLocation(false)
    window.addEventListener('popstate', this.onPopStateBound)
  }

  get authenticated(): boolean {
    return Boolean(sessionStorage.getItem('ops_access_token'))
  }

  hasPermission(permission: UserPermission): boolean {
    return hasUserPermission(this.user, permission)
  }

  defaultPage(): Page {
    if (this.hasPermission('dashboard.view')) return 'home'
    if (this.hasPermission('services.view')) return 'services'
    if (this.hasPermission('service_types.view')) return 'serviceTypes'
    if (this.hasPermission('projects.view')) return 'projects'
    if (this.hasPermission('hosts.view')) return 'hosts'
    return 'login'
  }

  canAccess(target: Page): boolean {
    if (target === 'login') return true
    if (!this.authenticated) return false
    switch (target) {
      case 'home':
        return this.hasPermission('dashboard.view')
      case 'serviceTypes':
        return this.hasPermission('service_types.view') || this.hasPermission('services.view')
      case 'services':
      case 'rollouts':
      case 'autoOpen':
        return this.hasPermission('services.view')
      case 'projects':
        return this.hasPermission('projects.view')
      case 'hosts':
        return this.hasPermission('hosts.view')
      default:
        return false
    }
  }

  private resolveAuthorizedPage(requested: Page): Page {
    if (!this.authenticated) return 'login'
    if (requested === 'login') {
      const fallback = this.defaultPage()
      return fallback === 'login' ? 'login' : fallback
    }
    if (!this.canAccess(requested)) return this.defaultPage()
    return requested
  }

  private syncFromLocation(replaceIfRedirected: boolean) {
    const pathname = location.pathname.replace(/\/+$/, '') || '/'
    const requested = pathToPage[pathname] || 'home'
    const resolved = this.resolveAuthorizedPage(requested)
    const nextQuery = resolved === requested ? parseQuery(location.search) : {}

    this.page = resolved
    this.query = nextQuery

    const expectedPath = pagePaths[resolved]
    if (replaceIfRedirected && pathname !== expectedPath) {
      const qs = new URLSearchParams(nextQuery).toString()
      history.replaceState(null, '', qs ? `${expectedPath}?${qs}` : expectedPath)
    }
  }

  go(target: Page, query: Record<string, string | undefined> = {}) {
    const resolved = this.resolveAuthorizedPage(target)
    const cleanQuery: Record<string, string> = {}
    if (resolved === target) {
      for (const [k, v] of Object.entries(query)) {
        if (v) cleanQuery[k] = v
      }
    }
    this.page = resolved
    this.query = cleanQuery
    const path = pagePaths[resolved]
    const qs = new URLSearchParams(cleanQuery).toString()
    const nextUrl = qs ? `${path}?${qs}` : path
    if (location.pathname + location.search !== nextUrl) {
      history.pushState(null, '', nextUrl)
    }
  }

  triggerRefresh() {
    this.refreshTick += 1
  }

  logout() {
    this.user = null
    clearSession(sessionStorage)
    this.go('login')
  }

  async loadCurrentUser() {
    const token = sessionStorage.getItem('ops_access_token')
    if (!token) return
    try {
      const { data } = await api.get<{ data: User }>('/me')
      if (sessionStorage.getItem('ops_access_token') !== token) return
      runInAction(() => {
        this.user = data.data
        sessionStorage.setItem('ops_user', JSON.stringify(data.data))
        this.syncFromLocation(true)
      })
    } catch {
      if (!sessionStorage.getItem('ops_access_token')) {
        runInAction(() => {
          this.user = null
          this.go('login')
        })
      }
    }
  }
}
