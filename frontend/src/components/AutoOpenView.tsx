import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { observer } from 'mobx-react-lite'
import dayjs, { type Dayjs } from 'dayjs'
import { Alert, App as AntApp, Button, DatePicker, Drawer, Input, InputNumber, Modal, Progress, Select, Table, Tag } from 'antd'
import { ClockCircleOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons'
import type { OpsModel } from '../store/model'
import { autoOpenApi, type AutoOpenPolicy, type AutoOpenSettings, type AutoOpenTemplate } from '../api/autoOpen'
import { environmentApi, type Environment } from '../api/environments'
import { projectApi, type Project } from '../api/projects'
import { getErrorMessage } from '../api/client'

type PolicyFilter = 'all' | 'enabled' | 'completed' | 'failed'

const filters: Array<{ key: PolicyFilter; label: string }> = [
  { key: 'all', label: '全部策略' },
  { key: 'enabled', label: '已启用' },
  { key: 'completed', label: '已完成' },
  { key: 'failed', label: '执行失败' },
]

function defaultSettings(): AutoOpenSettings {
  return {
    name: '',
    template_id: '',
    name_prefix: 'game-',
    first_server_id: 1,
    first_open_at: '',
    interval_days: 0,
    count: 1,
    first_host_port: 0,
  }
}

function formatTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', { hour12: false })
}

function policyStatus(policy: AutoOpenPolicy) {
  if (policy.running) return { label: '开服中', key: 'enabled' as const, cls: 'info' }
  if (policy.completed >= policy.count) return { label: '已完成', key: 'completed' as const, cls: '' }
  if (policy.enabled) return { label: '待执行', key: 'enabled' as const, cls: 'info' }
  if (policy.recent_runs[0]?.error) return { label: '执行失败', key: 'failed' as const, cls: 'danger' }
  return { label: '未启用', key: 'disabled' as const, cls: 'neutral' }
}

function serverRange(policy: AutoOpenPolicy) {
  const start = policy.name_prefix + policy.first_server_id
  return policy.count > 1 ? `${start} 至 ${policy.name_prefix}${policy.first_server_id + policy.count - 1}` : start
}

