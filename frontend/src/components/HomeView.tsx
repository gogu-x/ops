import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { observer } from 'mobx-react-lite'
import { Alert, Button, Empty, Progress, Select, Spin, Table, Tag } from 'antd'
import {
  ArrowRightOutlined,
  CheckCircleOutlined,
  CloudServerOutlined,
  DeploymentUnitOutlined,
  FolderOpenOutlined,
  ReloadOutlined,
  TagsOutlined,
  WarningOutlined,
} from '@ant-design/icons'
import type { OpsModel } from '../store/model'
import { projectApi, type Project } from '../api/projects'
import { environmentApi, type Environment } from '../api/environments'
import { serviceApi, type ServiceType } from '../api/services'
import { hostApi, type Host } from '../api/hosts'
import { instanceApi, type ServiceInstance } from '../api/instances'
import { eventApi, type InstanceEvent } from '../api/events'
import {
  hostHasProject,
  needsAttention,
  normalizedStatus,
  projectOverview,
  scopeInstances,
  statusCounts,
} from '../utils/dashboard'

const eventLabels: Record<string, string> = {
  deploy_succeeded: '部署成功',
  deploy_failed: '部署失败',
  update_image_succeeded: '镜像更新成功',
  update_image_failed: '镜像更新失败',
  rollback_succeeded: '版本回滚成功',
  rollback_failed: '版本回滚失败',
  container_started: '容器已启动',
  container_start_failed: '容器启动失败',
  container_stopped: '容器已停止',
  container_stop_failed: '容器停止失败',
  container_restarted: '容器已重启',
  container_restart_failed: '容器重启失败',
  container_removed: '容器已移除',
  container_remove_failed: '容器移除失败',
  health_check_passed: '健康检查通过',
  health_check_failed: '健康检查失败',
}

function eventTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}

