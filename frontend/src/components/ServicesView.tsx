import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { observer } from 'mobx-react-lite'
import { Alert, App as AntApp, Button, Checkbox, Drawer, Dropdown, Empty, Input, Modal, Progress, Select, Spin, Table, Tag } from 'antd'
import {
  CaretDownOutlined,
  CaretRightOutlined,
  CloseOutlined,
  DeploymentUnitOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  MoreOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import type { OpsModel } from '../store/model'
import { environmentApi, type Environment, type EnvironmentForm } from '../api/environments'
import { serviceApi, type ServiceParam, type ServiceParameterField, type ServiceType } from '../api/services'
import { hostApi, type Host } from '../api/hosts'
import { projectApi, type Project } from '../api/projects'
import {
  instanceApi,
  type BatchAction,
  type InstanceDeployment,
  type RestartPolicy,
  type ServiceInstance,
  type ServiceInstanceForm,
  type ServiceInstanceOperation,
} from '../api/instances'
import { eventApi } from '../api/events'
import { getErrorMessage } from '../api/client'
import { parameterOverrides } from '../utils/parameterOverrides'
import { ServiceParameterInputs } from './ServiceParameterInputs'
import { InstanceDetailDrawer, formatDateTime, imageVersion, type DetailTab } from './InstanceDetailDrawer'

const operationStorageKey = 'ops_service_instance_operation_id'
const startEventTypes = new Set([
  'deploy_succeeded',
  'update_image_succeeded',
  'rollback_succeeded',
  'container_started',
  'container_restarted',
])

const statusMeta: Record<string, { text: string; cls: string }> = {
  running: { text: '运行中', cls: '' },
  stopped: { text: '已停止', cls: 'warning' },
  restarting: { text: '重启中', cls: 'warning' },
  not_deployed: { text: '未部署', cls: 'neutral' },
  error: { text: '部署失败', cls: 'danger' },
  unknown: { text: '状态未知', cls: 'neutral' },
}

const batchLabels: Record<BatchAction, string> = {
  deploy: '部署 / 重新部署',
  start: '启动',
  stop: '停止',
  restart: '重启',
  update_image: '更新镜像',
}

const batchOptions: Array<{ value: BatchAction; label: string }> = [
  { value: 'deploy', label: '批量部署 / 重新部署' },
  { value: 'start', label: '批量启动' },
  { value: 'stop', label: '批量停止' },
  { value: 'restart', label: '批量重启' },
  { value: 'update_image', label: '批量更新镜像' },
]

function runtimeDuration(row: ServiceInstance) {
  if (row.status !== 'running') return '—'
  const match = row.status_text?.match(/^Up\s+(.+?)(?:\s+\(.*\))?$/i)
  if (!match) return '—'
  const raw = match[1].trim()
  const approx = /^about\s+/i.test(raw)
  return raw
    .replace(/^about\s+/i, '')
    .replace(/^an?\s+(second|minute|hour|day|week|month|year)\b/i, '1 $1')
    .replace(/less than a second/i, '不足 1 秒')
    .replace(/(\d+)\s+years?/gi, '$1 年')
    .replace(/(\d+)\s+weeks?/gi, '$1 周')
    .replace(/(\d+)\s+months?/gi, '$1 个月')
    .replace(/(\d+)\s+days?/gi, '$1 天')
    .replace(/(\d+)\s+hours?/gi, '$1 小时')
    .replace(/(\d+)\s+minutes?/gi, '$1 分钟')
    .replace(/(\d+)\s+seconds?/gi, '$1 秒')
    .replace(/^(.+)$/, (d) => `${approx ? '约 ' : ''}${d}`)
}

function emptyInstanceForm(): ServiceInstanceForm {
  return {
    project_id: '',
    environment_id: '',
    service_type_id: '',
    host_id: '',
    name: '',
    rollout_group: '',
    image: '',
    params: [],
    env_text: '',
    network: '',
    port_mapping: '',
    restart_policy: 'unless-stopped',
    note: '',
  }
}

export const ServicesView = observer(function ServicesView({ c }: { c: OpsModel }) {
  const { message, modal } = AntApp.useApp()
  const [projects, setProjects] = useState<Project[]>([])
  const [environments, setEnvironments] = useState<Environment[]>([])
  const [types, setTypes] = useState<ServiceType[]>([])
  const [instances, setInstances] = useState<ServiceInstance[]>([])
  const [hosts, setHosts] = useState<Host[]>([])
  const [latestStartedAt, setLatestStartedAt] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)

  const [activeProjectId, setActiveProjectId] = useState(c.query.project || '')
  const [activeEnvironmentId, setActiveEnvironmentId] = useState(c.query.environment || '')
  const [activeTypeId, setActiveTypeId] = useState('')
  const [keyword, setKeyword] = useState('')
  const [treeSearch, setTreeSearch] = useState('')
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(() => new Set(c.query.project ? [c.query.project] : []))

  const [activeInstanceId, setActiveInstanceId] = useState('')
  const [detailOpen, setDetailOpen] = useState(false)
  const [detailTab, setDetailTab] = useState<DetailTab>('overview')
  const [detailReloadSignal, setDetailReloadSignal] = useState(0)
  const [actionLoadingId, setActionLoadingId] = useState('')

  // Environment modal
  const [envModalOpen, setEnvModalOpen] = useState(false)
  const [editingEnvId, setEditingEnvId] = useState('')
  const [envForm, setEnvForm] = useState<EnvironmentForm>({ project_id: '', name: '' })
  const [envSubmitting, setEnvSubmitting] = useState(false)

  // Create instance modal
  const [createOpen, setCreateOpen] = useState(false)
  const [instanceForm, setInstanceForm] = useState<ServiceInstanceForm>(emptyInstanceForm())
  const [createParamValues, setCreateParamValues] = useState<Record<string, string>>({})
  const [instanceSubmitting, setInstanceSubmitting] = useState(false)

  // Deploy/start parameter modal
  const [paramAction, setParamAction] = useState<{ row: ServiceInstance; action: 'deploy' | 'start' } | null>(null)
  const [paramActionValues, setParamActionValues] = useState<Record<string, string>>({})

  // Update image modal
  const [updateTarget, setUpdateTarget] = useState<ServiceInstance | null>(null)
  const [updateImageVal, setUpdateImageVal] = useState('')
  const [updateParamValues, setUpdateParamValues] = useState<Record<string, string>>({})
  const [updateSubmitting, setUpdateSubmitting] = useState(false)

  // Batch operation drawer & polling
  const [batchOpen, setBatchOpen] = useState(false)
  const [batchSelectedIDs, setBatchSelectedIDs] = useState<string[]>([])
  const [batchAction, setBatchAction] = useState<BatchAction>('restart')
  const [batchImage, setBatchImage] = useState('')
  const [batchParamValues, setBatchParamValues] = useState<Record<string, Record<string, string>>>({})
  const [batchSubmitting, setBatchSubmitting] = useState(false)
  const [operationTask, setOperationTask] = useState<ServiceInstanceOperation | null>(null)
  const [operationPollError, setOperationPollError] = useState('')

  const disposedRef = useRef(false)
  const pollTimerRef = useRef<number | null>(null)
  const opPollTimerRef = useRef<number | null>(null)
  const initialLinkedHandledRef = useRef(false)

  const hostById = useMemo(() => new Map(hosts.map((h) => [h.id, h])), [hosts])
  const activeProject = useMemo(() => projects.find((p) => p.id === activeProjectId) || null, [projects, activeProjectId])
  const activeEnvironment = useMemo(() => environments.find((e) => e.id === activeEnvironmentId) || null, [environments, activeEnvironmentId])
  const activeInstance = useMemo(() => instances.find((i) => i.id === activeInstanceId) || null, [instances, activeInstanceId])

  const environmentsInProject = useCallback(
    (projectId: string) => environments.filter((e) => e.project_id === projectId),
    [environments],
  )

  const environmentInstances = useMemo(
    () => instances.filter((i) => i.project_id === activeProjectId && i.environment_id === activeEnvironmentId),
    [instances, activeProjectId, activeEnvironmentId],
  )

  const typesInEnvironment = useMemo(() => {
    const ids = new Set(environmentInstances.map((i) => i.service_type_id))
    return types.filter((t) => ids.has(t.id))
  }, [environmentInstances, types])

  const visibleInstances = useMemo(
    () => environmentInstances.filter((i) => !activeTypeId || i.service_type_id === activeTypeId),
    [environmentInstances, activeTypeId],
  )

  const filteredInstances = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    if (!q) return visibleInstances
    return visibleInstances.filter((item) => [item.name, item.image, item.note].some((v) => v?.toLowerCase().includes(q)))
  }, [visibleInstances, keyword])

  const parameterFieldsFor = useCallback(
    (typeId: string): ServiceParameterField[] =>
      types.find((t) => t.id === typeId)?.parameter_fields?.filter((f) => f.kind !== 'fixed') || [],
    [types],
  )

  const initialParameterValues = (fields: ServiceParameterField[], params: ServiceParam[] = []) => {
    const stored = new Map((params || []).map((p) => [p.flag.trim(), p.value]))
    return Object.fromEntries(fields.map((f) => [f.flag, stored.get(f.flag) ?? f.default_value ?? '']))
  }

  const validateParameterChanges = (
    fields: ServiceParameterField[],
    values: Record<string, string>,
    stored: ServiceParam[] = [],
  ) => {
    const current = new Map((stored || []).map((p) => [p.flag.trim(), p.value]))
    const changes: Record<string, string> = {}
    for (const field of fields) {
      let val = values[field.flag] ?? ''
      if (field.kind !== 'text') val = val.trim()
      if (!val.trim()) {
        if (field.required) {
          message.warning(`请填写${field.label}`)
          return null
        }
        val = ''
      } else if (field.kind === 'integer' && !/^[+-]?\d+$/.test(val)) {
        message.warning(`${field.label}必须是整数`)
        return null
      } else if (field.kind === 'select' && !field.options?.includes(val)) {
        message.warning(`请选择有效的${field.label}`)
        return null
      }
      if (val !== (current.get(field.flag) ?? '')) changes[field.flag] = val
    }
    return changes
  }

  const loadAll = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      const [envs, svcTypes, svcInstances, hostList, projList] = await Promise.all([
        environmentApi.list(),
        serviceApi.list(),
        instanceApi.list(),
        hostApi.list(),
        projectApi.list(),
      ])
      if (disposedRef.current) return null
      setEnvironments(envs)
      setTypes(svcTypes)
      setInstances(svcInstances)
      setHosts(hostList)
      setProjects(projList)

      let nextProj = activeProjectId
      if (!nextProj || !projList.some((p) => p.id === nextProj)) nextProj = projList[0]?.id || ''
      const envsForProj = envs.filter((e) => e.project_id === nextProj)
      let nextEnv = activeEnvironmentId
      if (!nextEnv || !envsForProj.some((e) => e.id === nextEnv)) nextEnv = envsForProj[0]?.id || ''

      if (!initialLinkedHandledRef.current && c.query.instance) {
        initialLinkedHandledRef.current = true
        const linked = svcInstances.find((i) => i.id === c.query.instance)
        if (linked) {
          nextProj = linked.project_id
          nextEnv = linked.environment_id
          setActiveInstanceId(linked.id)
          setDetailOpen(true)
        }
      }

      setActiveProjectId(nextProj)
      setActiveEnvironmentId(nextEnv)
      if (nextProj) setExpandedProjects((prev) => new Set(prev).add(nextProj))
      return svcInstances
    } catch {
      if (!disposedRef.current) {
        setLoadError(true)
        message.error('数据加载失败')
      }
      return null
    } finally {
      if (!disposedRef.current) setLoading(false)
    }
  }, [activeProjectId, activeEnvironmentId, c.query.instance, message])

  const stopOperationPolling = useCallback(() => {
    if (opPollTimerRef.current) {
      window.clearInterval(opPollTimerRef.current)
      opPollTimerRef.current = null
    }
  }, [])

  const startOperationPolling = useCallback(
    (operationId: string) => {
      stopOperationPolling()
      sessionStorage.setItem(operationStorageKey, operationId)
      let busy = false
      const poll = async () => {
        if (busy || disposedRef.current) return
        busy = true
        try {
          const task = await instanceApi.operation(operationId)
          setOperationTask(task)
          setOperationPollError('')
          if (task.status !== 'running') {
            stopOperationPolling()
            await loadAll()
            setDetailReloadSignal((n) => n + 1)
            if (task.status === 'succeeded') message.success(`批量操作完成：${task.succeeded}/${task.total} 个成功`)
            else if (task.status === 'partial') message.warning(`批量操作完成：${task.succeeded} 个成功，${task.failed} 个失败`)
            else message.error(`批量操作失败：${task.failed} 个实例未完成`)
          }
        } catch (error: any) {
          setOperationPollError(getErrorMessage(error, '进度读取失败，稍后自动重试'))
          if (error?.response?.status === 404) {
            stopOperationPolling()
            sessionStorage.removeItem(operationStorageKey)
          }
        } finally {
          busy = false
        }
      }
      void poll()
      opPollTimerRef.current = window.setInterval(() => void poll(), 1000)
    },
    [loadAll, message, stopOperationPolling],
  )

  useEffect(() => {
    disposedRef.current = false
    const storedOp = sessionStorage.getItem(operationStorageKey)
    if (storedOp) {
      void instanceApi
        .operation(storedOp)
        .then((task) => {
          setOperationTask(task)
          if (task.status === 'running') startOperationPolling(storedOp)
        })
        .catch(() => sessionStorage.removeItem(operationStorageKey))
    }
    void loadAll()
    return () => {
      disposedRef.current = true
      stopOperationPolling()
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current)
    }
  }, [c.refreshTick])

  // Load latest started timestamps
  useEffect(() => {
    if (loading || !visibleInstances.length) return
    let cancelled = false
    const targets = [...visibleInstances]
    const results: Record<string, string> = {}
    let cursor = 0
    void Promise.all(
      Array.from({ length: Math.min(4, targets.length) }, async () => {
        while (cursor < targets.length && !cancelled) {
          const item = targets[cursor++]
          try {
            const evs = await eventApi.list(item.id, 20)
            const latest = evs.find((e) => startEventTypes.has(e.type))
            if (latest) results[item.id] = latest.created_at
          } catch {
            // ignore
          }
        }
      }),
    ).then(() => {
      if (!cancelled) setLatestStartedAt(results)
    })
    return () => {
      cancelled = true
    }
  }, [visibleInstances, loading])

  // Status polling every 10s
  const visibleRef = useRef(visibleInstances)
  visibleRef.current = visibleInstances
  useEffect(() => {
    let polling = false
    pollTimerRef.current = window.setInterval(async () => {
      if (polling || document.hidden || !visibleRef.current.length) return
      polling = true
      const targets = [...visibleRef.current]
      try {
        for (let i = 0; i < targets.length; i += 4) {
          const batch = targets.slice(i, i + 4)
          const settled = await Promise.allSettled(batch.map((row) => instanceApi.status(row.id)))
          setInstances((prev) => {
            const next = [...prev]
            settled.forEach((res, idx) => {
              const id = batch[idx].id
              const pos = next.findIndex((item) => item.id === id)
              if (pos !== -1 && res.status === 'fulfilled') next[pos] = res.value
            })
            return next
          })
        }
      } finally {
        polling = false
      }
    }, 10000)
    return () => {
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current)
    }
  }, [])

  const refreshSingleStatus = async (row: ServiceInstance) => {
    try {
      const latest = await instanceApi.status(row.id)
      setInstances((prev) => prev.map((i) => (i.id === row.id ? latest : i)))
    } catch {
      setInstances((prev) =>
        prev.map((i) => (i.id === row.id ? { ...i, status: 'unknown', status_text: '状态获取失败，请刷新重试' } : i)),
      )
    }
  }

  const selectProject = (id: string) => {
    setExpandedProjects((prev) => new Set(prev).add(id))
    setActiveProjectId(id)
    const firstEnv = environments.find((e) => e.project_id === id)?.id || ''
    setActiveEnvironmentId(firstEnv)
    setActiveTypeId('')
    setDetailOpen(false)
    setBatchSelectedIDs([])
  }

  const selectEnvironment = (projectId: string, envId: string) => {
    setActiveProjectId(projectId)
    setActiveEnvironmentId(envId)
    setActiveTypeId('')
    setDetailOpen(false)
    setBatchSelectedIDs([])
  }

  // Environment CRUD
  const openCreateEnv = () => {
    setEditingEnvId('')
    setEnvForm({ project_id: activeProjectId || projects[0]?.id || '', name: '' })
    setEnvModalOpen(true)
  }

  const openEditEnv = (env: Environment) => {
    setEditingEnvId(env.id)
    setEnvForm({ project_id: env.project_id, name: env.name })
    setEnvModalOpen(true)
  }

  const saveEnv = async () => {
    if (!envForm.project_id) {
      message.warning('请先选择所属项目')
      return
    }
    if (!envForm.name.trim()) {
      message.warning('请填写环境名称')
      return
    }
    setEnvSubmitting(true)
    try {
      const payload = { ...envForm, name: envForm.name.trim() }
      if (editingEnvId) await environmentApi.update(editingEnvId, payload)
      else await environmentApi.create(payload)
      message.success(editingEnvId ? '环境已更新' : '环境已创建')
      setEnvModalOpen(false)
      await loadAll()
    } catch (error) {
      message.error(getErrorMessage(error, '保存失败'))
    } finally {
      setEnvSubmitting(false)
    }
  }

  const removeEnv = (env: Environment) => {
    modal.confirm({
      title: '删除确认',
      content: `确定删除环境「${env.name}」吗？仍有实例使用的环境不能删除。`,
      okText: '删除',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await environmentApi.remove(env.id)
          message.success('环境已删除')
          if (activeEnvironmentId === env.id) setActiveEnvironmentId('')
          await loadAll()
        } catch (error) {
          message.error(getErrorMessage(error, '删除失败'))
        }
      },
    })
  }

  // Instance CRUD & Lifecycle
  const projectHostOptions = useMemo(
    () => hosts.filter((h) => h.project_id === instanceForm.project_id || h.project_ids?.includes(instanceForm.project_id)),
    [hosts, instanceForm.project_id],
  )
  const createParamFields = useMemo(() => parameterFieldsFor(instanceForm.service_type_id), [parameterFieldsFor, instanceForm.service_type_id])

  const openCreateInstance = () => {
    if (!types.length) return
    const firstHost = hosts.find((h) => h.project_id === activeProjectId || h.project_ids?.includes(activeProjectId))
    setInstanceForm({
      ...emptyInstanceForm(),
      project_id: activeProjectId,
      environment_id: activeEnvironmentId,
      host_id: firstHost?.id || '',
      env_text: activeProject?.env_vars || '',
    })
    setCreateParamValues({})
    setCreateOpen(true)
  }

  const submitCreateInstance = async () => {
    if (!instanceForm.service_type_id) { message.warning('请选择服务类型'); return }
    if (!instanceForm.host_id) { message.warning('请选择部署主机'); return }
    if (!instanceForm.name.trim()) { message.warning('请填写实例名称'); return }
    if (!instanceForm.image.trim()) { message.warning('请填写镜像'); return }
    let params = instanceForm.params
    if (createParamFields.length) {
      const changes = validateParameterChanges(createParamFields, createParamValues)
      if (!changes) return
      params = Object.entries(changes).filter(([, v]) => v !== '').map(([flag, value]) => ({ flag, value }))
    }
    setInstanceSubmitting(true)
    try {
      const saved = await instanceApi.create({
        ...instanceForm,
        params,
        name: instanceForm.name.trim(),
        image: instanceForm.image.trim(),
      })
      message.success('服务已部署')
      setCreateOpen(false)
      await loadAll()
      setActiveInstanceId(saved.id)
    } catch (error) {
      message.error(getErrorMessage(error, '保存失败'))
    } finally {
      setInstanceSubmitting(false)
    }
  }

  const saveEditedInstance = async (id: string, payload: ServiceInstanceForm) => {
    if (!payload.host_id || !payload.name.trim() || !payload.image.trim()) {
      message.warning('请完整填写主机、实例名称与镜像')
      return false
    }
    setInstanceSubmitting(true)
    try {
      await instanceApi.update(id, { ...payload, name: payload.name.trim(), image: payload.image.trim() })
      message.success('实例已更新')
      await loadAll()
      setDetailReloadSignal((n) => n + 1)
      return true
    } catch (error) {
      message.error(getErrorMessage(error, '保存失败'))
      return false
    } finally {
      setInstanceSubmitting(false)
    }
  }

  const executeAction = async (row: ServiceInstance, act: 'deploy' | 'start', values?: Record<string, string>) => {
    setActionLoadingId(row.id)
    try {
      if (act === 'deploy') await instanceApi.deploy(row.id, values)
      else await instanceApi.start(row.id, values)
      message.success(act === 'deploy' ? `实例「${row.name}」已部署并启动` : '已启动')
      await refreshSingleStatus(row)
      setDetailReloadSignal((n) => n + 1)
      return true
    } catch (error) {
      message.error(getErrorMessage(error, act === 'deploy' ? '部署失败' : '启动失败'))
      return false
    } finally {
      setActionLoadingId('')
    }
  }

  const triggerDeployOrStart = (row: ServiceInstance, act: 'deploy' | 'start') => {
    const fields = parameterFieldsFor(row.service_type_id)
    if (!fields.length) {
      void executeAction(row, act)
      return
    }
    setParamAction({ row, action: act })
    setParamActionValues(initialParameterValues(fields, row.params))
  }

  const stopInstance = (row: ServiceInstance) => {
    modal.confirm({
      title: '停止确认',
      content: `确定停止实例「${row.name}」吗？`,
      okText: '停止',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        setActionLoadingId(row.id)
        try {
          await instanceApi.stop(row.id)
          message.success('已停止')
          await refreshSingleStatus(row)
          setDetailReloadSignal((n) => n + 1)
        } catch (error) {
          message.error(getErrorMessage(error, '停止失败'))
        } finally {
          setActionLoadingId('')
        }
      },
    })
  }

  const restartInstance = async (row: ServiceInstance) => {
    setActionLoadingId(row.id)
    try {
      await instanceApi.restart(row.id)
      message.success('已重启')
      await refreshSingleStatus(row)
      setDetailReloadSignal((n) => n + 1)
    } catch (error) {
      message.error(getErrorMessage(error, '重启失败'))
    } finally {
      setActionLoadingId('')
    }
  }

  const removeContainer = (row: ServiceInstance) => {
    modal.confirm({
      title: '移除确认',
      content: `确定移除实例「${row.name}」的容器吗？实例配置会保留，可重新部署。`,
      okText: '移除',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        setActionLoadingId(row.id)
        try {
          await instanceApi.removeContainer(row.id)
          message.success('容器已移除')
          await refreshSingleStatus(row)
          setDetailReloadSignal((n) => n + 1)
        } catch (error) {
          message.error(getErrorMessage(error, '移除失败'))
        } finally {
          setActionLoadingId('')
        }
      },
    })
  }

  const removeInstance = (row: ServiceInstance) => {
    modal.confirm({
      title: '删除确认',
      content: `确定删除实例「${row.name}」吗？`,
      okText: '删除',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await instanceApi.remove(row.id)
          message.success('实例已删除')
          if (activeInstanceId === row.id) {
            setActiveInstanceId('')
            setDetailOpen(false)
          }
          await loadAll()
        } catch (error) {
          message.error(getErrorMessage(error, '删除失败'))
        }
      },
    })
  }

  const rollbackDeployment = async (row: ServiceInstance, dep: InstanceDeployment) => {
    modal.confirm({
      title: '确认回滚',
      content: `确认将实例「${row.name}」回滚到镜像版本 ${imageVersion(dep.image)}？当前实例配置会保留。`,
      okText: '确认回滚',
      cancelText: '取消',
      onOk: async () => {
        setActionLoadingId(row.id)
        try {
          await instanceApi.rollback(row.id, dep.id)
          message.success(`已回滚到 ${imageVersion(dep.image)}`)
          await loadAll()
          setDetailReloadSignal((n) => n + 1)
        } catch (error) {
          message.error(getErrorMessage(error, '回滚失败'))
        } finally {
          setActionLoadingId('')
        }
      },
    })
  }

  const openUpdateImage = (row: ServiceInstance) => {
    setUpdateTarget(row)
    setUpdateImageVal(row.image)
    setUpdateParamValues(initialParameterValues(parameterFieldsFor(row.service_type_id), row.params))
  }

  const submitUpdateImage = async () => {
    if (!updateTarget) return
    const img = updateImageVal.trim()
    if (!img) { message.warning('请填写新的镜像标签'); return }
    const fields = parameterFieldsFor(updateTarget.service_type_id)
    const values = fields.length ? validateParameterChanges(fields, updateParamValues, updateTarget.params) : undefined
    if (values === null) return
    setUpdateSubmitting(true)
    try {
      await instanceApi.updateImage(updateTarget.id, img, values)
      message.success(`实例「${updateTarget.name}」已更新为镜像 ${img} 并重新部署`)
      setUpdateTarget(null)
      await loadAll()
      setDetailReloadSignal((n) => n + 1)
    } catch (error) {
      message.error(getErrorMessage(error, '更新镜像失败'))
    } finally {
      setUpdateSubmitting(false)
    }
  }

  // Batch operations
  const allowedBatchOptions = useMemo(
    () => batchOptions.filter((opt) => c.hasPermission(`services.${opt.value}` as any)),
    [c],
  )

  const batchGroups = useMemo(() => {
    const selected = new Set(batchSelectedIDs)
    return typesInEnvironment.map((type) => {
      const groupInstances = environmentInstances.filter((i) => i.service_type_id === type.id)
      const count = groupInstances.filter((i) => selected.has(i.id)).length
      return {
        type,
        instances: groupInstances,
        selectedCount: count,
        allSelected: groupInstances.length > 0 && count === groupInstances.length,
        indeterminate: count > 0 && count < groupInstances.length,
      }
    })
  }, [typesInEnvironment, environmentInstances, batchSelectedIDs])

  const batchSelectedInstances = useMemo(() => {
    const set = new Set(batchSelectedIDs)
    return environmentInstances.filter((i) => set.has(i.id))
  }, [environmentInstances, batchSelectedIDs])

  const runBatchOperation = () => {
    if (batchSubmitting || operationTask?.status === 'running') return
    if (!batchSelectedInstances.length) return
    const img = batchAction === 'update_image' ? batchImage.trim() : undefined
    if (batchAction === 'update_image' && !img) {
      message.warning('请填写新的镜像版本')
      return
    }
    const valuesByType: Record<string, Record<string, string>> = {}
    if (batchAction !== 'stop') {
      const typeIds = new Set(batchSelectedInstances.map((i) => i.service_type_id))
      for (const tid of typeIds) {
        const vals = parameterOverrides(parameterFieldsFor(tid), batchParamValues[tid] || {})
        if (Object.keys(vals).length) valuesByType[tid] = vals
      }
    }
    const hasOverrides = Object.keys(valuesByType).length > 0

    const submit = async () => {
      setBatchSubmitting(true)
      setOperationPollError('')
      try {
        const task = await instanceApi.startBatchOperation(
          batchSelectedInstances.map((i) => i.id),
          batchAction,
          img,
          hasOverrides ? valuesByType : undefined,
        )
        setOperationTask(task)
        setBatchSelectedIDs([])
        setBatchImage('')
        setBatchParamValues({})
        setBatchOpen(false)
        message.success(`批量${batchLabels[batchAction]}任务已提交`)
        startOperationPolling(task.id)
      } catch (error) {
        message.error(getErrorMessage(error, '提交批量操作任务失败'))
      } finally {
        setBatchSubmitting(false)
      }
    }

    if (batchAction !== 'start' || hasOverrides) {
      modal.confirm({
        title: `确认批量${batchLabels[batchAction]}`,
        content: `将对当前环境中选定的 ${batchSelectedInstances.length} 个实例执行${batchLabels[batchAction]}。失败项会单独列出，确认继续？`,
        okText: '确认执行',
        cancelText: '取消',
        onOk: submit,
      })
    } else {
      void submit()
    }
  }

  const treeQuery = treeSearch.trim().toLowerCase()
  const projectBranches = useMemo(
    () =>
      projects
        .map((project) => {
          const matchesProject = project.name.toLowerCase().includes(treeQuery)
          const children = environmentsInProject(project.id).filter(
            (e) => matchesProject || e.name.toLowerCase().includes(treeQuery),
          )
          return { project, children, matchesProject }
        })
        .filter((b) => b.matchesProject || b.children.length > 0),
    [projects, environmentsInProject, treeQuery],
  )

  const envMenuItems = useMemo(() => {
    const items: any[] = []
    if (c.hasPermission('services.environment_create')) {
      items.push({ key: 'create-env', label: '新增环境', onClick: openCreateEnv })
    }
    if (c.hasPermission('services.environment_edit') && activeEnvironment) {
      items.push({ key: 'edit-env', label: '编辑当前环境', onClick: () => openEditEnv(activeEnvironment) })
    }
    if (c.hasPermission('services.environment_delete') && activeEnvironment) {
      items.push({ key: 'del-env', label: '删除当前环境', danger: true, onClick: () => removeEnv(activeEnvironment) })
    }
    if ((c.hasPermission('service_types.view') || c.hasPermission('services.view')) && activeEnvironment) {
      if (items.length) items.push({ type: 'divider' })
      items.push({ key: 'types', label: '查看服务类型', onClick: () => c.go('serviceTypes') })
    }
    return items
  }, [c, activeEnvironment])

  const paramActionFields = paramAction ? parameterFieldsFor(paramAction.row.service_type_id) : []
  const paramActionRebuilds = useMemo(() => {
    if (!paramAction) return false
    const existing = new Map(paramAction.row.params?.map((p) => [p.flag.trim(), p.value]) || [])
    return paramActionFields.some((f) => {
      const raw = paramActionValues[f.flag] ?? ''
      const val = !raw.trim() ? '' : f.kind === 'text' ? raw : raw.trim()
      return val !== (existing.get(f.flag) ?? '')
    })
  }, [paramAction, paramActionFields, paramActionValues])

  return (
    <Spin spinning={loading}>
      {loadError && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16, borderRadius: 12 }}
          title="数据加载失败，请重试；已有数据可能不是最新状态。"
        />
      )}

      <div className="svc-mobile-bar" style={{ marginBottom: 14 }}>
        <Select
          style={{ flex: 1, minWidth: 150 }}
          placeholder="选择项目"
          value={activeProjectId || undefined}
          onChange={selectProject}
          options={projects.map((p) => ({ value: p.id, label: p.name }))}
        />
        <Select
          style={{ flex: 1, minWidth: 140 }}
          placeholder="选择环境"
          value={activeEnvironmentId || undefined}
          onChange={(envId) => selectEnvironment(activeProjectId, envId)}
          options={environmentsInProject(activeProjectId).map((e) => ({ value: e.id, label: e.name }))}
        />
      </div>

      <div className="svc-shell">
        <aside className="surface svc-tree-card">
          <div className="svc-tree-head">
            <h3>项目与环境</h3>
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined />}
              placeholder="搜索项目或环境"
              value={treeSearch}
              onChange={(e) => setTreeSearch(e.target.value)}
            />
          </div>
          <div className="svc-tree-body">
            {projectBranches.map(({ project, children }) => {
              const isOpen = treeQuery ? true : expandedProjects.has(project.id)
              return (
                <div key={project.id} style={{ marginBottom: 4 }}>
                  <div className="svc-branch-row">
                    {children.length > 0 ? (
                      <button
                        type="button"
                        className="svc-toggle"
                        onClick={() =>
                          setExpandedProjects((prev) => {
                            const next = new Set(prev)
                            if (next.has(project.id)) next.delete(project.id)
                            else next.add(project.id)
                            return next
                          })
                        }
                      >
                        {isOpen ? <CaretDownOutlined /> : <CaretRightOutlined />}
                      </button>
                    ) : (
                      <span style={{ width: 24 }} />
                    )}
                    <button
                      type="button"
                      className={`svc-node ${activeProjectId === project.id && !activeEnvironmentId ? 'active' : ''}`}
                      onClick={() => selectProject(project.id)}
                    >
                      <FolderOutlined />
                      <span>{project.name}</span>
                    </button>
                  </div>
                  {children.length > 0 && isOpen && (
                    <div className="svc-children">
                      {children.map((env) => (
                        <button
                          key={env.id}
                          type="button"
                          className={`svc-node ${activeProjectId === project.id && activeEnvironmentId === env.id ? 'active' : ''}`}
                          onClick={() => selectEnvironment(project.id, env.id)}
                        >
                          <FolderOpenOutlined />
                          <span>{env.name}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
            {treeQuery && !projectBranches.length && (
              <div style={{ padding: 16, textAlign: 'center', fontSize: 12.5, color: 'var(--soft)' }}>无匹配项目或环境</div>
            )}
          </div>
          <div className="svc-tree-foot">
            <Button type="link" size="small" icon={<FolderOpenOutlined />} onClick={() => c.go('projects')}>
              管理项目
            </Button>
          </div>
        </aside>

        <div className="svc-main">
          {activeProject && (
            <section className="surface svc-scope-bar">
              <div className="svc-scope-path">
                <span>{activeProject.name}</span>
                {activeEnvironment && (
                  <>
                    <small>/</small>
                    <span>{activeEnvironment.name}</span>
                  </>
                )}
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {envMenuItems.length > 0 && (
                  <Dropdown trigger={['click']} menu={{ items: envMenuItems }}>
                    <Button icon={<MoreOutlined />}>环境管理</Button>
                  </Dropdown>
                )}
                <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void loadAll()}>
                  刷新
                </Button>
              </div>
            </section>
          )}

          {!loading && !projects.length ? (
            <section className="surface" style={{ padding: 48 }}>
              <Empty description={loadError ? '无法获取项目' : '暂无项目'}>
                {loadError ? (
                  <Button onClick={() => void loadAll()}>重试</Button>
                ) : c.user?.role === 'admin' ? (
                  <Button type="primary" onClick={() => c.go('projects')}>创建项目</Button>
                ) : null}
              </Empty>
            </section>
          ) : !loading && activeProjectId && !environmentsInProject(activeProjectId).length ? (
            <section className="surface" style={{ padding: 48 }}>
              <Empty description="当前项目暂无环境">
                {c.hasPermission('services.environment_create') && (
                  <Button type="primary" icon={<PlusOutlined />} onClick={openCreateEnv}>添加环境</Button>
                )}
              </Empty>
            </section>
          ) : activeEnvironmentId ? (
            <>
              {operationTask && (
                <section className="surface" style={{ padding: 16 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <div>
                      <strong>批量{batchLabels[operationTask.action]}任务</strong>
                      <span style={{ marginLeft: 10, fontSize: 12.5, color: 'var(--muted)' }}>
                        {operationTask.status === 'running' ? '正在逐项处理' : '任务已完成'}
                      </span>
                    </div>
                    {operationTask.status !== 'running' && (
                      <Button
                        size="small"
                        type="text"
                        icon={<CloseOutlined />}
                        onClick={() => {
                          setOperationTask(null)
                          setOperationPollError('')
                          sessionStorage.removeItem(operationStorageKey)
                        }}
                      />
                    )}
                  </div>
                  <Progress
                    percent={operationTask.total ? Math.round((operationTask.completed / operationTask.total) * 100) : 0}
                    status={operationTask.status === 'failed' ? 'exception' : operationTask.status === 'succeeded' ? 'success' : 'active'}
                    strokeColor="#0d8a7c"
                  />
                  <div style={{ fontSize: 12.5, color: 'var(--muted)', marginBottom: 8 }}>
                    {operationTask.completed}/{operationTask.total} · 成功 {operationTask.succeeded} · 失败 {operationTask.failed}
                  </div>
                  {operationPollError && <Alert type="warning" showIcon title={operationPollError} style={{ marginBottom: 8 }} />}
                  <div className="group-card" style={{ maxHeight: 160, overflowY: 'auto' }}>
                    {operationTask.items.map((item) => (
                      <div key={item.instance_id} className="group-row" style={{ flexWrap: 'wrap' }}>
                        <strong style={{ flex: 1 }}>{item.name}</strong>
                        <Tag color={item.status === 'succeeded' ? 'green' : item.status === 'failed' ? 'red' : 'blue'}>
                          {({ pending: '等待中', running: '处理中', succeeded: '成功', failed: '失败' } as Record<string, string>)[item.status] || item.status}
                        </Tag>
                        {item.error && <div style={{ width: '100%', fontSize: 12, color: '#e11d48' }}>{item.error}</div>}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <section className="dl-workspace">
                <div className="dl-toolbar">
                  <div className="dl-views">
                    <button
                      type="button"
                      aria-pressed={!activeTypeId}
                      onClick={() => { setActiveTypeId(''); setDetailOpen(false) }}
                    >
                      全部 <span>{environmentInstances.length}</span>
                    </button>
                    {typesInEnvironment.map((type) => (
                      <button
                        key={type.id}
                        type="button"
                        aria-pressed={activeTypeId === type.id}
                        onClick={() => { setActiveTypeId(type.id); setDetailOpen(false) }}
                      >
                        {type.name} <span>{environmentInstances.filter((i) => i.service_type_id === type.id).length}</span>
                      </button>
                    ))}
                  </div>
                  <div className="dl-filters">
                    <Input
                      className="search"
                      allowClear
                      prefix={<SearchOutlined />}
                      placeholder="搜索实例、镜像或备注"
                      value={keyword}
                      onChange={(e) => setKeyword(e.target.value)}
                    />
                    {c.hasPermission('services.batch') && allowedBatchOptions.length > 0 && (
                      <Button
                        disabled={!environmentInstances.length || operationTask?.status === 'running' || batchSubmitting}
                        onClick={() => {
                          setBatchParamValues({})
                          if (!allowedBatchOptions.some((o) => o.value === batchAction)) setBatchAction(allowedBatchOptions[0].value)
                          setBatchOpen(true)
                        }}
                      >
                        批量操作
                      </Button>
                    )}
                    {c.hasPermission('services.create') && (
                      <Button type="primary" icon={<PlusOutlined />} disabled={!types.length} onClick={openCreateInstance}>
                        部署实例
                      </Button>
                    )}
                  </div>
                </div>

                {!types.length ? (
                  <div style={{ padding: 48 }}>
                    <Empty description="暂无全局服务类型">
                      <Button onClick={() => c.go('serviceTypes')}>查看服务类型</Button>
                    </Empty>
                  </div>
                ) : (
                  <>
                    <div className="dl-table">
                      <Table
                        rowKey="id"
                        dataSource={filteredInstances}
                        pagination={false}
                        scroll={{ x: 920 }}
                        locale={{ emptyText: keyword ? '没有符合筛选条件的实例' : '暂无实例，可点击右上角部署实例' }}
                        onRow={(row) => ({
                          onClick: () => {
                            setActiveInstanceId(row.id)
                            setDetailTab('overview')
                            setDetailOpen(true)
                          },
                          style: { cursor: 'pointer' },
                        })}
                        columns={[
                          {
                            title: '实例',
                            dataIndex: 'name',
                            render: (_: unknown, row) => (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                                <DeploymentUnitOutlined style={{ color: 'var(--accent)' }} />
                                <button
                                  type="button"
                                  className="dl-name-btn"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setActiveInstanceId(row.id)
                                    setDetailTab('overview')
                                    setDetailOpen(true)
                                  }}
                                >
                                  {row.name}
                                </button>
                              </div>
                            ),
                          },
                          {
                            title: '运行状态',
                            width: 115,
                            render: (_: unknown, row) => {
                              const meta = statusMeta[row.status] || { text: '未知', cls: 'neutral' }
                              return <span className={`dl-status ${meta.cls}`}>{meta.text}</span>
                            },
                          },
                          {
                            title: '运行时长',
                            width: 110,
                            render: (_: unknown, row) => runtimeDuration(row),
                          },
                          {
                            title: '镜像版本',
                            render: (_: unknown, row) => (
                              <span className="mono" title={row.image}>{imageVersion(row.image)}</span>
                            ),
                          },
                          {
                            title: '上次启动时间',
                            width: 165,
                            render: (_: unknown, row) => (latestStartedAt[row.id] ? formatDateTime(latestStartedAt[row.id]) : '—'),
                          },
                          {
                            title: '部署主机',
                            render: (_: unknown, row) => {
                              const h = hostById.get(row.host_id)
                              return (
                                <div>
                                  <div>{h?.name || '未知主机'}</div>
                                  <div style={{ fontSize: 11.5, color: 'var(--soft)' }}>{h?.internal_ip || h?.external_ip || '未配置 IP'}</div>
                                </div>
                              )
                            },
                          },
                          {
                            title: '操作',
                            width: 170,
                            align: 'right',
                            fixed: 'right',
                            render: (_: unknown, row) => (
                              <div className="dl-actions" onClick={(e) => e.stopPropagation()}>
                                {row.status !== 'not_deployed' && (
                                  <Button
                                    type="link"
                                    onClick={() => {
                                      setActiveInstanceId(row.id)
                                      setDetailTab('logs')
                                      setDetailOpen(true)
                                    }}
                                  >
                                    日志
                                  </Button>
                                )}
                                {c.hasPermission('services.start') && row.status === 'stopped' ? (
                                  <Button
                                    type="link"
                                    loading={actionLoadingId === row.id}
                                    onClick={() => triggerDeployOrStart(row, 'start')}
                                  >
                                    启动
                                  </Button>
                                ) : c.hasPermission('services.update_image') ? (
                                  <Button type="link" onClick={() => openUpdateImage(row)}>更新</Button>
                                ) : null}
                                <Button
                                  type="link"
                                  onClick={() => {
                                    setActiveInstanceId(row.id)
                                    setDetailTab('overview')
                                    setDetailOpen(true)
                                  }}
                                >
                                  详情
                                </Button>
                              </div>
                            ),
                          },
                        ]}
                      />
                    </div>
                    <div className="dl-footer">
                      <span>
                        {filteredInstances.length} 个实例 · {filteredInstances.filter((i) => i.status === 'running').length} 个运行中
                      </span>
                    </div>
                  </>
                )}
              </section>
            </>
          ) : null}
        </div>
      </div>

      <InstanceDetailDrawer
        c={c}
        open={detailOpen}
        instance={activeInstance}
        tab={detailTab}
        onTabChange={setDetailTab}
        onClose={() => { setDetailOpen(false); setActiveInstanceId('') }}
        hosts={hosts}
        types={types}
        actionLoadingId={actionLoadingId}
        submitting={instanceSubmitting}
        onDeploy={(row) => triggerDeployOrStart(row, 'deploy')}
        onStart={(row) => triggerDeployOrStart(row, 'start')}
        onStop={stopInstance}
        onRestart={(row) => void restartInstance(row)}
        onUpdateImage={openUpdateImage}
        onRemoveContainer={removeContainer}
        onRemoveInstance={removeInstance}
        onSaveEdit={saveEditedInstance}
        onRollback={rollbackDeployment}
        reloadSignal={detailReloadSignal}
      />

      {/* Batch Operation Drawer */}
      <Drawer
        open={batchOpen}
        width={560}
        rootClassName="gp-drawer"
        onClose={() => setBatchOpen(false)}
        title={
          <div className="gp-heading">
            <span className="gp-icon"><MoreOutlined /></span>
            <div>
              <span>{activeProject?.name || '当前项目'} / {activeEnvironment?.name || '当前环境'}</span>
              <h2>批量操作</h2>
            </div>
          </div>
        }
      >
        <div className="gp-sheet">
          <div className="gp-scroll">
            <div className="gp-group">
              <div className="gp-note">按服务类型勾选容器；一次最多选择 100 个实例，任务逐项执行。</div>
              <label className="gp-field">
                <span>执行操作</span>
                <Select value={batchAction} onChange={setBatchAction} options={allowedBatchOptions} />
              </label>
              {batchAction === 'update_image' && (
                <label className="gp-field">
                  <span>目标镜像 <span style={{ color: '#e11d48' }}>*</span></span>
                  <Input
                    value={batchImage}
                    placeholder="例如 gogs-game:v1004-68d489e4"
                    onChange={(e) => setBatchImage(e.target.value)}
                  />
                </label>
              )}
            </div>

            <div className="gp-group">
              <div className="gp-group-title">
                <h3>选择目标容器</h3>
                <span>已选 {batchSelectedInstances.length} 个</span>
              </div>
              {batchGroups.map((group) => (
                <div key={group.type.id} className="group-card">
                  <div className="group-card-head">
                    <Checkbox
                      checked={group.allSelected}
                      indeterminate={group.indeterminate}
                      disabled={!group.instances.length || batchSubmitting}
                      onChange={(e) => {
                        const checked = e.target.checked
                        const next = new Set(batchSelectedIDs)
                        for (const inst of group.instances) {
                          if (checked) next.add(inst.id)
                          else next.delete(inst.id)
                        }
                        if (next.size > 100) { message.warning('单次最多选择 100 个实例'); return }
                        setBatchSelectedIDs([...next])
                      }}
                    >
                      <strong>{group.type.name}</strong>
                    </Checkbox>
                    <span style={{ fontSize: 12, color: 'var(--soft)' }}>{group.selectedCount}/{group.instances.length}</span>
                  </div>
                  <div style={{ padding: '10px 14px', display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                    {group.instances.map((inst) => (
                      <Checkbox
                        key={inst.id}
                        checked={batchSelectedIDs.includes(inst.id)}
                        disabled={batchSubmitting}
                        onChange={(e) => {
                          const next = new Set(batchSelectedIDs)
                          if (e.target.checked) {
                            if (next.size >= 100) { message.warning('单次最多选择 100 个实例'); return }
                            next.add(inst.id)
                          } else {
                            next.delete(inst.id)
                          }
                          setBatchSelectedIDs([...next])
                        }}
                      >
                        {inst.name}
                      </Checkbox>
                    ))}
                  </div>
                  {batchAction !== 'stop' && group.selectedCount > 0 && parameterFieldsFor(group.type.id).length > 0 && (
                    <div style={{ padding: '10px 14px', borderTop: '1px solid var(--line)', background: '#fafbfd' }}>
                      <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 8 }}>仅对所选实例生效，留空沿用各实例的值。</div>
                      <ServiceParameterInputs
                        fields={parameterFieldsFor(group.type.id)}
                        values={batchParamValues[group.type.id] || {}}
                        optionalOverrides
                        disabled={batchSubmitting}
                        onChange={(flag, val) =>
                          setBatchParamValues((prev) => ({
                            ...prev,
                            [group.type.id]: { ...(prev[group.type.id] || {}), [flag]: val },
                          }))
                        }
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="sheetEnd">
            <Button onClick={() => setBatchOpen(false)}>取消</Button>
            <Button
              type="primary"
              danger={batchAction === 'stop'}
              loading={batchSubmitting}
              disabled={!batchSelectedInstances.length || (batchAction === 'update_image' && !batchImage.trim())}
              onClick={runBatchOperation}
            >
              {batchLabels[batchAction]} {batchSelectedInstances.length} 个实例
            </Button>
          </div>
        </div>
      </Drawer>

      {/* Environment Modal */}
      <Modal
        open={envModalOpen}
        title={editingEnvId ? '编辑环境' : '添加环境'}
        width={460}
        confirmLoading={envSubmitting}
        okText="保存"
        cancelText="取消"
        onCancel={() => setEnvModalOpen(false)}
        onOk={() => void saveEnv()}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 8 }}>
          <label className="gp-field">
            <span>所属项目 <span style={{ color: '#e11d48' }}>*</span></span>
            <Select
              value={envForm.project_id || undefined}
              placeholder="请选择项目"
              onChange={(project_id) => setEnvForm({ ...envForm, project_id })}
              options={projects.map((p) => ({ value: p.id, label: p.name }))}
            />
          </label>
          <label className="gp-field">
            <span>环境名称 <span style={{ color: '#e11d48' }}>*</span></span>
            <Input
              value={envForm.name}
              placeholder="例如 beta、dev、dev-1"
              onChange={(e) => setEnvForm({ ...envForm, name: e.target.value })}
            />
          </label>
        </div>
      </Modal>

      {/* Create Instance Modal */}
      <Modal
        open={createOpen}
        title="部署实例"
        width={760}
        confirmLoading={instanceSubmitting}
        okText="保存并部署"
        cancelText="取消"
        destroyOnHidden
        onCancel={() => setCreateOpen(false)}
        onOk={() => void submitCreateInstance()}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 8 }}>
          <div className="gp-note">
            目标范围：<strong>{activeProject?.name}</strong> / <strong>{activeEnvironment?.name}</strong>
          </div>
          <div className="gp-pair">
            <label className="gp-field">
              <span>服务类型 <span style={{ color: '#e11d48' }}>*</span></span>
              <Select
                showSearch
                value={instanceForm.service_type_id || undefined}
                placeholder="选择服务类型"
                onChange={(service_type_id) => {
                  setInstanceForm({ ...instanceForm, service_type_id })
                  setCreateParamValues(initialParameterValues(parameterFieldsFor(service_type_id)))
                }}
                options={types.map((t) => ({ value: t.id, label: t.name }))}
              />
            </label>
            <label className="gp-field">
              <span>部署主机 <span style={{ color: '#e11d48' }}>*</span></span>
              <Select
                value={instanceForm.host_id || undefined}
                placeholder="请选择 Docker 主机"
                onChange={(host_id) => setInstanceForm({ ...instanceForm, host_id })}
                options={projectHostOptions.map((h) => ({ value: h.id, label: `${h.name} (${h.docker_host})` }))}
              />
              {!projectHostOptions.length && (
                <small style={{ color: '#d97706' }}>当前项目未绑定主机，请先到项目管理中绑定主机。</small>
              )}
            </label>
          </div>
          <div className="gp-pair">
            <label className="gp-field">
              <span>实例名称 <span style={{ color: '#e11d48' }}>*</span></span>
              <Input value={instanceForm.name} placeholder="例如 game-1" onChange={(e) => setInstanceForm({ ...instanceForm, name: e.target.value })} />
            </label>
            <label className="gp-field">
              <span>镜像 <span style={{ color: '#e11d48' }}>*</span></span>
              <Input value={instanceForm.image} placeholder="例如 gogs-game:v1001-3" onChange={(e) => setInstanceForm({ ...instanceForm, image: e.target.value })} />
            </label>
          </div>
          <ServiceParameterInputs
            fields={createParamFields}
            values={createParamValues}
            onChange={(flag, val) => setCreateParamValues((prev) => ({ ...prev, [flag]: val }))}
          />
          <div className="gp-pair">
            <label className="gp-field">
              <span>重启策略</span>
              <Select
                value={instanceForm.restart_policy}
                onChange={(restart_policy: RestartPolicy) => setInstanceForm({ ...instanceForm, restart_policy })}
                options={[
                  { value: 'no', label: '不自动重启' },
                  { value: 'always', label: '总是重启' },
                  { value: 'unless-stopped', label: '除非手动停止，否则重启' },
                  { value: 'on-failure', label: '异常退出时重启' },
                ]}
              />
            </label>
            <label className="gp-field">
              <span>网络</span>
              <Input value={instanceForm.network} placeholder="留空使用默认网络" onChange={(e) => setInstanceForm({ ...instanceForm, network: e.target.value })} />
            </label>
          </div>
          <label className="gp-field">
            <span>端口映射</span>
            <Input value={instanceForm.port_mapping} placeholder="宿主机:容器，例如 9001:9001" onChange={(e) => setInstanceForm({ ...instanceForm, port_mapping: e.target.value })} />
          </label>
          <label className="gp-field">
            <span>环境变量 / 启动参数</span>
            <Input.TextArea
              rows={8}
              className="mono"
              value={instanceForm.env_text}
              placeholder="默认预填项目环境变量模板，支持 KEY=VALUE 或独立参数行"
              onChange={(e) => setInstanceForm({ ...instanceForm, env_text: e.target.value })}
            />
          </label>
          <label className="gp-field">
            <span>备注</span>
            <Input.TextArea rows={2} value={instanceForm.note} onChange={(e) => setInstanceForm({ ...instanceForm, note: e.target.value })} />
          </label>
        </div>
      </Modal>

      {/* Parameter Action Modal */}
      <Modal
        open={!!paramAction}
        title={paramAction ? `${paramAction.action === 'start' ? '启动实例' : '部署实例'} - ${paramAction.row.name}` : ''}
        width={540}
        confirmLoading={!!paramAction && actionLoadingId === paramAction.row.id}
        okText={paramAction?.action === 'deploy' ? '部署' : paramActionRebuilds ? '重建并启动' : '启动'}
        cancelText="取消"
        onCancel={() => setParamAction(null)}
        onOk={async () => {
          if (!paramAction) return
          const changes = validateParameterChanges(paramActionFields, paramActionValues, paramAction.row.params)
          if (!changes) return
          if (await executeAction(paramAction.row, paramAction.action, changes)) setParamAction(null)
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 8 }}>
          <ServiceParameterInputs
            fields={paramActionFields}
            values={paramActionValues}
            onChange={(flag, val) => setParamActionValues((prev) => ({ ...prev, [flag]: val }))}
          />
          {paramAction?.action === 'start' && paramActionRebuilds && (
            <Alert type="warning" showIcon title="参数有变化，将使用当前镜像重建容器并启动。" />
          )}
        </div>
      </Modal>

      {/* Update Image Modal */}
      <Modal
        open={!!updateTarget}
        title={updateTarget ? `更新镜像 - ${updateTarget.name}` : ''}
        width={520}
        confirmLoading={updateSubmitting}
        okText="更新"
        cancelText="取消"
        onCancel={() => setUpdateTarget(null)}
        onOk={() => void submitUpdateImage()}
      >
        {updateTarget && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 8 }}>
            <div className="gp-note">
              当前镜像：<span className="mono">{updateTarget.image}</span>
            </div>
            <label className="gp-field">
              <span>新镜像 <span style={{ color: '#e11d48' }}>*</span></span>
              <Input value={updateImageVal} placeholder="例如 gogs-game:v1002-5" onChange={(e) => setUpdateImageVal(e.target.value)} />
            </label>
            <ServiceParameterInputs
              fields={parameterFieldsFor(updateTarget.service_type_id)}
              values={updateParamValues}
              onChange={(flag, val) => setUpdateParamValues((prev) => ({ ...prev, [flag]: val }))}
            />
            <div className="gp-caption">更新后会拉取新镜像并重新部署容器，未修改的启动参数、环境变量和端口映射会保留。</div>
          </div>
        )}
      </Modal>
    </Spin>
  )
})
