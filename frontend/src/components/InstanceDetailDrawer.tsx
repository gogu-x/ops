import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { observer } from 'mobx-react-lite'
import { Alert, Button, Drawer, Dropdown, Empty, Input, Select, Spin, Tabs, Tag } from 'antd'
import {
  CloudUploadOutlined,
  DeleteOutlined,
  DeploymentUnitOutlined,
  EditOutlined,
  MoreOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  SyncOutlined,
} from '@ant-design/icons'
import type { OpsModel } from '../store/model'
import type { Host } from '../api/hosts'
import type { ServiceType } from '../api/services'
import {
  instanceApi,
  type ContainerResourceHistory,
  type InstanceDeployment,
  type RestartPolicy,
  type ServiceInstance,
  type ServiceInstanceForm,
} from '../api/instances'
import { eventApi, type InstanceEvent } from '../api/events'
import { getErrorMessage } from '../api/client'

export type DetailTab = 'overview' | 'config' | 'events' | 'deployments' | 'resources' | 'logs'

const restartPolicyLabels: Record<RestartPolicy, string> = {
  no: '不自动重启',
  always: '总是重启',
  'unless-stopped': '除非手动停止，否则重启',
  'on-failure': '异常退出时重启',
}

const eventMeta: Record<string, { text: string; ok: boolean }> = {
  deploy_succeeded: { text: '部署成功', ok: true },
  deploy_failed: { text: '部署失败', ok: false },
  update_image_succeeded: { text: '镜像更新成功', ok: true },
  update_image_failed: { text: '镜像更新失败', ok: false },
  rollback_succeeded: { text: '版本回滚成功', ok: true },
  rollback_failed: { text: '版本回滚失败', ok: false },
  container_started: { text: '容器启动成功', ok: true },
  container_start_failed: { text: '容器启动失败', ok: false },
  container_stopped: { text: '容器已停止', ok: true },
  container_stop_failed: { text: '容器停止失败', ok: false },
  container_restarted: { text: '容器重启成功', ok: true },
  container_restart_failed: { text: '容器重启失败', ok: false },
  container_removed: { text: '容器已移除', ok: true },
  container_remove_failed: { text: '容器移除失败', ok: false },
  health_check_passed: { text: '健康检查通过', ok: true },
  health_check_failed: { text: '健康检查失败', ok: false },
}

export function imageVersion(image?: string | null): string {
  if (!image) return '—'
  const sep = image.lastIndexOf(':')
  return sep > image.lastIndexOf('/') ? image.slice(sep + 1) : image
}

export function formatDateTime(value?: string): string {
  if (!value) return '—'
  const time = new Date(value)
  if (Number.isNaN(time.getTime()) || value.startsWith('0001-01-01')) return '—'
  return time.toLocaleString('zh-CN', { hour12: false })
}

function formatEventTime(value?: string) {
  if (!value) return ''
  const time = new Date(value)
  if (Number.isNaN(time.getTime())) return ''
  const minutes = Math.max(0, Math.floor((Date.now() - time.getTime()) / 60000))
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  return `${Math.floor(hours / 24)} 天前`
}