export const AutoOpenView = observer(function AutoOpenView({ c }: { c: OpsModel }) {
  const { message } = AntApp.useApp()
  const [policies, setPolicies] = useState<AutoOpenPolicy[]>([])
  const [templates, setTemplates] = useState<AutoOpenTemplate[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [environments, setEnvironments] = useState<Environment[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [keyword, setKeyword] = useState('')
  const [statusFilter, setStatusFilter] = useState<PolicyFilter>('all')

  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<AutoOpenPolicy | undefined>(undefined)
  const [form, setForm] = useState<AutoOpenSettings>(defaultSettings())
  const [firstOpenAt, setFirstOpenAt] = useState<Dayjs | null>(null)
  const [loadingTemplates, setLoadingTemplates] = useState(false)
  const [templateError, setTemplateError] = useState('')
  const [saving, setSaving] = useState(false)

  const [enableTarget, setEnableTarget] = useState<AutoOpenPolicy | undefined>(undefined)
  const [changingId, setChangingId] = useState('')
  const [recordsId, setRecordsId] = useState('')
  const readingRef = useRef(false)

  const canManage = c.hasPermission('services.auto_create')
  const selectedTemplate = useMemo(() => templates.find((t) => t.id === form.template_id), [templates, form.template_id])
  const recordsPolicy = useMemo(() => policies.find((p) => p.id === recordsId), [policies, recordsId])

  const projectName = useCallback((id: string) => projects.find((p) => p.id === id)?.name || id, [projects])
  const environmentName = useCallback((id: string) => environments.find((e) => e.id === id)?.name || id, [environments])

  const loadPolicies = useCallback(async () => {
    if (readingRef.current) return
    readingRef.current = true
    try {
      const list = await autoOpenApi.list()
      setPolicies(list || [])
      setLoadError('')
    } catch (error) {
      setLoadError(getErrorMessage(error, '读取自动开服策略失败'))
    } finally {
      setLoading(false)
      readingRef.current = false
    }
  }, [])

  useEffect(() => {
    void loadPolicies()
    void projectApi.list().then(setProjects).catch(() => undefined)
    void environmentApi.list().then(setEnvironments).catch(() => undefined)
    const timer = window.setInterval(() => void loadPolicies(), 5000)
    return () => window.clearInterval(timer)
  }, [loadPolicies, c.refreshTick])

  const visiblePolicies = useMemo(() => {
    const term = keyword.trim().toLowerCase()
    return policies
      .map((policy) => ({ ...policy, state: policyStatus(policy) }))
      .filter((policy) => {
        if (statusFilter !== 'all' && policy.state.key !== statusFilter) return false
        if (!term) return true
        return [
          policy.name,
          policy.template_name,
          projectName(policy.project_id),
          environmentName(policy.environment_id),
          serverRange(policy),
        ].some((v) => v.toLowerCase().includes(term))
      })
  }, [policies, statusFilter, keyword, projectName, environmentName])

  const openEditor = async (policy?: AutoOpenPolicy) => {
    setEditing(policy)
    if (policy) {
      setForm({
        name: policy.name,
        template_id: policy.template_id,
        name_prefix: policy.name_prefix,
        first_server_id: policy.first_server_id,
        first_open_at: policy.first_open_at,
        interval_days: policy.interval_days,
        count: policy.count,
        first_host_port: policy.first_host_port,
      })
      setFirstOpenAt(policy.first_open_at ? dayjs(policy.first_open_at) : null)
    } else {
      setForm(defaultSettings())
      setFirstOpenAt(null)
    }
    setEditorOpen(true)
    setLoadingTemplates(true)
    setTemplateError('')
    try {
      setTemplates((await autoOpenApi.templates()) || [])
    } catch (error) {
      setTemplateError(getErrorMessage(error, '读取 Game 模板失败'))
    } finally {
      setLoadingTemplates(false)
    }
  }

  const savePolicy = async () => {
    if (saving || !firstOpenAt) return
    setSaving(true)
    try {
      await autoOpenApi.save(
        {
          ...form,
          first_open_at: firstOpenAt.toDate().toISOString(),
          count: form.interval_days ? form.count : 1,
          first_host_port: form.first_host_port || 0,
        },
        editing,
      )
      setEditorOpen(false)
      message.success('策略已保存')
      await loadPolicies()
    } catch (error) {
      message.error(getErrorMessage(error, '保存策略失败'))
    } finally {
      setSaving(false)
    }
  }

  const updateEnabled = async (policy: AutoOpenPolicy, enabled: boolean) => {
    if (changingId) return
    setChangingId(policy.id)
    try {
      const updated = await autoOpenApi.setEnabled(policy, enabled)
      setPolicies((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
      if (enabled) setEnableTarget(undefined)
      message.success(enabled ? '策略已启用' : '策略已停用')
    } catch (error) {
      message.error(getErrorMessage(error, '更新策略状态失败'))
    } finally {
      setChangingId('')
      await loadPolicies()
    }
  }

  const handleToggleEnabled = (policy: AutoOpenPolicy) => {
    if (policy.enabled) {
      void updateEnabled(policy, false)
    } else {
      setEnableTarget(policy)
    }
  }

  return (
    <>
      {loadError && <Alert type="error" showIcon title={loadError} style={{ marginBottom: 16, borderRadius: 12 }} />}

      <section className="dl-workspace">
        <div className="dl-toolbar">
          <div className="dl-views">
            {filters.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={statusFilter === f.key}
                onClick={() => setStatusFilter(f.key)}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="dl-filters">
            <Input
              className="search"
              allowClear
              prefix={<SearchOutlined />}
              placeholder="搜索策略、模板或环境"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
            {canManage && (
              <Button type="primary" icon={<PlusOutlined />} onClick={() => void openEditor()}>
                新建策略
              </Button>
            )}
          </div>
        </div>

        <div className="dl-table">
          <Table
            rowKey="id"
            loading={loading}
            dataSource={visiblePolicies}
            pagination={false}
            scroll={{ x: 920 }}
            locale={{ emptyText: policies.length ? '没有匹配的策略' : '暂无开服策略' }}
            columns={[
              {
                title: '策略 / 环境',
                render: (_: unknown, row) => (
                  <div>
                    <div style={{ fontWeight: 600 }}>{row.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--soft)' }}>
                      {projectName(row.project_id)} / {environmentName(row.environment_id)}
                    </div>
                  </div>
                ),
              },
              {
                title: 'Game 模板',
                render: (_: unknown, row) => <Tag className="mono">{row.template_name}</Tag>,
              },
              {
                title: '执行计划',
                render: (_: unknown, row) => (
                  <div>
                    <div>{row.interval_days ? `每隔 ${row.interval_days} 天` : '单次开服'}</div>
                    <div style={{ fontSize: 12, color: 'var(--soft)' }}>{serverRange(row)}</div>
                  </div>
                ),
              },
              {
                title: '下次开服',
                width: 175,
                render: (_: unknown, row) => (row.completed < row.count ? formatTime(row.next_open_at) : '—'),
              },
              {
                title: '状态 / 进度',
                width: 190,
                render: (_: unknown, row) => (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span className={`dl-status ${row.state.cls}`}>{row.state.label}</span>
                    <div style={{ width: 64 }}>
                      <Progress
                        percent={row.count ? Math.round((row.completed / row.count) * 100) : 0}
                        showInfo={false}
                        size="small"
                        strokeColor="#0d8a7c"
                      />
                    </div>
                    <span style={{ fontSize: 12, color: 'var(--muted)' }}>{row.completed}/{row.count}</span>
                  </div>
                ),
              },
              {
                title: '操作',
                width: 180,
                align: 'right',
                render: (_: unknown, row) => (
                  <div className="dl-actions">
                    {c.hasPermission('services.auto_edit') && !row.enabled && !row.running && !row.recent_runs.length && (
                      <Button type="link" onClick={() => void openEditor(row)}>编辑</Button>
                    )}
                    {c.hasPermission(row.enabled ? 'services.auto_disable' : 'services.auto_enable') && row.completed < row.count && (
                      <Button
                        type="link"
                        disabled={row.running}
                        loading={changingId === row.id}
                        onClick={() => handleToggleEnabled(row)}
                      >
                        {row.enabled ? '停用' : row.recent_runs[0]?.error ? '重试' : '启用'}
                      </Button>
                    )}
                    <Button type="link" onClick={() => setRecordsId(row.id)}>记录</Button>
                  </div>
                ),
              },
            ]}
          />
        </div>
      </section>

      <Drawer
        open={editorOpen}
        width={560}
        rootClassName="gp-drawer"
        maskClosable={false}
        closable={!saving}
        onClose={() => !saving && setEditorOpen(false)}
        title={
          <div className="gp-heading">
            <span className="gp-icon"><ClockCircleOutlined /></span>
            <div>
              <span>自动开服策略</span>
              <h2>{editing ? '编辑开服策略' : '新建开服策略'}</h2>
            </div>
          </div>
        }
      >
        <div className="gp-sheet">
          <div className="gp-scroll">
            <div className="gp-group">
              <div className="gp-group-title"><h3>基本设置</h3></div>
              <label className="gp-field">
                <span>策略名称 <span style={{ color: '#e11d48' }}>*</span></span>
                <Input
                  maxLength={60}
                  disabled={saving}
                  value={form.name}
                  placeholder="例如 周末新服"
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>
              <label className="gp-field">
                <span>Game 模板 <span style={{ color: '#e11d48' }}>*</span></span>
                <Select
                  showSearch
                  disabled={saving}
                  loading={loadingTemplates}
                  value={form.template_id || undefined}
                  placeholder="选择现有 Game 实例"
                  onChange={(template_id) => setForm({ ...form, template_id })}
                  options={templates.map((t) => ({
                    value: t.id,
                    label: [projectName(t.project_id), environmentName(t.environment_id), t.name].join(' / '),
                  }))}
                />
                {templateError ? (
                  <small style={{ color: '#e11d48' }}>{templateError}</small>
                ) : selectedTemplate ? (
                  <small>开服时读取模板当前的镜像、主机、网络和配置。</small>
                ) : null}
              </label>
            </div>

            <div className="gp-group">
              <div className="gp-group-title"><h3>时间计划</h3></div>
              <label className="gp-field">
                <span>首服开服时间 <span style={{ color: '#e11d48' }}>*</span></span>
                <DatePicker
                  showTime
                  disabled={saving}
                  value={firstOpenAt}
                  placeholder="选择日期和时间"
                  onChange={(val) => setFirstOpenAt(val)}
                />
                <small>使用当前浏览器时区。</small>
              </label>
              <div className="gp-pair">
                <label className="gp-field">
                  <span>开服间隔（天）</span>
                  <InputNumber
                    min={0}
                    max={365}
                    precision={0}
                    disabled={saving}
                    value={form.interval_days}
                    onChange={(v) => setForm({ ...form, interval_days: v ?? 0 })}
                  />
                  <small>填 0 时只开一次。</small>
                </label>
                {form.interval_days > 0 && (
                  <label className="gp-field">
                    <span>开服数量 <span style={{ color: '#e11d48' }}>*</span></span>
                    <InputNumber
                      min={1}
                      max={1000}
                      precision={0}
                      disabled={saving}
                      value={form.count}
                      onChange={(v) => setForm({ ...form, count: v ?? 1 })}
                    />
                  </label>
                )}
              </div>
            </div>

            <div className="gp-group">
              <div className="gp-group-title"><h3>区服配置</h3></div>
              <div className="gp-pair">
                <label className="gp-field">
                  <span>实例名称前缀 <span style={{ color: '#e11d48' }}>*</span></span>
                  <Input
                    maxLength={53}
                    disabled={saving}
                    value={form.name_prefix}
                    placeholder="game-"
                    onChange={(e) => setForm({ ...form, name_prefix: e.target.value })}
                  />
                  {form.name_prefix && form.first_server_id > 0 && (
                    <small>首个实例为 {form.name_prefix}{form.first_server_id}</small>
                  )}
                </label>
                <label className="gp-field">
                  <span>起始区服编号 <span style={{ color: '#e11d48' }}>*</span></span>
                  <InputNumber
                    min={1}
                    max={65535}
                    precision={0}
                    disabled={saving}
                    value={form.first_server_id}
                    onChange={(v) => setForm({ ...form, first_server_id: v ?? 1 })}
                  />
                  <small>每成功开服一次，编号加一。</small>
                </label>
              </div>
              <label className="gp-field">
                <span>主机起始端口</span>
                <InputNumber
                  min={0}
                  max={65535}
                  precision={0}
                  disabled={saving}
                  value={form.first_host_port}
                  onChange={(v) => setForm({ ...form, first_host_port: v ?? 0 })}
                />
                <small>填 0 时不发布主机端口。填写后，每新开一服端口加一。</small>
              </label>
            </div>

            {selectedTemplate && (
              <div className="gp-group">
                <div className="gp-group-title"><h3>Game 启动参数预览</h3></div>
                <div className="gp-caption">区服参数按策略生成，连接配置继承自所选模板。</div>
                <dl className="gp-data">
                  <dt className="mono">--server-id</dt>
                  <dd>{form.first_server_id || '待填写'}（首服编号）</dd>
                  <dt className="mono">--grpc-host</dt>
                  <dd>{form.name_prefix && form.first_server_id ? `${form.name_prefix}${form.first_server_id}` : '待填写'}</dd>
                  <dt className="mono">--server-open-ts</dt>
                  <dd>{firstOpenAt ? Math.floor(firstOpenAt.valueOf() / 1000) : '待选择开服时间'}</dd>
                  {selectedTemplate.parameters.map((param) => (
                    <div key={param.flag} style={{ display: 'contents' }}>
                      <dt className="mono">{param.flag}</dt>
                      <dd style={{ color: param.display_value ? 'var(--ink)' : 'var(--soft)' }}>
                        {param.display_value || (param.configured ? '已配置，值已隐藏' : '模板未配置')}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </div>

          <div className="sheetEnd">
            {!editing && <span style={{ marginRight: 'auto', fontSize: 12, color: 'var(--soft)' }}>保存后可在列表中启用</span>}
            <Button disabled={saving} onClick={() => setEditorOpen(false)}>取消</Button>
            <Button
              type="primary"
              loading={saving}
              disabled={!form.name.trim() || !form.template_id || !firstOpenAt}
              onClick={() => void savePolicy()}
            >
              保存策略
            </Button>
          </div>
        </div>
      </Drawer>

      <Drawer
        open={!!enableTarget}
        width={460}
        rootClassName="gp-drawer"
        maskClosable={false}
        closable={!changingId}
        onClose={() => !changingId && setEnableTarget(undefined)}
        title={
          <div className="gp-heading">
            <span className="gp-icon"><ClockCircleOutlined /></span>
            <div>
              <span>自动开服确认</span>
              <h2>启用自动开服</h2>
            </div>
          </div>
        }
      >
        {enableTarget && (
          <div className="gp-sheet">
            <div className="gp-scroll">
              <div className="gp-group">
                <div className="gp-note" style={{ flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>下一次开服</span>
                  <strong style={{ fontSize: 18, color: 'var(--ink)' }}>
                    {enableTarget.name_prefix}{enableTarget.first_server_id + enableTarget.completed}
                  </strong>
                  <span style={{ fontSize: 13 }}>{formatTime(enableTarget.next_open_at)}</span>
                </div>
                {Date.parse(enableTarget.next_open_at) <= Date.now() && (
                  <Alert type="warning" showIcon title="计划时间已过，启用后会立即执行。" />
                )}
                <dl className="gp-data">
                  <dt>策略</dt><dd>{enableTarget.name}</dd>
                  <dt>部署范围</dt><dd>{projectName(enableTarget.project_id)} / {environmentName(enableTarget.environment_id)}</dd>
                  <dt>Game 模板</dt><dd className="mono">{enableTarget.template_name}</dd>
                  <dt>开服间隔</dt><dd>{enableTarget.interval_days ? `每隔 ${enableTarget.interval_days} 天` : '单次'}</dd>
                  <dt>剩余区服</dt><dd>{enableTarget.count - enableTarget.completed} 服</dd>
                </dl>
              </div>
            </div>
            <div className="sheetEnd">
              <Button disabled={!!changingId} onClick={() => setEnableTarget(undefined)}>取消</Button>
              <Button type="primary" loading={!!changingId} onClick={() => void updateEnabled(enableTarget, true)}>
                启用策略
              </Button>
            </div>
          </div>
        )}
      </Drawer>

      <Modal
        open={!!recordsId}
        title={recordsPolicy ? `${recordsPolicy.name} · 开服记录` : '开服记录'}
        width={760}
        footer={null}
        onCancel={() => setRecordsId('')}
      >
        <Table
          rowKey={(r) => `${r.server_id}-${r.open_at}`}
          dataSource={recordsPolicy?.recent_runs || []}
          pagination={false}
          scroll={{ y: 400 }}
          locale={{ emptyText: '暂无开服记录' }}
          columns={[
            { title: '区服', dataIndex: 'instance_name', width: 120 },
            { title: '计划时间', render: (_: unknown, r) => formatTime(r.open_at) },
            { title: '完成时间', render: (_: unknown, r) => formatTime(r.finished_at) },
            {
              title: '结果',
              render: (_: unknown, r) => (
                <div>
                  <Tag color={r.error ? 'error' : 'success'}>{r.error ? '失败' : '已部署'}</Tag>
                  {r.error && <div style={{ fontSize: 12, color: '#e11d48', marginTop: 4 }}>{r.error}</div>}
                </div>
              ),
            },
          ]}
        />
      </Modal>
    </>
  )
})