export const HomeView = observer(function HomeView({ c }: { c: OpsModel }) {
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [environments, setEnvironments] = useState<Environment[] | null>(null)
  const [types, setTypes] = useState<ServiceType[] | null>(null)
  const [instances, setInstances] = useState<ServiceInstance[] | null>(null)
  const [hosts, setHosts] = useState<Host[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [failures, setFailures] = useState<string[]>([])
  const [selectedProject, setSelectedProject] = useState('')
  const [lastUpdated, setLastUpdated] = useState('')
  const [recentEvents, setRecentEvents] = useState<(InstanceEvent & { instance: ServiceInstance })[]>([])
  const [eventsLoading, setEventsLoading] = useState(false)
  const [eventFailures, setEventFailures] = useState(0)
  const [sampledInstances, setSampledInstances] = useState(0)

  const disposedRef = useRef(false)
  const eventReqRef = useRef(0)

  const canReadServices = c.hasPermission('services.view') || c.hasPermission('projects.view')
  const canReadHosts = c.hasPermission('hosts.view') || canReadServices
  const summaryReady =
    projects !== null && (!canReadServices || (environments !== null && types !== null && instances !== null))

  const scopedProjects = useMemo(
    () => (projects || []).filter((p) => !selectedProject || p.id === selectedProject),
    [projects, selectedProject],
  )
  const scopedInstances = useMemo(
    () => scopeInstances(instances || [], selectedProject),
    [instances, selectedProject],
  )
  const scopedEnvironments = useMemo(
    () => (environments || []).filter((e) => !selectedProject || e.project_id === selectedProject),
    [environments, selectedProject],
  )
  const scopedTypes = useMemo(
    () => (selectedProject ? new Set(scopedInstances.map((i) => i.service_type_id)).size : (types || []).length),
    [selectedProject, scopedInstances, types],
  )
  const scopedHosts = useMemo(
    () => (hosts || []).filter((h) => !selectedProject || hostHasProject(h, selectedProject)),
    [hosts, selectedProject],
  )
  const counts = useMemo(() => statusCounts(scopedInstances), [scopedInstances])
  const running = counts.find((item) => item.key === 'running')?.count || 0
  const attention = useMemo(() => {
    const order: Record<string, number> = { error: 0, restarting: 1, unknown: 2 }
    return scopedInstances
      .filter(needsAttention)
      .sort((a, b) => (order[normalizedStatus(a)] ?? 3) - (order[normalizedStatus(b)] ?? 3))
  }, [scopedInstances])
  const overview = useMemo(
    () => projectOverview(scopedProjects, environments || [], instances || [], hosts || []),
    [scopedProjects, environments, instances, hosts],
  )

  const ringBackground = useMemo(() => {
    if (!scopedInstances.length || !summaryReady) return '#e6ebf1'
    let offset = 0
    const segments = counts
      .filter((item) => item.count)
      .map((item) => {
        const start = offset
        offset += (item.count / scopedInstances.length) * 100
        return `${item.color} ${start}% ${offset}%`
      })
    return `conic-gradient(${segments.join(',')})`
  }, [counts, scopedInstances.length, summaryReady])

  const loadRecentEvents = useCallback(
    async (targetInstances: ServiceInstance[], ready: boolean) => {
      const request = ++eventReqRef.current
      setRecentEvents([])
      setEventFailures(0)
      const targets =
        ready && c.hasPermission('services.view')
          ? [...targetInstances]
              .sort((a, b) => (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || ''))
              .slice(0, 12)
          : []
      setSampledInstances(targets.length)
      setEventsLoading(targets.length > 0)
      const result: (InstanceEvent & { instance: ServiceInstance })[] = []
      let cursor = 0
      let failed = 0
      await Promise.all(
        Array.from({ length: Math.min(3, targets.length) }, async () => {
          while (cursor < targets.length && request === eventReqRef.current && !disposedRef.current) {
            const instance = targets[cursor++]
            try {
              const list = await eventApi.list(instance.id, 5)
              result.push(...list.map((event) => ({ ...event, instance })))
            } catch {
              failed++
            }
          }
        }),
      )
      if (request !== eventReqRef.current || disposedRef.current) return
      setRecentEvents(result.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5))
      setEventFailures(failed)
      setEventsLoading(false)
    },
    [c],
  )

  const loadDashboard = useCallback(async () => {
    setLoading(true)
    eventReqRef.current++
    const readServices = c.hasPermission('services.view') || c.hasPermission('projects.view')
    const readHosts = c.hasPermission('hosts.view') || readServices || c.hasPermission('projects.view')
    const results = await Promise.allSettled([
      projectApi.list(),
      readServices ? environmentApi.list() : Promise.resolve([]),
      readServices || c.hasPermission('projects.view') ? serviceApi.list() : Promise.resolve([]),
      readServices ? instanceApi.list() : Promise.resolve([]),
      readHosts ? hostApi.list() : Promise.resolve([]),
    ] as const)
    if (disposedRef.current) return
    const [p, e, t, i, h] = results
    const nextProjects = p.status === 'fulfilled' ? p.value : null
    const nextEnvs = e.status === 'fulfilled' ? e.value : null
    const nextTypes = t.status === 'fulfilled' ? t.value : null
    const nextInstances = i.status === 'fulfilled' ? i.value : null
    const nextHosts = h.status === 'fulfilled' ? h.value : null

    setProjects(nextProjects)
    setEnvironments(nextEnvs)
    setTypes(nextTypes)
    setInstances(nextInstances)
    setHosts(nextHosts)
    setFailures(['项目', '环境', '服务类型', '实例', '主机'].filter((_, idx) => results[idx].status === 'rejected'))

    let effectiveProject = selectedProject
    if (nextProjects && effectiveProject && !nextProjects.some((item) => item.id === effectiveProject)) {
      effectiveProject = ''
      setSelectedProject('')
    }
    setLastUpdated(new Date().toLocaleTimeString('zh-CN', { hour12: false }))

    const ready = nextProjects !== null && (!readServices || (nextEnvs !== null && nextTypes !== null && nextInstances !== null))
    await loadRecentEvents(scopeInstances(nextInstances || [], effectiveProject), ready)
    if (!disposedRef.current) setLoading(false)
  }, [c, loadRecentEvents, selectedProject])

  useEffect(() => {
    disposedRef.current = false
    void loadDashboard()
    return () => {
      disposedRef.current = true
      eventReqRef.current++
    }
  }, [c.refreshTick])

  useEffect(() => {
    if (!loading && summaryReady) {
      void loadRecentEvents(scopedInstances, summaryReady)
    }
  }, [selectedProject])

  const openServices = (project = selectedProject, instance?: ServiceInstance) => {
    c.go('services', {
      project: instance?.project_id || project || undefined,
      instance: instance?.id || undefined,
    })
  }

  const openProjectRow = (row: { id: string }) => {
    if (c.hasPermission('services.view')) openServices(row.id)
    else if (c.hasPermission('projects.view')) c.go('projects')
  }

  const instanceScope = (instance: ServiceInstance) =>
    [
      projects?.find((p) => p.id === instance.project_id)?.name,
      environments?.find((e) => e.id === instance.environment_id)?.name,
    ]
      .filter(Boolean)
      .join(' / ') || '资源归属待检查'

  const attentionReason = (instance: ServiceInstance) =>
    instance.deploy_error ||
    instance.status_text ||
    (normalizedStatus(instance) === 'unknown'
      ? '无法确定当前容器状态'
      : normalizedStatus(instance) === 'restarting'
        ? '容器正在重启，请检查运行日志'
        : '实例运行异常')

  return (
    <Spin spinning={loading}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 18, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Select
            style={{ width: 210 }}
            value={selectedProject}
            disabled={projects === null}
            onChange={setSelectedProject}
            options={[
              { value: '', label: '全部项目' },
              ...(projects || []).map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
          <span style={{ fontSize: 13, color: 'var(--muted)' }}>
            {selectedProject ? '当前项目运行概况' : '全部可见资源'}
          </span>
        </div>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void loadDashboard()}>
          刷新数据
        </Button>
      </div>

      {failures.length > 0 && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 18, borderRadius: 12 }}
          title={`${failures.join('、')}数据加载失败，相关统计暂不可用，请刷新重试。`}
        />
      )}

      <div className="kpis">
        <button type="button" className="kpi clickable" disabled={!canReadServices} onClick={() => openServices()}>
          <span className="kpi-icon"><DeploymentUnitOutlined /></span>
          <div>
            <small>服务实例</small>
            <b>{canReadServices && summaryReady ? scopedInstances.length : '—'}<span>个</span></b>
            <em>{canReadServices && summaryReady ? `${running} 个运行中 · 当前快照` : '无服务查看权限'}</em>
          </div>
        </button>
        <button
          type="button"
          className="kpi kpi-blue clickable"
          onClick={() => c.go(c.hasPermission('projects.view') ? 'projects' : 'services')}
        >
          <span className="kpi-icon"><FolderOpenOutlined /></span>
          <div>
            <small>项目 / 环境</small>
            <b>
              {projects !== null ? scopedProjects.length : '—'}
              <span>/ {environments !== null && canReadServices ? scopedEnvironments.length : '—'}</span>
            </b>
            <em>按项目组织部署环境</em>
          </div>
        </button>
        <button
          type="button"
          className="kpi kpi-violet clickable"
          disabled={!canReadServices}
          onClick={() => c.go('serviceTypes')}
        >
          <span className="kpi-icon"><TagsOutlined /></span>
          <div>
            <small>服务类型</small>
            <b>{canReadServices && types !== null ? scopedTypes : '—'}<span>类</span></b>
            <em>全局类型或当前项目已使用类型</em>
          </div>
        </button>
        <button type="button" className="kpi kpi-amber clickable" disabled={!canReadHosts} onClick={() => c.go('hosts')}>
          <span className="kpi-icon"><CloudServerOutlined /></span>
          <div>
            <small>部署主机</small>
            <b>{hosts !== null ? scopedHosts.length : '—'}<span>台</span></b>
            <em>跨项目共享 · 去重统计</em>
          </div>
        </button>
      </div>

      <div className="ops-grid-2">
        <section className="surface">
          <div className="section-title">
            <h2>实例运行状态</h2>
            <span>容器状态 · 当前快照</span>
          </div>
          {summaryReady && canReadServices ? (
            <div className="status-ring-wrap">
              <div className="status-ring" style={{ background: ringBackground }} role="img" aria-label={`${scopedInstances.length} 个实例，${running} 个运行中`}>
                <div>
                  <strong>{running}</strong>
                  <span>运行中</span>
                </div>
              </div>
              <div className="status-legend">
                {counts.map((item) => (
                  <div key={item.key}>
                    <span><i style={{ background: item.color }} />{item.label}</span>
                    <b>{item.count}</b>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div style={{ padding: 36 }}>
              <Empty description={loading ? '正在加载状态' : canReadServices ? '状态数据不可用' : '无服务查看权限'} />
            </div>
          )}
        </section>

        <section className="surface">
          <div className="section-title">
            <h2>
              需要关注{' '}
              {summaryReady && canReadServices && attention.length > 0 && (
                <Tag color="error" style={{ marginLeft: 6 }}>{attention.length}</Tag>
              )}
            </h2>
            <span>错误 / 重启 / 未知</span>
          </div>
          {summaryReady && canReadServices && attention.length > 0 ? (
            <div>
              {attention.slice(0, 3).map((item) => (
                <button key={item.id} type="button" className="ops-list-item" onClick={() => openServices('', item)}>
                  <WarningOutlined style={{ color: '#d97706', fontSize: 16 }} />
                  <span className="ops-list-item-body">
                    <b>{item.name}</b>
                    <span title={attentionReason(item)}>{attentionReason(item)}</span>
                    <small>{instanceScope(item)}</small>
                  </span>
                  <ArrowRightOutlined style={{ color: 'var(--soft)', fontSize: 12 }} />
                </button>
              ))}
              {attention.length > 3 && (
                <div style={{ padding: '10px 20px', borderTop: '1px solid var(--line)', textAlign: 'center' }}>
                  <Button type="link" size="small" onClick={() => openServices()}>
                    查看服务列表中的其余 {attention.length - 3} 项
                  </Button>
                </div>
              )}
            </div>
          ) : summaryReady && !canReadServices ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--muted)' }}>
              <CheckCircleOutlined style={{ fontSize: 28, color: 'var(--accent)', marginBottom: 8 }} />
              <div style={{ fontWeight: 600, color: 'var(--ink)' }}>无服务查看权限</div>
              <div style={{ fontSize: 12.5, marginTop: 4 }}>请联系管理员申请服务查看权限</div>
            </div>
          ) : summaryReady ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--muted)' }}>
              <CheckCircleOutlined style={{ fontSize: 28, color: '#16a34a', marginBottom: 8 }} />
              <div style={{ fontWeight: 600, color: 'var(--ink)' }}>
                {scopedInstances.length ? '暂无需要关注的异常' : '当前范围暂无实例'}
              </div>
              <div style={{ fontSize: 12.5, marginTop: 4 }}>
                {scopedInstances.length ? '容器运行状态不等同于业务健康' : '部署实例后将在这里显示运行情况'}
              </div>
            </div>
          ) : (
            <div style={{ padding: 36 }}>
              <Empty description={loading ? '正在检查实例' : '无法检查实例状态'} />
            </div>
          )}
        </section>
      </div>

      <section className="dl-workspace">
        <div className="section-title">
          <h2>项目运行概览</h2>
          <span>项目 → 环境 → 服务实例</span>
        </div>
        {summaryReady ? (
          <div className="dl-table">
            <Table
              rowKey="id"
              dataSource={overview}
              pagination={false}
              scroll={{ x: 640 }}
              locale={{ emptyText: '暂无项目' }}
              onRow={(record) => ({ onClick: () => openProjectRow(record), style: { cursor: 'pointer' } })}
              columns={[
                {
                  title: '项目',
                  dataIndex: 'name',
                  render: (_: unknown, row) => (
                    <div>
                      <button
                        type="button"
                        className="dl-name-btn"
                        onClick={(e) => {
                          e.stopPropagation()
                          openProjectRow(row)
                        }}
                      >
                        {row.name}
                      </button>
                      <div style={{ fontSize: 12, color: 'var(--soft)' }}>{row.note || '业务服务项目'}</div>
                    </div>
                  ),
                },
                {
                  title: '环境',
                  width: 90,
                  render: (_: unknown, row) => (canReadServices ? row.environments : '—'),
                },
                {
                  title: '实例',
                  width: 90,
                  render: (_: unknown, row) => (canReadServices ? row.total : '—'),
                },
                {
                  title: '运行中',
                  width: 180,
                  render: (_: unknown, row) =>
                    canReadServices ? (
                      <div>
                        <div style={{ fontSize: 12, marginBottom: 4 }}>{row.running} / {row.total}</div>
                        <Progress percent={row.percentage} showInfo={false} size="small" strokeColor="#0d8a7c" />
                      </div>
                    ) : (
                      '—'
                    ),
                },
                {
                  title: '异常 / 未知',
                  width: 130,
                  render: (_: unknown, row) =>
                    canReadServices ? (
                      <span className={`dl-status ${row.attention ? 'danger' : ''}`}>
                        {row.attention ? `${row.attention} 项` : '无异常'}
                      </span>
                    ) : (
                      '—'
                    ),
                },
                {
                  title: '主机',
                  width: 90,
                  render: (_: unknown, row) => (hosts !== null ? row.hosts : '—'),
                },
              ]}
            />
          </div>
        ) : (
          <div style={{ padding: 36 }}>
            <Empty description={loading ? '正在加载项目' : '项目概览暂不可用'} />
          </div>
        )}
      </section>

      <div className="ops-grid-bottom">
        <section className="surface">
          <div className="section-title">
            <h2>最近实例事件</h2>
            <span>{sampledInstances ? `最近更新的 ${sampledInstances} 个实例` : '当前范围'}</span>
          </div>
          <Spin spinning={eventsLoading}>
            {recentEvents.length > 0 ? (
              <div>
                {recentEvents.map((event) => (
                  <button
                    key={`${event.instance_id}-${event.id}`}
                    type="button"
                    className="ops-list-item"
                    onClick={() => openServices('', event.instance)}
                  >
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        flex: 'none',
                        background: event.type.includes('failed') ? '#e11d48' : '#16a34a',
                      }}
                    />
                    <span className="ops-list-item-body">
                      <b>{eventLabels[event.type] || event.type}</b>
                      <span>{event.instance.name} · {instanceScope(event.instance)}</span>
                    </span>
                    <time style={{ fontSize: 12, color: 'var(--soft)', whiteSpace: 'nowrap' }}>
                      {eventTime(event.created_at)}
                    </time>
                  </button>
                ))}
              </div>
            ) : (
              <div style={{ padding: 32 }}>
                <Empty
                  description={
                    eventsLoading
                      ? '正在获取事件'
                      : !summaryReady
                        ? '实例数据不可用'
                        : !c.hasPermission('services.view')
                          ? '无事件查看权限'
                          : eventFailures
                            ? '事件获取失败'
                            : '当前范围暂无实例事件'
                  }
                />
              </div>
            )}
            {eventFailures > 0 && (
              <p style={{ padding: '0 20px 14px', fontSize: 12, color: '#d97706' }}>
                {eventFailures} 个实例事件获取失败，已显示其余结果。
              </p>
            )}
          </Spin>
        </section>

        <section className="surface">
          <div className="section-title">
            <h2>快捷入口</h2>
            <span>常用运维功能</span>
          </div>
          <div className="quick-links">
            {c.hasPermission('services.view') && (
              <button type="button" className="quick-link" onClick={() => openServices()}>
                <span><DeploymentUnitOutlined />{c.hasPermission('services.manage') ? '部署与管理实例' : '查看服务实例'}</span>
                <ArrowRightOutlined />
              </button>
            )}
            {c.hasPermission('hosts.view') && (
              <button type="button" className="quick-link" onClick={() => c.go('hosts')}>
                <span><CloudServerOutlined />查看主机连接</span>
                <ArrowRightOutlined />
              </button>
            )}
            {c.hasPermission('projects.view') && (
              <button type="button" className="quick-link" onClick={() => c.go('projects')}>
                <span><FolderOpenOutlined />查看项目</span>
                <ArrowRightOutlined />
              </button>
            )}
          </div>
        </section>
      </div>

      <footer className="ops-footer-note">
        <span>运行中表示容器状态；采集失败显示为未知。</span>
        <span>{lastUpdated ? `最近获取 ${lastUpdated}` : '等待首次加载'}</span>
      </footer>
    </Spin>
  )
})