function formatBytes(value?: number): string {
  if (!value || value < 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let amount = value
  let unit = 0
  while (amount >= 1024 && unit < units.length - 1) {
    amount /= 1024
    unit++
  }
  const digits = unit === 0 || amount >= 100 ? 0 : amount >= 10 ? 1 : 2
  return `${amount.toFixed(digits)} ${units[unit]}`
}

function sparklineSeries(values: number[]) {
  const samples = values.filter(Number.isFinite).map((v) => Math.max(0, v))
  if (!samples.length) return { points: '', singlePoint: false, pointX: 0, pointY: 0 }
  const minValue = Math.min(...samples)
  const maxValue = Math.max(...samples)
  const spread = maxValue - minValue
  const padding = spread > 0 ? spread * 0.12 : Math.max(maxValue * 0.1, 1)
  const minScale = Math.max(0, minValue - padding)
  const maxScale = maxValue + padding
  const pointY = (val: number) => 25 - ((val - minScale) / (maxScale - minScale)) * 20
  const coords = samples.map((val, idx) => ({
    x: samples.length === 1 ? 50 : (idx / (samples.length - 1)) * 100,
    y: pointY(val),
  }))
  return {
    points: coords.map(({ x, y }) => `${x},${y}`).join(' '),
    singlePoint: coords.length === 1,
    pointX: coords[0].x,
    pointY: coords[0].y,
  }
}

interface Props {
  c: OpsModel
  open: boolean
  instance: ServiceInstance | null
  tab: DetailTab
  onTabChange: (tab: DetailTab) => void
  onClose: () => void
  hosts: Host[]
  types: ServiceType[]
  actionLoadingId: string
  submitting: boolean
  onDeploy: (row: ServiceInstance) => void
  onStart: (row: ServiceInstance) => void
  onStop: (row: ServiceInstance) => void
  onRestart: (row: ServiceInstance) => void
  onUpdateImage: (row: ServiceInstance) => void
  onRemoveContainer: (row: ServiceInstance) => void
  onRemoveInstance: (row: ServiceInstance) => void
  onSaveEdit: (id: string, payload: ServiceInstanceForm) => Promise<boolean>
  onRollback: (row: ServiceInstance, deployment: InstanceDeployment) => Promise<void>
  reloadSignal: number
}

export const InstanceDetailDrawer = observer(function InstanceDetailDrawer({
  c,
  open,
  instance,
  tab,
  onTabChange,
  onClose,
  hosts,
  types,
  actionLoadingId,
  submitting,
  onDeploy,
  onStart,
  onStop,
  onRestart,
  onUpdateImage,
  onRemoveContainer,
  onRemoveInstance,
  onSaveEdit,
  onRollback,
  reloadSignal,
}: Props) {
  const [editMode, setEditMode] = useState(false)
  const [editForm, setEditForm] = useState<ServiceInstanceForm | null>(null)
  const [events, setEvents] = useState<InstanceEvent[]>([])
  const [eventsLoading, setEventsLoading] = useState(false)
  const [deployments, setDeployments] = useState<InstanceDeployment[]>([])
  const [deploymentsLoading, setDeploymentsLoading] = useState(false)
  const [logs, setLogs] = useState('')
  const [logsLoading, setLogsLoading] = useState(false)
  const [resHistory, setResHistory] = useState<ContainerResourceHistory | null>(null)
  const [resLoading, setResLoading] = useState(false)
  const [resError, setResError] = useState('')
  const reqIdRef = useRef({ events: 0, deployments: 0, logs: 0, res: 0 })

  const instanceId = instance?.id || ''
  const instanceStatus = instance?.status || 'not_deployed'

  const loadEvents = useCallback(async (id: string) => {
    const req = ++reqIdRef.current.events
    setEventsLoading(true)
    try {
      const list = await eventApi.list(id, 20)
      if (req === reqIdRef.current.events) setEvents(list)
    } catch {
      if (req === reqIdRef.current.events) setEvents([])
    } finally {
      if (req === reqIdRef.current.events) setEventsLoading(false)
    }
  }, [])

  const loadDeployments = useCallback(async (id: string) => {
    const req = ++reqIdRef.current.deployments
    setDeploymentsLoading(true)
    try {
      const list = await instanceApi.deployments(id, 30)
      if (req === reqIdRef.current.deployments) setDeployments(list)
    } catch {
      if (req === reqIdRef.current.deployments) setDeployments([])
    } finally {
      if (req === reqIdRef.current.deployments) setDeploymentsLoading(false)
    }
  }, [])

  const loadLogs = useCallback(async (id: string) => {
    const req = ++reqIdRef.current.logs
    setLogsLoading(true)
    setLogs('')
    try {
      const text = await instanceApi.logs(id, 500)
      if (req === reqIdRef.current.logs) setLogs(text)
    } catch (error) {
      if (req === reqIdRef.current.logs) setLogs(getErrorMessage(error, '日志获取失败'))
    } finally {
      if (req === reqIdRef.current.logs) setLogsLoading(false)
    }
  }, [])

  const loadResources = useCallback(async (id: string, silent = false) => {
    const req = ++reqIdRef.current.res
    if (!silent) setResLoading(true)
    setResError('')
    try {
      const history = await instanceApi.resources(id, 60)
      if (req === reqIdRef.current.res) setResHistory(history)
    } catch (error) {
      if (req === reqIdRef.current.res) setResError(getErrorMessage(error, '资源历史获取失败'))
    } finally {
      if (req === reqIdRef.current.res) setResLoading(false)
    }
  }, [])

  useEffect(() => {
    setEditMode(false)
    setEditForm(null)
    setEvents([])
    setDeployments([])
    setLogs('')
    setResHistory(null)
    setResError('')
    if (open && instanceId) {
      void loadEvents(instanceId)
    }
  }, [open, instanceId, loadEvents])

  useEffect(() => {
    if (!open || !instanceId) return
    if (tab === 'logs') void loadLogs(instanceId)
    if (tab === 'deployments') void loadDeployments(instanceId)
    if (tab === 'events') void loadEvents(instanceId)
  }, [open, instanceId, tab, reloadSignal, loadLogs, loadDeployments, loadEvents])

  useEffect(() => {
    if (!open || !instanceId || tab !== 'resources' || instanceStatus === 'not_deployed') return
    void loadResources(instanceId)
    if (instanceStatus !== 'running') return
    const timer = window.setInterval(() => void loadResources(instanceId, true), 30000)
    return () => window.clearInterval(timer)
  }, [open, instanceId, tab, instanceStatus, loadResources])

  const beginEdit = () => {
    if (!instance) return
    setEditForm({
      project_id: instance.project_id,
      environment_id: instance.environment_id,
      service_type_id: instance.service_type_id,
      host_id: instance.host_id,
      name: instance.name,
      rollout_group: instance.rollout_group || '',
      image: instance.image,
      params: instance.params.map((p) => ({ ...p })),
      env_text: instance.env_text || '',
      network: instance.network || '',
      port_mapping: instance.port_mapping || '',
      restart_policy: instance.restart_policy || 'unless-stopped',
      note: instance.note,
    })
    setEditMode(true)
    onTabChange('config')
  }

  const projectHostOptions = useMemo(() => {
    if (!instance) return []
    return hosts.filter((h) => h.project_id === instance.project_id || h.project_ids?.includes(instance.project_id))
  }, [hosts, instance])

  const cpuSpark = useMemo(
    () => sparklineSeries((resHistory?.samples || []).map((s) => s.cpu_percent)),
    [resHistory],
  )
  const memSpark = useMemo(
    () => sparklineSeries((resHistory?.samples || []).map((s) => s.memory_percent)),
    [resHistory],
  )
  const metrics = resHistory?.latest || null
  const busy = !!instance && actionLoadingId === instance.id
  const typeName = instance ? types.find((t) => t.id === instance.service_type_id)?.name : ''
  const hostName = instance ? hosts.find((h) => h.id === instance.host_id)?.name || instance.host_id : ''

  const moreMenuItems = useMemo(() => {
    if (!instance) return []
    const items: any[] = []
    if (c.hasPermission('services.update_image')) {
      items.push({ key: 'update', icon: <SyncOutlined />, label: '更新镜像', onClick: () => onUpdateImage(instance) })
    }
    if (c.hasPermission('services.edit')) {
      items.push({ key: 'edit', icon: <EditOutlined />, label: '编辑配置', onClick: beginEdit })
    }
    if (c.hasPermission('services.remove_container') && instance.status !== 'not_deployed') {
      items.push({ key: 'rm-container', icon: <DeleteOutlined />, label: '移除容器', onClick: () => onRemoveContainer(instance) })
    }
    if (c.hasPermission('services.delete')) {
      if (items.length) items.push({ type: 'divider' })
      items.push({ key: 'delete', icon: <DeleteOutlined />, label: '删除实例', danger: true, onClick: () => onRemoveInstance(instance) })
    }
    return items
  }, [instance, c, onUpdateImage, onRemoveContainer, onRemoveInstance])

  return (
    <Drawer
      open={open}
      width={560}
      rootClassName="gp-drawer"
      onClose={onClose}
      title={
        instance && (
          <div className="gp-heading">
            <span className="gp-icon"><DeploymentUnitOutlined /></span>
            <div>
              <span>实例详情</span>
              <h2>{instance.name}</h2>
            </div>
          </div>
        )
      }
      extra={
        instance && (
          editMode ? (
            <div style={{ display: 'flex', gap: 8 }}>
              <Button size="small" onClick={() => setEditMode(false)}>取消</Button>
              <Button
                size="small"
                type="primary"
                loading={submitting}
                onClick={async () => {
                  if (!editForm) return
                  if (await onSaveEdit(instance.id, editForm)) setEditMode(false)
                }}
              >
                保存
              </Button>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {c.hasPermission('services.deploy') && (instance.status === 'not_deployed' || instance.status === 'error') && (
                <Button size="small" type="primary" icon={<CloudUploadOutlined />} loading={busy} onClick={() => onDeploy(instance)}>
                  部署
                </Button>
              )}
              {c.hasPermission('services.start') && instance.status === 'stopped' && (
                <Button size="small" icon={<PlayCircleOutlined />} loading={busy} onClick={() => onStart(instance)}>
                  启动
                </Button>
              )}
              {c.hasPermission('services.deploy') && instance.status === 'stopped' && (
                <Button size="small" type="primary" icon={<CloudUploadOutlined />} loading={busy} onClick={() => onDeploy(instance)}>
                  重新部署
                </Button>
              )}
              {c.hasPermission('services.stop') && (instance.status === 'running' || instance.status === 'restarting') && (
                <Button size="small" icon={<PauseCircleOutlined />} loading={busy} onClick={() => onStop(instance)}>
                  停止
                </Button>
              )}
              {c.hasPermission('services.restart') && instance.status === 'running' && (
                <Button size="small" icon={<SyncOutlined />} loading={busy} onClick={() => onRestart(instance)}>
                  重启
                </Button>
              )}
              {moreMenuItems.length > 0 && (
                <Dropdown trigger={['click']} menu={{ items: moreMenuItems }}>
                  <Button size="small" icon={<MoreOutlined />}>更多</Button>
                </Dropdown>
              )}
            </div>
          )
        )
      }
    >
      {instance && (
        <Tabs
          className="gp-tabs"
          activeKey={tab}
          onChange={(k) => onTabChange(k as DetailTab)}
          items={[
            {
              key: 'overview',
              label: '概览',
              children: (
                <div className="gp-scroll">
                  <div className="gp-group">
                    <div className="gp-group-title"><h3>实例信息</h3></div>
                    <dl className="gp-data">
                      <dt>镜像</dt><dd className="mono">{instance.image}</dd>
                      <dt>网络</dt><dd>{instance.network || '默认网络'}</dd>
                      <dt>重启策略</dt><dd>{restartPolicyLabels[instance.restart_policy || 'unless-stopped']}</dd>
                      <dt>端口</dt><dd className="mono">{instance.port_mapping || '未映射'}</dd>
                      <dt>创建时间</dt><dd>{formatDateTime(instance.created_at)}</dd>
                    </dl>
                    {instance.status === 'error' && instance.deploy_error && (
                      <Alert type="error" showIcon title={`部署失败：${instance.deploy_error}`} />
                    )}
                  </div>
                  <div className="gp-group">
                    <div className="gp-group-title">
                      <h3>最近事件</h3>
                      {events.length > 0 && (
                        <Button type="link" size="small" onClick={() => onTabChange('events')}>
                          查看完整事件 →
                        </Button>
                      )}
                    </div>
                    <Spin spinning={eventsLoading}>
                      {events.length ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                          {events.slice(0, 6).map((ev) => {
                            const meta = eventMeta[ev.type]
                            return (
                              <div key={ev.id} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
                                <span
                                  style={{
                                    width: 7,
                                    height: 7,
                                    borderRadius: '50%',
                                    background: meta?.ok === false ? '#e11d48' : '#16a34a',
                                  }}
                                />
                                <span style={{ flex: 1 }}>{meta?.text || ev.type}</span>
                                <span style={{ fontSize: 12, color: 'var(--soft)' }}>{formatEventTime(ev.created_at)}</span>
                              </div>
                            )
                          })}
                        </div>
                      ) : (
                        <div className="gp-caption">暂无事件记录</div>
                      )}
                    </Spin>
                  </div>
                </div>
              ),
            },
            {
              key: 'config',
              label: '配置',
              children: (
                <div className="gp-scroll">
                  {editMode && editForm ? (
                    <div className="gp-group">
                      <div className="gp-group-title"><h3>编辑实例配置</h3></div>
                      <label className="gp-field">
                        <span>部署主机 <span style={{ color: '#e11d48' }}>*</span></span>
                        <Select
                          value={editForm.host_id}
                          onChange={(host_id) => setEditForm({ ...editForm, host_id })}
                          options={projectHostOptions.map((h) => ({ value: h.id, label: `${h.name} (${h.docker_host})` }))}
                        />
                      </label>
                      <label className="gp-field">
                        <span>实例名称 <span style={{ color: '#e11d48' }}>*</span></span>
                        <Input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
                      </label>
                      <label className="gp-field">
                        <span>镜像 <span style={{ color: '#e11d48' }}>*</span></span>
                        <Input value={editForm.image} onChange={(e) => setEditForm({ ...editForm, image: e.target.value })} />
                      </label>
                      <label className="gp-field">
                        <span>重启策略</span>
                        <Select
                          value={editForm.restart_policy}
                          onChange={(restart_policy) => setEditForm({ ...editForm, restart_policy })}
                          options={Object.entries(restartPolicyLabels).map(([value, label]) => ({ value, label }))}
                        />
                      </label>
                      <div className="gp-pair">
                        <label className="gp-field">
                          <span>网络</span>
                          <Input value={editForm.network} placeholder="留空使用默认网络" onChange={(e) => setEditForm({ ...editForm, network: e.target.value })} />
                        </label>
                        <label className="gp-field">
                          <span>端口映射</span>
                          <Input value={editForm.port_mapping} placeholder="例如 9001:9001" onChange={(e) => setEditForm({ ...editForm, port_mapping: e.target.value })} />
                        </label>
                      </div>
                      <label className="gp-field">
                        <span>环境变量 / 启动参数</span>
                        <Input.TextArea
                          rows={8}
                          className="mono"
                          value={editForm.env_text}
                          onChange={(e) => setEditForm({ ...editForm, env_text: e.target.value })}
                        />
                      </label>
                      <label className="gp-field">
                        <span>备注</span>
                        <Input.TextArea rows={3} value={editForm.note} onChange={(e) => setEditForm({ ...editForm, note: e.target.value })} />
                      </label>
                    </div>
                  ) : (
                    <>
                      <div className="gp-group">
                        <div className="gp-group-title">
                          <h3>部署配置</h3>
                          {c.hasPermission('services.edit') && (
                            <Button size="small" icon={<EditOutlined />} onClick={beginEdit}>编辑配置</Button>
                          )}
                        </div>
                        <dl className="gp-data">
                          <dt>服务类型</dt><dd>{typeName || '—'}</dd>
                          <dt>部署主机</dt><dd>{hostName}</dd>
                          <dt>镜像</dt><dd className="mono">{instance.image}</dd>
                          <dt>网络</dt><dd>{instance.network || '默认网络'}</dd>
                          <dt>端口映射</dt><dd className="mono">{instance.port_mapping || '未映射'}</dd>
                        </dl>
                      </div>
                      {instance.params.length > 0 && (
                        <div className="gp-group">
                          <div className="gp-group-title"><h3>启动参数</h3></div>
                          <pre className="ops-code-box">
                            {instance.params.map((p) => `${p.flag} ${p.value}`).join('\n')}
                          </pre>
                        </div>
                      )}
                      <div className="gp-group">
                        <div className="gp-group-title"><h3>环境变量 / 附加参数</h3></div>
                        {instance.env_text ? (
                          <pre className="ops-code-box">{instance.env_text}</pre>
                        ) : (
                          <div className="gp-caption">未配置</div>
                        )}
                      </div>
                      {instance.note && (
                        <div className="gp-group">
                          <div className="gp-group-title"><h3>备注</h3></div>
                          <div className="gp-note">{instance.note}</div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              ),
            },
            {
              key: 'events',
              label: '事件',
              children: (
                <div className="gp-scroll">
                  <div className="gp-group">
                    <Spin spinning={eventsLoading}>
                      {events.length ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                          {events.map((ev) => {
                            const meta = eventMeta[ev.type]
                            return (
                              <div key={ev.id} style={{ paddingBottom: 12, borderBottom: '1px solid var(--line)' }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                  <strong style={{ fontSize: 13.5, color: meta?.ok === false ? '#e11d48' : 'var(--ink)' }}>
                                    {meta?.text || ev.type}
                                  </strong>
                                  <span style={{ fontSize: 12, color: 'var(--soft)' }}>{formatDateTime(ev.created_at)}</span>
                                </div>
                                {ev.message && <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 4 }}>{ev.message}</div>}
                              </div>
                            )
                          })}
                        </div>
                      ) : (
                        <Empty description="暂无事件记录" />
                      )}
                    </Spin>
                  </div>
                </div>
              ),
            },
            {
              key: 'deployments',
              label: '部署记录',
              children: (
                <div className="gp-scroll">
                  <div className="gp-group">
                    <Spin spinning={deploymentsLoading}>
                      {deployments.length ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                          {deployments.map((dep) => {
                            const opLabel = ({ deploy: '部署', update_image: '更新镜像', rollback: '版本回滚' } as Record<string, string>)[dep.operation] || dep.operation
                            return (
                              <div key={dep.id} className="group-card" style={{ padding: 14 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                                  <div>
                                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                                      {opLabel} · <span className="mono">{imageVersion(dep.image)}</span>
                                    </div>
                                    <div style={{ fontSize: 12, color: 'var(--soft)', marginTop: 2 }}>
                                      {formatDateTime(dep.created_at)}{dep.operator ? ` · ${dep.operator}` : ''}
                                    </div>
                                  </div>
                                  <Tag color={dep.status === 'succeeded' ? 'green' : 'red'}>
                                    {dep.status === 'succeeded' ? '成功' : '失败'}
                                  </Tag>
                                </div>
                                {dep.previous_image && dep.previous_image !== dep.image && (
                                  <div className="mono" style={{ fontSize: 12, color: 'var(--muted)', marginTop: 6 }}>
                                    {imageVersion(dep.previous_image)} → {imageVersion(dep.image)}
                                  </div>
                                )}
                                {dep.message && <div style={{ fontSize: 12, color: '#e11d48', marginTop: 6 }}>{dep.message}</div>}
                                {c.hasPermission('services.rollback') && dep.status === 'succeeded' && dep.image !== instance.image && (
                                  <Button
                                    size="small"
                                    style={{ marginTop: 10 }}
                                    loading={busy}
                                    onClick={() => void onRollback(instance, dep)}
                                  >
                                    回滚到此版本
                                  </Button>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      ) : (
                        <Empty description="暂无部署记录" />
                      )}
                    </Spin>
                  </div>
                </div>
              ),
            },
            ...(instance.status !== 'not_deployed'
              ? [
                  {
                    key: 'resources',
                    label: '资源监控',
                    children: (
                      <div className="gp-scroll">
                        <div className="gp-group">
                          <div className="gp-group-title">
                            <div>
                              <h3>{instance.status === 'running' ? '后台采集中' : '容器已停止'}</h3>
                              <div className="gp-caption">
                                {instance.status === 'running' ? '每 30 秒采样 · 近 30 分钟趋势' : '显示最近采集到的历史数据'}
                              </div>
                            </div>
                            <Button size="small" icon={<ReloadOutlined />} loading={resLoading} onClick={() => void loadResources(instance.id)}>
                              刷新
                            </Button>
                          </div>
                          {resError && <Alert type="error" showIcon title={resError} />}
                          <Spin spinning={resLoading && !metrics}>
                            {metrics ? (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                <div className="res-grid">
                                  <div className="res-card">
                                    <div className="res-card-head"><span>CPU 使用率</span><span>实时</span></div>
                                    <div className="res-val">{metrics.cpu_percent.toFixed(1)}<small>%</small></div>
                                    <svg className="res-spark" viewBox="0 0 100 30" preserveAspectRatio="none">
                                      <polyline points={cpuSpark.points} />
                                      {cpuSpark.singlePoint && <circle cx={cpuSpark.pointX} cy={cpuSpark.pointY} r="2.5" />}
                                    </svg>
                                  </div>
                                  <div className="res-card">
                                    <div className="res-card-head"><span>内存使用</span><span>{metrics.memory_percent.toFixed(1)}%</span></div>
                                    <div className="res-val">
                                      {formatBytes(metrics.memory_usage)}<small>/ {formatBytes(metrics.memory_limit)}</small>
                                    </div>
                                    <svg className="res-spark mem" viewBox="0 0 100 30" preserveAspectRatio="none">
                                      <polyline points={memSpark.points} />
                                      {memSpark.singlePoint && <circle cx={memSpark.pointX} cy={memSpark.pointY} r="2.5" />}
                                    </svg>
                                  </div>
                                </div>
                                <div className="res-grid">
                                  <div className="res-card">
                                    <div className="res-card-head"><span>网络流量</span><span>累计</span></div>
                                    <div className="res-kv-row"><span>接收</span><strong>{formatBytes(metrics.network_rx_bytes)}</strong></div>
                                    <div className="res-kv-row"><span>发送</span><strong>{formatBytes(metrics.network_tx_bytes)}</strong></div>
                                  </div>
                                  <div className="res-card">
                                    <div className="res-card-head"><span>磁盘 I/O</span><span>累计</span></div>
                                    <div className="res-kv-row"><span>读取</span><strong>{formatBytes(metrics.block_read_bytes)}</strong></div>
                                    <div className="res-kv-row"><span>写入</span><strong>{formatBytes(metrics.block_write_bytes)}</strong></div>
                                  </div>
                                </div>
                                <div className="res-kv-row" style={{ fontSize: 12, color: 'var(--soft)' }}>
                                  <span>进程数 <strong>{metrics.processes}</strong></span>
                                  <span>采样时间 {formatDateTime(metrics.sampled_at)}</span>
                                </div>
                              </div>
                            ) : (
                              !resLoading && !resError && <Empty description="后台采集器正在准备数据，首条数据通常在一分钟内出现。" />
                            )}
                          </Spin>
                        </div>
                      </div>
                    ),
                  },
                  {
                    key: 'logs',
                    label: '日志',
                    children: (
                      <div className="gp-scroll">
                        <div className="gp-group">
                          <div className="gp-group-title">
                            <h3>容器日志（最近 500 行）</h3>
                            <div style={{ display: 'flex', gap: 8 }}>
                              <Button size="small" icon={<DeleteOutlined />} onClick={() => setLogs('')}>清空</Button>
                              <Button size="small" icon={<ReloadOutlined />} loading={logsLoading} onClick={() => void loadLogs(instance.id)}>
                                刷新
                              </Button>
                            </div>
                          </div>
                          <pre className="ops-logs-box">{logsLoading ? '加载中...' : logs || '暂无日志'}</pre>
                        </div>
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}
    </Drawer>
  )
})
