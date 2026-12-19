import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { observer } from 'mobx-react-lite'
import { Alert, App as AntApp, Button, Checkbox, Empty, Input, InputNumber, Modal, Progress, Select, Table, Tag } from 'antd'
import { PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons'
import type { OpsModel } from '../store/model'
import { ServiceParameterInputs } from './ServiceParameterInputs'
import { parameterOverrides } from '../utils/parameterOverrides'
import { projectApi, type Project } from '../api/projects'
import { environmentApi, type Environment } from '../api/environments'
import { serviceApi, type ServiceType } from '../api/services'
import { hostApi, type Host } from '../api/hosts'
import { instanceApi, type ServiceInstance } from '../api/instances'
import {
  rolloutApi,
  type ReleaseStrategy,
  type RolloutAction,
  type RolloutDetail,
  type RolloutJob,
  type StrategyTemplate,
} from '../api/rollouts'
import { getErrorMessage } from '../api/client'

interface RolloutTargetGroup {
  key: string
  name: string
  instances: ServiceInstance[]
}

const builtInStrategies = [
  { id: 'careful', name: '稳健策略', maxUnavailable: 1, maxParallel: 2, maxParallelPerGroup: 1 },
  { id: 'balanced', name: '标准策略', maxUnavailable: 1, maxParallel: 5, maxParallelPerGroup: 2 },
  { id: 'fast', name: '快速策略', maxUnavailable: 2, maxParallel: 10, maxParallelPerGroup: 5 },
] as const

const statusLabels: Record<string, string> = {
  running: '运行中',
  stopped: '已停止',
  error: '异常',
  unknown: '未知',
  not_deployed: '未部署',
  restarting: '重启中',
}

const taskStatusLabels: Record<string, string> = {
  queued: '排队中',
  running: '运行中',
  paused: '已暂停',
  succeeded: '成功',
  partial: '部分失败',
  failed: '失败',
  pending: '等待中',
  health_check: '健康检查',
}

export const RolloutsView = observer(function RolloutsView({ c }: { c: OpsModel }) {
  const { message, modal } = AntApp.useApp()
  const [projects, setProjects] = useState<Project[]>([])
  const [environments, setEnvironments] = useState<Environment[]>([])
  const [serviceTypes, setServiceTypes] = useState<ServiceType[]>([])
  const [hosts, setHosts] = useState<Host[]>([])
  const [instances, setInstances] = useState<ServiceInstance[]>([])
  const [templates, setTemplates] = useState<StrategyTemplate[]>([])
  const [rolloutHistory, setRolloutHistory] = useState<RolloutJob[]>([])

  const [loading, setLoading] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [loadError, setLoadError] = useState('')

  const [selectedProjectID, setSelectedProjectID] = useState(sessionStorage.getItem('ops_rollout_project_id') || '')
  const [selectedEnvironmentID, setSelectedEnvironmentID] = useState('')
  const [selectedTypeID, setSelectedTypeID] = useState('')
  const [keyword, setKeyword] = useState('')
  const [selectedIDs, setSelectedIDs] = useState<string[]>([])
  const [action, setAction] = useState<RolloutAction>('update_image')
  const [image, setImage] = useState('')
  const [selectedStrategyID, setSelectedStrategyID] = useState('balanced')
  const [paramValues, setParamValues] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)

  const [createOpen, setCreateOpen] = useState(false)
  const [detailOpen, setDetailOpen] = useState(false)
  const [rolloutDetail, setRolloutDetail] = useState<RolloutDetail | null>(null)
  const [pollError, setPollError] = useState('')

  const [templateOpen, setTemplateOpen] = useState(false)
  const [templateSaving, setTemplateSaving] = useState(false)
  const [templateForm, setTemplateForm] = useState<ReleaseStrategy>({
    name: '',
    maxUnavailable: 1,
    maxParallel: 5,
    maxParallelPerGroup: 2,
  })

  const [groupEditTarget, setGroupEditTarget] = useState<ServiceInstance | null>(null)
  const [groupEditValue, setGroupEditValue] = useState('')

  const canManage = c.hasPermission('services.rollout_create')
  const canManageTemplates = c.hasPermission('rollout_templates.manage') && canManage

  const rolloutStrategies = useMemo(
    () => [...builtInStrategies, ...templates.filter((t) => t.kind === 'release')],
    [templates],
  )
  const selectedStrategy = useMemo(
    () => rolloutStrategies.find((s) => s.id === selectedStrategyID) || builtInStrategies[1],
    [rolloutStrategies, selectedStrategyID],
  )

  const typesByID = useMemo(() => new Map(serviceTypes.map((t) => [t.id, t])), [serviceTypes])
  const hostsByID = useMemo(() => new Map(hosts.map((h) => [h.id, h])), [hosts])
  const projectEnvironments = useMemo(
    () => environments.filter((e) => e.project_id === selectedProjectID),
    [environments, selectedProjectID],
  )
  const projectInstances = useMemo(
    () => instances.filter((i) => i.project_id === selectedProjectID),
    [instances, selectedProjectID],
  )
  const projectTypes = useMemo(() => {
    const ids = new Set(
      projectInstances
        .filter((item) => !selectedEnvironmentID || item.environment_id === selectedEnvironmentID)
        .map((item) => item.service_type_id),
    )
    return serviceTypes.filter((t) => ids.has(t.id))
  }, [projectInstances, selectedEnvironmentID, serviceTypes])

  const rolloutParameterFields = useMemo(
    () => typesByID.get(selectedTypeID)?.parameter_fields?.filter((f) => f.kind !== 'fixed') || [],
    [typesByID, selectedTypeID],
  )

  const rolloutGroup = useCallback(
    (item: ServiceInstance) => {
      const type = typesByID.get(item.service_type_id)
      const host = hostsByID.get(item.host_id)
      const region = host?.region?.trim() || '未标注机房'
      const zone = host?.zone?.trim() || item.host_id
      const serviceGroup = item.rollout_group?.trim() || type?.name || '未知服务类型'
      const key = JSON.stringify([item.project_id, item.environment_id, item.service_type_id, region, zone, serviceGroup])
      const zoneName = host?.zone?.trim() || host?.name || item.host_id
      const typeName = type?.name || '未知服务类型'
      return { key, name: [region, zoneName, typeName, serviceGroup].join(' / ') }
    },
    [typesByID, hostsByID],
  )

  const filteredInstances = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    return projectInstances
      .filter((item) => {
        if (selectedEnvironmentID && item.environment_id !== selectedEnvironmentID) return false
        if (!selectedTypeID || item.service_type_id !== selectedTypeID) return false
        if (!q) return true
        const type = typesByID.get(item.service_type_id)
        const host = hostsByID.get(item.host_id)
        return [item.name, item.image, item.note, item.rollout_group, type?.name, host?.name, host?.region, host?.zone].some(
          (v) => v?.toLowerCase().includes(q),
        )
      })
      .sort((a, b) => rolloutGroup(a).name.localeCompare(rolloutGroup(b).name) || a.name.localeCompare(b.name))
  }, [projectInstances, selectedEnvironmentID, selectedTypeID, keyword, typesByID, hostsByID, rolloutGroup])

  const targetGroups = useMemo<RolloutTargetGroup[]>(() => {
    const grouped = new Map<string, RolloutTargetGroup>()
    for (const item of filteredInstances) {
      const g = rolloutGroup(item)
      let bucket = grouped.get(g.key)
      if (!bucket) {
        bucket = { key: g.key, name: g.name, instances: [] }
        grouped.set(g.key, bucket)
      }
      bucket.instances.push(item)
    }
    return [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [filteredInstances, rolloutGroup])

  const selectedSet = useMemo(() => new Set(selectedIDs), [selectedIDs])
  const selectedInstances = useMemo(() => instances.filter((i) => selectedSet.has(i.id)), [instances, selectedSet])

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const [pData, eData, tData, iData, hData] = await Promise.all([
        projectApi.list(),
        environmentApi.list(),
        serviceApi.list(),
        instanceApi.list(),
        c.hasPermission('hosts.view') ? hostApi.list().catch(() => []) : Promise.resolve([] as Host[]),
      ])
      setProjects(pData)
      setEnvironments(eData)
      setServiceTypes(tData)
      setInstances(iData)
      setHosts(hData)
      setSelectedProjectID((prev) => (pData.some((p) => p.id === prev) ? prev : pData[0]?.id || ''))
    } catch (error) {
      setLoadError(getErrorMessage(error, '读取服务数据失败'))
    } finally {
      setLoading(false)
    }
  }, [c])

  const refreshHistory = useCallback(
    async (silent = false) => {
      if (!silent) setHistoryLoading(true)
      try {
        setRolloutHistory(await rolloutApi.list(100))
      } catch (error) {
        if (!silent) message.error(getErrorMessage(error, '读取滚动发布历史失败'))
      } finally {
        setHistoryLoading(false)
      }
    },
    [message],
  )

  const loadTemplates = useCallback(async () => {
    try {
      setTemplates(await rolloutApi.listTemplates())
    } catch (error) {
      message.error(getErrorMessage(error, '读取策略模板失败'))
    }
  }, [message])

  const loadTask = useCallback(async (id: string) => {
    try {
      setRolloutDetail(await rolloutApi.detail(id))
      setPollError('')
    } catch (error) {
      setPollError(getErrorMessage(error, '读取任务详情失败'))
    }
  }, [])

  const stateRef = useRef({ rolloutHistory, detailOpen, rolloutDetail })
  stateRef.current = { rolloutHistory, detailOpen, rolloutDetail }

  useEffect(() => {
    void Promise.all([loadData(), refreshHistory(), loadTemplates()])
    const timer = window.setInterval(() => {
      const cur = stateRef.current
      if (cur.rolloutHistory.some((j) => ['queued', 'running'].includes(j.status))) void refreshHistory(true)
      if (cur.detailOpen && cur.rolloutDetail && ['queued', 'running'].includes(cur.rolloutDetail.job.status)) {
        void loadTask(cur.rolloutDetail.job.id)
      }
    }, 5000)
    return () => window.clearInterval(timer)
  }, [loadData, refreshHistory, loadTemplates, loadTask, c.refreshTick])

  const handleProjectChange = (id: string) => {
    sessionStorage.setItem('ops_rollout_project_id', id)
    setSelectedProjectID(id)
    setSelectedEnvironmentID('')
    setSelectedTypeID('')
    setSelectedIDs([])
    setParamValues({})
  }

  const toggleInstance = (id: string, checked: boolean) => {
    const next = new Set(selectedIDs)
    if (checked && !next.has(id) && next.size >= 10000) {
      message.warning('单个滚动发布任务最多选择 10000 个实例')
      return
    }
    if (checked) next.add(id)
    else next.delete(id)
    setSelectedIDs([...next])
  }

  const toggleGroup = (group: RolloutTargetGroup, checked: boolean) => {
    const next = new Set(selectedIDs)
    const pending = group.instances.filter((item) => (checked ? !next.has(item.id) : next.has(item.id))).length
    if (checked && next.size + pending > 10000) {
      message.warning('单个滚动发布任务最多选择 10000 个实例')
      return
    }
    for (const item of group.instances) {
      if (checked) next.add(item.id)
      else next.delete(item.id)
    }
    setSelectedIDs([...next])
  }

  const selectFiltered = () => {
    const next = new Set(selectedIDs)
    const added = filteredInstances.filter((item) => !next.has(item.id))
    if (next.size + added.length > 10000) {
      message.warning('单个滚动发布任务最多选择 10000 个实例')
      return
    }
    for (const item of added) next.add(item.id)
    setSelectedIDs([...next])
  }

  const saveInstanceGroup = async () => {
    if (!groupEditTarget) return
    const value = groupEditValue.trim()
    try {
      await instanceApi.update(groupEditTarget.id, {
        project_id: groupEditTarget.project_id,
        environment_id: groupEditTarget.environment_id,
        service_type_id: groupEditTarget.service_type_id,
        host_id: groupEditTarget.host_id,
        name: groupEditTarget.name,
        rollout_group: value,
        image: groupEditTarget.image,
        params: groupEditTarget.params || [],
        env_text: groupEditTarget.env_text || '',
        network: groupEditTarget.network || '',
        port_mapping: groupEditTarget.port_mapping || '',
        restart_policy: groupEditTarget.restart_policy || 'unless-stopped',
        note: groupEditTarget.note || '',
      })
      setInstances((prev) => prev.map((cur) => (cur.id === groupEditTarget.id ? { ...cur, rollout_group: value } : cur)))
      setGroupEditTarget(null)
      message.success('服组标签已保存')
    } catch (error) {
      message.error(getErrorMessage(error, '保存服组标签失败'))
    }
  }

  const saveTemplate = async () => {
    if (!canManageTemplates || templateSaving) return
    if (!templateForm.name.trim()) {
      message.warning('请填写模板名称')
      return
    }
    setTemplateSaving(true)
    try {
      const saved = await rolloutApi.createTemplate({ kind: 'release', ...templateForm, name: templateForm.name.trim() })
      setTemplates((prev) => [...prev, saved])
      setSelectedStrategyID(saved.id)
      setTemplateOpen(false)
      setTemplateForm({ name: '', maxUnavailable: 1, maxParallel: 5, maxParallelPerGroup: 2 })
      message.success('策略模板已保存')
    } catch (error) {
      message.error(getErrorMessage(error, '保存策略模板失败'))
    } finally {
      setTemplateSaving(false)
    }
  }

  const createRollout = () => {
    if (!canManage || submitting) return
    if (new Set(selectedInstances.map((i) => i.service_type_id)).size > 1) {
      message.warning('一个滚动发布任务只能选择同一服务类型')
      return
    }
    if (!selectedInstances.length) {
      message.warning('请先选择目标实例')
      return
    }
    const targetImage = action === 'update_image' ? image.trim() : undefined
    if (action === 'update_image' && !targetImage) {
      message.warning('请填写目标镜像')
      return
    }
    const values = parameterOverrides(rolloutParameterFields, paramValues)
    const hasOverrides = Object.keys(values).length > 0
    const strategy = selectedStrategy
    const projectLabel = projects.find((p) => p.id === selectedProjectID)?.name || ''

    modal.confirm({
      title: '确认创建滚动发布',
      content: `将为项目 ${projectLabel} 创建滚动${action === 'restart' ? '重启' : `镜像更新到 ${targetImage}`}任务，目标 ${selectedInstances.length} 个实例。${hasOverrides ? '填写的参数会应用到所有已选实例。' : ''}使用${strategy.name}：每组最多不可用 ${strategy.maxUnavailable} 台，全局并发 ${strategy.maxParallel} 台，每组并发 ${strategy.maxParallelPerGroup} 台。`,
      okText: '创建任务',
      cancelText: '取消',
      onOk: async () => {
        setSubmitting(true)
        try {
          await rolloutApi.create({
            instance_ids: selectedInstances.map((i) => i.id),
            action,
            ...(targetImage ? { image: targetImage } : {}),
            ...(hasOverrides ? { parameter_values: values } : {}),
            max_unavailable_per_group: strategy.maxUnavailable,
            max_parallel: strategy.maxParallel,
            max_parallel_per_group: strategy.maxParallelPerGroup,
          })
          setSelectedIDs([])
          setImage('')
          setParamValues({})
          setCreateOpen(false)
          message.success('滚动发布任务已创建，后台将持久化推进')
          await refreshHistory()
        } catch (error) {
          message.error(getErrorMessage(error, '创建滚动发布任务失败'))
        } finally {
          setSubmitting(false)
        }
      },
    })
  }

  const showTask = async (job: RolloutJob) => {
    setRolloutDetail(null)
    setDetailOpen(true)
    await loadTask(job.id)
  }

  const controlTask = async (act: 'pause' | 'resume' | 'retry') => {
    const job = rolloutDetail?.job
    if (!job) return
    try {
      if (act === 'pause') await rolloutApi.pause(job.id, '操作员暂停')
      else if (act === 'resume') await rolloutApi.resume(job.id)
      else await rolloutApi.retryFailed(job.id)
      await Promise.all([loadTask(job.id), refreshHistory()])
      message.success('任务操作已提交')
    } catch (error) {
      message.error(getErrorMessage(error, '任务操作失败'))
    }
  }

  const statusTagCls = (status: string) => {
    if (status === 'succeeded') return ''
    if (status === 'failed') return 'danger'
    if (status === 'paused' || status === 'partial') return 'warning'
    return 'info'
  }

  return (
    <>
      {loadError && <Alert type="error" showIcon title={loadError} style={{ marginBottom: 16, borderRadius: 12 }} />}

      <section className="dl-workspace">
        <div className="dl-toolbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2>任务列表</h2>
            <Tag>最近 100 个任务</Tag>
          </div>
          <div className="dl-filters">
            <Button icon={<ReloadOutlined />} loading={historyLoading || loading} onClick={() => void refreshHistory()}>
              刷新
            </Button>
            {canManage && (
              <Button type="primary" icon={<PlusOutlined />} onClick={() => { setParamValues({}); setCreateOpen(true) }}>
                创建任务
              </Button>
            )}
          </div>
        </div>

        <div className="dl-table">
          <Table
            rowKey="id"
            loading={historyLoading || loading}
            dataSource={rolloutHistory}
            pagination={false}
            scroll={{ x: 860 }}
            locale={{ emptyText: '暂无滚动发布任务' }}
            onRow={(row) => ({ onClick: () => void showTask(row), style: { cursor: 'pointer' } })}
            columns={[
              {
                title: '任务类型',
                render: (_: unknown, row) => <strong>{row.action === 'restart' ? '滚动重启' : '滚动更新镜像'}</strong>,
              },
              {
                title: '项目',
                render: (_: unknown, row) => projects.find((p) => p.id === row.project_id)?.name || row.project_id,
              },
              {
                title: '目标镜像',
                dataIndex: 'image',
                render: (val: string) => (val ? <span className="mono">{val}</span> : '—'),
              },
              {
                title: '状态',
                width: 115,
                render: (_: unknown, row) => (
                  <span className={`dl-status ${statusTagCls(row.status)}`}>{taskStatusLabels[row.status] || row.status}</span>
                ),
              },
              {
                title: '进度',
                width: 150,
                render: (_: unknown, row) => (
                  <div>
                    <div style={{ fontSize: 12 }}>{row.completed} / {row.total}</div>
                    <Progress
                      percent={row.total ? Math.round((row.completed / row.total) * 100) : 0}
                      showInfo={false}
                      size="small"
                      strokeColor="#0d8a7c"
                    />
                  </div>
                ),
              },
              { title: '操作人', dataIndex: 'operator', width: 110 },
              {
                title: '创建时间',
                width: 175,
                render: (_: unknown, row) => new Date(row.created_at).toLocaleString('zh-CN', { hour12: false }),
              },
              {
                title: '操作',
                width: 90,
                align: 'right',
                render: (_: unknown, row) => (
                  <Button
                    type="link"
                    onClick={(e) => {
                      e.stopPropagation()
                      void showTask(row)
                    }}
                  >
                    详情
                  </Button>
                ),
              },
            ]}
          />
        </div>
      </section>

      <Modal
        open={createOpen}
        title="创建滚动发布任务"
        width={900}
        destroyOnHidden
        onCancel={() => setCreateOpen(false)}
        footer={
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--muted)', fontSize: 13 }}>
              已选 <strong style={{ color: 'var(--ink)' }}>{selectedInstances.length}</strong> 台实例
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button onClick={() => setCreateOpen(false)}>取消</Button>
              <Button
                type="primary"
                loading={submitting}
                disabled={!canManage || !selectedInstances.length || (action === 'update_image' && !image.trim())}
                onClick={createRollout}
              >
                创建任务
              </Button>
            </div>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 8 }}>
          <section className="surface" style={{ padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div>
                <h3 style={{ fontSize: 14.5 }}>发布目标</h3>
                <div style={{ fontSize: 12, color: 'var(--soft)' }}>每次发布仅支持一种服务类型</div>
              </div>
              <Tag color="cyan">已选 {selectedInstances.length} 台</Tag>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
              <Select
                style={{ width: 180 }}
                placeholder="选择项目"
                value={selectedProjectID || undefined}
                onChange={handleProjectChange}
                options={projects.map((p) => ({ value: p.id, label: p.name }))}
              />
              <Select
                style={{ width: 150 }}
                allowClear
                placeholder="全部环境"
                value={selectedEnvironmentID || undefined}
                onChange={(v) => {
                  setSelectedEnvironmentID(v || '')
                  setSelectedTypeID('')
                  setSelectedIDs([])
                }}
                options={projectEnvironments.map((e) => ({ value: e.id, label: e.name }))}
              />
              <Select
                style={{ width: 170 }}
                allowClear
                placeholder="请选择服务类型"
                value={selectedTypeID || undefined}
                onChange={(v) => {
                  setSelectedTypeID(v || '')
                  setSelectedIDs([])
                  setParamValues({})
                }}
                options={projectTypes.map((t) => ({ value: t.id, label: t.name }))}
              />
              <Input
                style={{ flex: 1, minWidth: 180 }}
                allowClear
                prefix={<SearchOutlined />}
                placeholder="搜索实例、服组、主机或镜像"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
              <Button size="small" disabled={!filteredInstances.length} onClick={selectFiltered}>全选筛选结果</Button>
              <Button size="small" type="text" disabled={!selectedIDs.length} onClick={() => setSelectedIDs([])}>清除选择</Button>
            </div>
            <div style={{ maxHeight: 260, overflowY: 'auto' }}>
              {targetGroups.length ? (
                targetGroups.map((group) => {
                  const count = group.instances.filter((i) => selectedSet.has(i.id)).length
                  const all = count > 0 && count === group.instances.length
                  const ind = count > 0 && count < group.instances.length
                  return (
                    <div key={group.key} className="group-card">
                      <div className="group-card-head">
                        <Checkbox
                          checked={all}
                          indeterminate={ind}
                          disabled={!canManage}
                          onChange={(e) => toggleGroup(group, e.target.checked)}
                        >
                          <strong>{group.name}</strong>
                        </Checkbox>
                        <span style={{ fontSize: 12, color: 'var(--soft)' }}>{count}/{group.instances.length} 已选</span>
                      </div>
                      {group.instances.map((item) => (
                        <div key={item.id} className="group-row">
                          <Checkbox
                            checked={selectedSet.has(item.id)}
                            disabled={!canManage}
                            onChange={(e) => toggleInstance(item.id, e.target.checked)}
                          />
                          <div className="group-row-main">
                            <b>{item.name}</b>
                            <small>{typesByID.get(item.service_type_id)?.name || '未知类型'} · {hostsByID.get(item.host_id)?.name || item.host_id}</small>
                          </div>
                          <code>{item.image}</code>
                          <Tag color={item.status === 'running' ? 'green' : item.status === 'error' ? 'red' : 'default'}>
                            {statusLabels[item.status] || item.status}
                          </Tag>
                          {c.hasPermission('services.edit') && (
                            <Button
                              size="small"
                              type="link"
                              onClick={() => {
                                setGroupEditTarget(item)
                                setGroupEditValue(item.rollout_group || '')
                              }}
                            >
                              {item.rollout_group || '设置服组'}
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )
                })
              ) : (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={!selectedProjectID ? '请选择项目' : !selectedTypeID ? '请先选择服务类型' : '当前筛选条件下没有服务实例'}
                />
              )}
            </div>
          </section>

          <section className="surface" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <h3 style={{ fontSize: 14.5 }}>发布配置</h3>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Select
                style={{ width: 280 }}
                value={selectedStrategyID}
                onChange={setSelectedStrategyID}
                options={rolloutStrategies.map((s) => ({ value: s.id, label: s.name }))}
              />
              {canManageTemplates && (
                <Button icon={<PlusOutlined />} onClick={() => setTemplateOpen(true)}>新建模板</Button>
              )}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
              每组最多不可用 {selectedStrategy.maxUnavailable} 台 · 全局并发 {selectedStrategy.maxParallel} 台 · 每组并发 {selectedStrategy.maxParallelPerGroup} 台
            </div>
            <div className="gp-pair">
              <label className="gp-field">
                <span>操作</span>
                <Select
                  value={action}
                  onChange={setAction}
                  options={[
                    { value: 'restart', label: '滚动重启当前镜像' },
                    { value: 'update_image', label: '滚动更新镜像' },
                  ]}
                />
              </label>
              {action === 'update_image' && (
                <label className="gp-field">
                  <span>目标镜像 <span style={{ color: '#e11d48' }}>*</span></span>
                  <Input value={image} placeholder="例如 game:v1024-a1b2c3" onChange={(e) => setImage(e.target.value)} />
                </label>
              )}
            </div>
            {rolloutParameterFields.length > 0 && (
              <div>
                <div style={{ fontSize: 12.5, color: 'var(--muted)', marginBottom: 8 }}>
                  填写后应用到所有已选实例，留空沿用各实例的值。
                </div>
                <ServiceParameterInputs
                  fields={rolloutParameterFields}
                  values={paramValues}
                  optionalOverrides
                  onChange={(flag, val) => setParamValues((prev) => ({ ...prev, [flag]: val }))}
                />
              </div>
            )}
          </section>
        </div>
      </Modal>

      <Modal
        open={detailOpen}
        title="任务详情"
        width={800}
        footer={null}
        onCancel={() => setDetailOpen(false)}
      >
        {pollError && <Alert type="error" showIcon title={pollError} style={{ marginBottom: 12 }} />}
        {rolloutDetail ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h3 style={{ fontSize: 16 }}>
                  {rolloutDetail.job.action === 'restart' ? '滚动重启' : '滚动更新镜像'} · {taskStatusLabels[rolloutDetail.job.status] || rolloutDetail.job.status}
                </h3>
                <div style={{ fontSize: 12.5, color: 'var(--soft)' }}>
                  {rolloutDetail.job.operator} · {new Date(rolloutDetail.job.created_at).toLocaleString('zh-CN', { hour12: false })}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {['queued', 'running'].includes(rolloutDetail.job.status) && c.hasPermission('services.rollout_pause') && (
                  <Button size="small" onClick={() => void controlTask('pause')}>暂停</Button>
                )}
                {rolloutDetail.job.status === 'paused' && c.hasPermission('services.rollout_resume') && (
                  <Button size="small" type="primary" onClick={() => void controlTask('resume')}>续跑</Button>
                )}
                {rolloutDetail.job.failed > 0 && ['paused', 'partial', 'failed'].includes(rolloutDetail.job.status) && c.hasPermission('services.rollout_retry') && (
                  <Button size="small" danger onClick={() => void controlTask('retry')}>只重试失败项</Button>
                )}
              </div>
            </div>

            <div>
              <Progress
                percent={rolloutDetail.job.total ? Math.round((rolloutDetail.job.completed / rolloutDetail.job.total) * 100) : 0}
                status={rolloutDetail.job.status === 'failed' ? 'exception' : rolloutDetail.job.status === 'succeeded' ? 'success' : 'active'}
                strokeColor="#0d8a7c"
              />
              <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                {rolloutDetail.job.completed}/{rolloutDetail.job.total} · 成功 {rolloutDetail.job.succeeded} · 失败 {rolloutDetail.job.failed}
              </div>
            </div>

            {rolloutDetail.job.pause_reason && <Alert type="warning" showIcon title={rolloutDetail.job.pause_reason} />}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {rolloutDetail.job.groups.map((g) => (
                <Tag key={g.key}>{g.name} · 基线不可用 {g.initial_unavailable}/{g.max_unavailable}</Tag>
              ))}
            </div>

            <div className="group-card" style={{ maxHeight: 260, overflowY: 'auto' }}>
              {rolloutDetail.items.map((item) => (
                <div key={item.id} className="group-row" style={{ flexWrap: 'wrap' }}>
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background:
                        item.status === 'succeeded' ? '#16a34a' : item.status === 'failed' ? '#e11d48' : item.status === 'running' || item.status === 'health_check' ? '#0d8a7c' : '#94a3b8',
                    }}
                  />
                  <strong style={{ flex: 1 }}>{item.name}</strong>
                  <Tag>{taskStatusLabels[item.status] || item.status}</Tag>
                  {item.error && <div style={{ width: '100%', fontSize: 12, color: '#e11d48', paddingLeft: 18 }}>{item.error}</div>}
                </div>
              ))}
            </div>

            {rolloutDetail.events.length > 0 && (
              <details className="surface" style={{ padding: 12 }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--accent)', fontSize: 13 }}>
                  审计记录（{rolloutDetail.events.length}）
                </summary>
                <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                  {rolloutDetail.events.slice(-30).reverse().map((ev) => (
                    <div key={ev.id} style={{ display: 'grid', gridTemplateColumns: '145px 80px 1fr', gap: 8, color: 'var(--muted)' }}>
                      <span>{new Date(ev.created_at).toLocaleString('zh-CN', { hour12: false })}</span>
                      <strong style={{ color: 'var(--ink)' }}>{ev.operator}</strong>
                      <span>{ev.message}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        ) : (
          <Empty description="正在加载任务详情..." />
        )}
      </Modal>

      <Modal
        open={templateOpen}
        title="新建发布策略"
        width={460}
        confirmLoading={templateSaving}
        okText="保存模板"
        cancelText="取消"
        onCancel={() => setTemplateOpen(false)}
        onOk={() => void saveTemplate()}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 8 }}>
          <label className="gp-field">
            <span>模板名称 <span style={{ color: '#e11d48' }}>*</span></span>
            <Input maxLength={60} value={templateForm.name} onChange={(e) => setTemplateForm({ ...templateForm, name: e.target.value })} />
          </label>
          <label className="gp-field">
            <span>每组最大不可用数</span>
            <InputNumber min={1} max={1000} value={templateForm.maxUnavailable} onChange={(v) => setTemplateForm({ ...templateForm, maxUnavailable: v ?? 1 })} />
          </label>
          <label className="gp-field">
            <span>全局并发</span>
            <InputNumber min={1} max={50} value={templateForm.maxParallel} onChange={(v) => setTemplateForm({ ...templateForm, maxParallel: v ?? 5 })} />
          </label>
          <label className="gp-field">
            <span>每组并发</span>
            <InputNumber min={1} max={templateForm.maxParallel} value={templateForm.maxParallelPerGroup} onChange={(v) => setTemplateForm({ ...templateForm, maxParallelPerGroup: v ?? 2 })} />
          </label>
        </div>
      </Modal>

      <Modal
        open={!!groupEditTarget}
        title="设置服组标签"
        width={420}
        okText="保存"
        cancelText="取消"
        onCancel={() => setGroupEditTarget(null)}
        onOk={() => void saveInstanceGroup()}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 8 }}>
          <div style={{ fontSize: 13, color: 'var(--muted)' }}>输入用于分波的服组标签；留空时按服务类型分组。</div>
          <Input
            value={groupEditValue}
            placeholder="例如 shard-a、world-1"
            onChange={(e) => setGroupEditValue(e.target.value)}
          />
        </div>
      </Modal>
    </>
  )
})
