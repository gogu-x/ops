export type UserPermission =
  | 'dashboard.view'
  | 'projects.view'
  | 'services.view'
  | 'services.manage'
  | 'service_types.view'
  | 'service_types.manage'
  | 'rollout_templates.manage'
  | 'hosts.view'
  | 'hosts.manage'
  | 'services.create'
  | 'services.edit'
  | 'services.delete'
  | 'services.deploy'
  | 'services.start'
  | 'services.stop'
  | 'services.restart'
  | 'services.update_image'
  | 'services.remove_container'
  | 'services.rollback'
  | 'services.batch'
  | 'services.environment_create'
  | 'services.environment_edit'
  | 'services.environment_delete'
  | 'services.rollout_create'
  | 'services.rollout_pause'
  | 'services.rollout_resume'
  | 'services.rollout_retry'
  | 'services.auto_create'
  | 'services.auto_edit'
  | 'services.auto_enable'
  | 'services.auto_disable'
  | 'hosts.create'
  | 'hosts.edit'
  | 'hosts.test'
  | 'hosts.delete'
  | 'service_types.create'
  | 'service_types.edit'
  | 'service_types.delete'

export function hasUserPermission(user: { role?: string; permissions?: string[] } | null, permission: UserPermission) {
  if (user?.role === 'admin') return true
  const permissions = user?.permissions || []
  if (permissions.includes(permission)) return true
  const module = permission.split('.')[0]
  if (!['services', 'hosts', 'service_types'].includes(module)) return false
  return permissions.includes(module + '.manage') ||
    (permission === module + '.view' && permissions.some(item => item.startsWith(module + '.')))
}

