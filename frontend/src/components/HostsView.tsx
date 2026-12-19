import { useCallback, useEffect, useMemo, useState } from 'react'
import { observer } from 'mobx-react-lite'
import { App as AntApp, Button, Drawer, Input, Modal, Select, Spin, Table, Tag } from 'antd'
import {
  ApiOutlined,
  CloudServerOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import type { OpsModel } from '../store/model'
import { hostApi, type Host, type HostForm } from '../api/hosts'
import { projectApi, type Project } from '../api/projects'
import { getErrorMessage } from '../api/client'

const emptyHostForm: HostForm = {
  project_ids: [],
  name: '',
  region: '',
  zone: '',
  internal_ip: '',
  external_ip: '',
  docker_host: 'tcp://',
  tls_ca: '',
  tls_cert: '',
  tls_key: '',
  note: '',
}

export const HostsView = observer(function HostsView({ c }: { c: OpsModel }) {
  const { message, modal } = AntApp.useApp()
  const [hosts, setHosts] = useState<Host[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [testStates, setTestStates] = useState<Record<string, 'testing' | 'success' | 'error'>>({})

  const [activeHost, setActiveHost] = useState<Host | null>(null)
  const [detailEditing, setDetailEditing] = useState(false)
  const [detailSaving, setDetailSaving] = useState(false)
  const [detailConfigLoading, setDetailConfigLoading] = useState(false)
  const [detailTestLoading, setDetailTestLoading] = useState(false)
  const [detailTestState, setDetailTestState] = useState<'idle' | 'testing' | 'success' | 'error'>('idle')
  const [testedSignature, setTestedSignature] = useState('')
  const [form, setForm] = useState<HostForm>(emptyHostForm)

  const connectionSignature = useMemo(
    () => JSON.stringify([form.docker_host, form.tls_ca, form.tls_cert, form.tls_key]),
    [form.docker_host, form.tls_ca, form.tls_cert, form.tls_key],
  )
  const connectionTestPassed = detailTestState === 'success' && testedSignature === connectionSignature

  const updateForm = (patch: Partial<HostForm>) => {
    setForm((prev) => ({ ...prev, ...patch }))
    if (
      detailEditing &&
      ('docker_host' in patch || 'tls_ca' in patch || 'tls_cert' in patch || 'tls_key' in patch)
    ) {
      setTestedSignature('')
      setDetailTestState((prev) => (prev === 'testing' ? prev : 'idle'))
    }
  }

  const loadHosts = useCallback(async () => {
    setLoading(true)
    try {
      const [availableHosts, availableProjects] = await Promise.all([hostApi.list(), projectApi.list()])
      setHosts(availableHosts)
      setProjects(availableProjects)
      return availableHosts
    } catch {
      message.error('主机列表加载失败')
      return null
    } finally {
      setLoading(false)
    }
  }, [message])

  useEffect(() => {
    void loadHosts()
  }, [loadHosts, c.refreshTick])

  const hostProjectNames = (host: Host) => {
    const ids = [...new Set([...(host.project_ids || []), host.project_id].filter(Boolean))]
    const names = ids.map((id) => projects.find((p) => p.id === id)?.name).filter(Boolean)
    return names.length ? names.join('、') : ids.length ? '所属项目' : '未绑定项目'
  }

  const testHost = async (host: Host) => {
    setTestStates((prev) => ({ ...prev, [host.id]: 'testing' }))
    try {
      await hostApi.test(host.id)
      setTestStates((prev) => ({ ...prev, [host.id]: 'success' }))
    } catch {
      setTestStates((prev) => ({ ...prev, [host.id]: 'error' }))
    }
  }

  const openCreate = () => {
    setForm(emptyHostForm)
    setCreateOpen(true)
  }

  const createHost = async () => {
    if (!form.name.trim()) {
      message.warning('请输入主机名称')
      return
    }
    if (c.user?.role !== 'admin' && !form.project_ids?.length) {
      message.warning('普通用户添加主机时必须选择授权项目')
      return
    }
    setSubmitting(true)
    try {
      await hostApi.create({
        project_ids: form.project_ids,
        name: form.name.trim(),
        region: form.region?.trim(),
        zone: form.zone?.trim(),
        internal_ip: form.internal_ip.trim(),
        external_ip: form.external_ip.trim(),
        docker_host: form.docker_host.trim(),
        tls_ca: form.tls_ca.trim(),
        tls_cert: form.tls_cert.trim(),
        tls_key: form.tls_key.trim(),
        note: form.note.trim(),
      })
      message.success('主机已添加')
      setCreateOpen(false)
      await loadHosts()
    } catch (error) {
      message.error(getErrorMessage(error, '主机添加失败'))
    } finally {
      setSubmitting(false)
    }
  }

  const beginEdit = async (host: Host) => {
    setForm({
      project_ids: [],
      name: host.name,
      region: host.region || '',
      zone: host.zone || '',
      internal_ip: host.internal_ip,
      external_ip: host.external_ip,
      docker_host: host.docker_host,
      tls_ca: '',
      tls_cert: '',
      tls_key: '',
      note: host.note,
    })
    setTestedSignature('')
    setDetailTestState('idle')
    setDetailEditing(true)
    setDetailConfigLoading(true)
    try {
      const cfg = await hostApi.configuration(host.id)
      setForm((prev) => ({
        ...prev,
        tls_ca: cfg.tls_ca || '',
        tls_cert: cfg.tls_cert || '',
        tls_key: cfg.tls_key || '',
      }))
    } catch (error) {
      setDetailEditing(false)
      message.error(getErrorMessage(error, '主机证书配置加载失败'))
    } finally {
      setDetailConfigLoading(false)
    }
  }

  const testDraftConnection = async () => {
    if (!activeHost) return
    const sig = connectionSignature
    setDetailTestLoading(true)
    setDetailTestState('testing')
    try {
      await hostApi.testConfiguration(activeHost.id, { ...form, project_ids: undefined })
      setTestedSignature(sig)
      setDetailTestState('success')
      message.success('新连接配置验证通过，可以保存')
    } catch (error) {
      setTestedSignature('')
      setDetailTestState('error')
      message.error(getErrorMessage(error, '连接验证失败，请检查地址和 TLS 证书'))
    } finally {
      setDetailTestLoading(false)
    }
  }

  const saveEdit = async () => {
    if (!activeHost) return
    if (!form.name.trim()) {
      message.warning('请输入主机名称')
      return
    }
    if (!connectionTestPassed) {
      message.warning('请先测试当前 Docker 地址和 TLS 证书，验证成功后再保存')
      return
    }
    setDetailSaving(true)
    try {
      await hostApi.update(activeHost.id, {
        ...form,
        project_ids: undefined,
        name: form.name.trim(),
        region: form.region?.trim(),
        zone: form.zone?.trim(),
        internal_ip: form.internal_ip.trim(),
        external_ip: form.external_ip.trim(),
        docker_host: form.docker_host.trim(),
        tls_ca: form.tls_ca.trim(),
        tls_cert: form.tls_cert.trim(),
        tls_key: form.tls_key.trim(),
        note: form.note.trim(),
      })
      message.success('主机信息已更新')
      setDetailEditing(false)
      const latest = await loadHosts()
      const updated = latest?.find((h) => h.id === activeHost.id)
      if (updated) setActiveHost(updated)
    } catch (error) {
      message.error(getErrorMessage(error, '主机更新失败'))
    } finally {
      setDetailSaving(false)
    }
  }

  const removeHost = (host: Host) => {
    modal.confirm({
      title: '删除确认',
      content: `确定删除主机「${host.name}」吗？删除前请确认该主机上没有正在使用的服务。`,
      okText: '删除',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await hostApi.remove(host.id)
          setTestStates((prev) => {
            const next = { ...prev }
            delete next[host.id]
            return next
          })
          message.success('主机已删除')
          if (activeHost?.id === host.id) setActiveHost(null)
          await loadHosts()
        } catch (error) {
          message.error(getErrorMessage(error, '主机删除失败'))
        }
      },
    })
  }

  const renderTestStatus = (hostId: string) => {
    const st = testStates[hostId]
    if (st === 'testing') return <span className="dl-status info">检测中</span>
    if (st === 'success') return <span className="dl-status">连接正常</span>
    if (st === 'error') return <span className="dl-status danger">连接失败</span>
    return <span className="dl-status neutral">未检测</span>
  }

  const filtered = hosts.filter((h) => {
    const q = keyword.trim().toLowerCase()
    return (
      !q ||
      [h.name, h.docker_host, h.internal_ip, h.external_ip, h.region, h.zone, h.note].some((v) =>
        (v || '').toLowerCase().includes(q),
      )
    )
  })

  return (
    <>
      <section className="dl-workspace">
        <div className="dl-toolbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2>主机列表</h2>
            <Tag>{filtered.length} 台主机</Tag>
          </div>
          <div className="dl-filters">
            <Input
              className="search"
              allowClear
              prefix={<SearchOutlined />}
              placeholder="搜索主机名、IP 或地址"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
            {c.hasPermission('hosts.create') && (
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
                添加主机
              </Button>
            )}
          </div>
        </div>

        <div className="dl-table">
          <Table
            rowKey="id"
            loading={loading}
            dataSource={filtered}
            pagination={false}
            scroll={{ x: 860 }}
            locale={{ emptyText: '暂无主机，请先添加主机' }}
            columns={[
              {
                title: '主机名称',
                dataIndex: 'name',
                render: (_: unknown, row) => (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span className="kpi-icon" style={{ width: 34, height: 34, fontSize: 15, borderRadius: 9 }}>
                      <CloudServerOutlined />
                    </span>
                    <div>
                      <button
                        type="button"
                        className="dl-name-btn"
                        onClick={() => {
                          setActiveHost(row)
                          setDetailEditing(false)
                        }}
                      >
                        {row.name}
                      </button>
                      <div className="mono" style={{ fontSize: 11.5, color: 'var(--soft)' }}>{row.docker_host}</div>
                    </div>
                  </div>
                ),
              },
              {
                title: 'IP 地址',
                width: 190,
                render: (_: unknown, row) => (
                  <div style={{ fontSize: 12.5 }}>
                    {row.internal_ip && <div>内网：{row.internal_ip}</div>}
                    {row.external_ip && <div style={{ color: 'var(--muted)' }}>外网：{row.external_ip}</div>}
                    {!row.internal_ip && !row.external_ip && <span style={{ color: 'var(--soft)' }}>—</span>}
                  </div>
                ),
              },
              {
                title: '所属项目',
                width: 180,
                render: (_: unknown, row) => <Tag>{hostProjectNames(row)}</Tag>,
              },
              {
                title: '连接状态',
                width: 120,
                render: (_: unknown, row) => renderTestStatus(row.id),
              },
              {
                title: '操作',
                width: 220,
                align: 'right',
                render: (_: unknown, row) => (
                  <div className="dl-actions">
                    {c.hasPermission('hosts.test') && (
                      <Button
                        type="link"
                        icon={<ApiOutlined />}
                        loading={testStates[row.id] === 'testing'}
                        onClick={() => void testHost(row)}
                      >
                        测试连接
                      </Button>
                    )}
                    <Button
                      type="link"
                      onClick={() => {
                        setActiveHost(row)
                        setDetailEditing(false)
                      }}
                    >
                      详情
                    </Button>
                    {c.hasPermission('hosts.delete') && (
                      <Button type="link" danger icon={<DeleteOutlined />} onClick={() => removeHost(row)}>
                        删除
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>
      </section>

      <Modal
        open={createOpen}
        title="添加主机"
        width={680}
        confirmLoading={submitting}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
        onCancel={() => setCreateOpen(false)}
        onOk={() => void createHost()}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 8 }}>
          <div className="gp-pair">
            <label className="gp-field">
              <span>名称 <span style={{ color: '#e11d48' }}>*</span></span>
              <Input value={form.name} placeholder="例如 workstation 或 game-1" onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label className="gp-field">
              <span>Docker Host <span style={{ color: '#e11d48' }}>*</span></span>
              <Input value={form.docker_host} placeholder="tcp://192.168.1.100:2376" onChange={(e) => setForm({ ...form, docker_host: e.target.value })} />
            </label>
          </div>
          <div className="gp-pair">
            <label className="gp-field">
              <span>机房 / 地域</span>
              <Input value={form.region} placeholder="例如 华东一区" onChange={(e) => setForm({ ...form, region: e.target.value })} />
            </label>
            <label className="gp-field">
              <span>可用区</span>
              <Input value={form.zone} placeholder="例如 zone-a" onChange={(e) => setForm({ ...form, zone: e.target.value })} />
            </label>
          </div>
          <div className="gp-pair">
            <label className="gp-field">
              <span>内网 IP</span>
              <Input value={form.internal_ip} placeholder="例如 10.0.0.12" onChange={(e) => setForm({ ...form, internal_ip: e.target.value })} />
            </label>
            <label className="gp-field">
              <span>外网 IP</span>
              <Input value={form.external_ip} placeholder="例如 203.0.113.10" onChange={(e) => setForm({ ...form, external_ip: e.target.value })} />
            </label>
          </div>
          <label className="gp-field">
            <span>所属项目 {c.user?.role !== 'admin' && <span style={{ color: '#e11d48' }}>*</span>}</span>
            <Select
              mode="multiple"
              allowClear
              placeholder="选择可访问的项目"
              value={form.project_ids}
              onChange={(ids) => setForm({ ...form, project_ids: ids })}
              options={projects.map((p) => ({ value: p.id, label: p.name }))}
            />
          </label>
          <label className="gp-field">
            <span>TLS CA</span>
            <Input.TextArea rows={3} className="mono" value={form.tls_ca} placeholder="可选，粘贴 CA PEM 内容" onChange={(e) => setForm({ ...form, tls_ca: e.target.value })} />
          </label>
          <label className="gp-field">
            <span>TLS Client Cert</span>
            <Input.TextArea rows={3} className="mono" value={form.tls_cert} placeholder="可选，粘贴客户端证书 PEM 内容" onChange={(e) => setForm({ ...form, tls_cert: e.target.value })} />
          </label>
          <label className="gp-field">
            <span>TLS Client Key</span>
            <Input.TextArea rows={3} className="mono" value={form.tls_key} placeholder="可选，粘贴客户端私钥 PEM 内容" onChange={(e) => setForm({ ...form, tls_key: e.target.value })} />
          </label>
          <label className="gp-field">
            <span>备注</span>
            <Input.TextArea rows={2} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </label>
        </div>
      </Modal>

      <Drawer
        open={!!activeHost}
        width={540}
        rootClassName="gp-drawer"
        onClose={() => {
          setActiveHost(null)
          setDetailEditing(false)
        }}
        title={
          activeHost && (
            <div className="gp-heading">
              <span className="gp-icon"><CloudServerOutlined /></span>
              <div>
                <span>主机详情</span>
                <h2>{activeHost.name}</h2>
              </div>
            </div>
          )
        }
        extra={
          activeHost &&
          (detailEditing ? (
            c.hasPermission('hosts.edit') && (
              <Button
                size="small"
                type="primary"
                ghost
                icon={<ApiOutlined />}
                disabled={detailConfigLoading}
                loading={detailTestLoading}
                onClick={() => void testDraftConnection()}
              >
                测试新配置
              </Button>
            )
          ) : (
            c.hasPermission('hosts.test') && (
              <Button
                size="small"
                icon={<ApiOutlined />}
                loading={testStates[activeHost.id] === 'testing'}
                onClick={() => void testHost(activeHost)}
              >
                测试连接
              </Button>
            )
          ))
        }
      >
        {activeHost && (
          <div className="gp-sheet">
            <div className="gp-scroll">
              {!detailEditing ? (
                <>
                  <div className="gp-group">
                    <div className="gp-group-title">
                      <h3>连接信息</h3>
                      {renderTestStatus(activeHost.id)}
                    </div>
                    <dl className="gp-data">
                      <dt>Docker Host</dt><dd className="mono">{activeHost.docker_host || '—'}</dd>
                      <dt>机房 / 地域</dt><dd>{activeHost.region || '未标注'}</dd>
                      <dt>可用区</dt><dd>{activeHost.zone || '未标注'}</dd>
                      <dt>内网 IP</dt><dd>{activeHost.internal_ip || '—'}</dd>
                      <dt>外网 IP</dt><dd>{activeHost.external_ip || '—'}</dd>
                      <dt>所属项目</dt><dd>{hostProjectNames(activeHost)}</dd>
                    </dl>
                  </div>

                  <div className="gp-group">
                    <div className="gp-group-title"><h3>TLS 证书</h3></div>
                    <dl className="gp-data">
                      <dt>TLS CA</dt><dd><Tag color={activeHost.tls_ca ? 'green' : 'default'}>{activeHost.tls_ca ? '已配置' : '未配置'}</Tag></dd>
                      <dt>Client Cert</dt><dd><Tag color={activeHost.tls_cert ? 'green' : 'default'}>{activeHost.tls_cert ? '已配置' : '未配置'}</Tag></dd>
                      <dt>Client Key</dt><dd><Tag color={activeHost.tls_key ? 'green' : 'default'}>{activeHost.tls_key ? '已配置' : '未配置'}</Tag></dd>
                    </dl>
                  </div>

                  {activeHost.note && (
                    <div className="gp-group">
                      <div className="gp-group-title"><h3>备注</h3></div>
                      <div className="gp-note">{activeHost.note}</div>
                    </div>
                  )}

                  <div className="gp-group">
                    <div className="gp-group-title"><h3>记录信息</h3></div>
                    <dl className="gp-data">
                      <dt>创建时间</dt><dd>{activeHost.created_at || '—'}</dd>
                      <dt>更新时间</dt><dd>{activeHost.updated_at || '—'}</dd>
                    </dl>
                  </div>
                </>
              ) : (
                <Spin spinning={detailConfigLoading}>
                  <div className="gp-group">
                    <div className="gp-group-title"><h3>主机信息</h3></div>
                    <label className="gp-field">
                      <span>主机名称 <span style={{ color: '#e11d48' }}>*</span></span>
                      <Input value={form.name} onChange={(e) => updateForm({ name: e.target.value })} />
                    </label>
                    <div className="gp-pair">
                      <label className="gp-field">
                        <span>机房 / 地域</span>
                        <Input value={form.region} onChange={(e) => updateForm({ region: e.target.value })} />
                      </label>
                      <label className="gp-field">
                        <span>可用区</span>
                        <Input value={form.zone} onChange={(e) => updateForm({ zone: e.target.value })} />
                      </label>
                    </div>
                    <label className="gp-field">
                      <span>Docker Host <span style={{ color: '#e11d48' }}>*</span></span>
                      <Input value={form.docker_host} onChange={(e) => updateForm({ docker_host: e.target.value })} />
                    </label>
                    <div className="gp-pair">
                      <label className="gp-field">
                        <span>内网 IP</span>
                        <Input value={form.internal_ip} onChange={(e) => updateForm({ internal_ip: e.target.value })} />
                      </label>
                      <label className="gp-field">
                        <span>外网 IP</span>
                        <Input value={form.external_ip} onChange={(e) => updateForm({ external_ip: e.target.value })} />
                      </label>
                    </div>
                  </div>
                  <div className="gp-group">
                    <div className="gp-group-title"><h3>TLS 证书</h3></div>
                    <div className="gp-note">替换证书后，请先点击右上角「测试新配置」；只有验证通过后才能保存。</div>
                    <label className="gp-field">
                      <span>TLS CA</span>
                      <Input.TextArea rows={4} className="mono" value={form.tls_ca} onChange={(e) => updateForm({ tls_ca: e.target.value })} />
                    </label>
                    <label className="gp-field">
                      <span>Client Cert</span>
                      <Input.TextArea rows={4} className="mono" value={form.tls_cert} onChange={(e) => updateForm({ tls_cert: e.target.value })} />
                    </label>
                    <label className="gp-field">
                      <span>Client Key</span>
                      <Input.TextArea rows={4} className="mono" value={form.tls_key} onChange={(e) => updateForm({ tls_key: e.target.value })} />
                    </label>
                  </div>
                  <div className="gp-group">
                    <div className="gp-group-title"><h3>备注</h3></div>
                    <label className="gp-field">
                      <span>主机备注</span>
                      <Input.TextArea rows={3} value={form.note} onChange={(e) => updateForm({ note: e.target.value })} />
                    </label>
                  </div>
                </Spin>
              )}
            </div>

            <div className="sheetEnd">
              {detailEditing ? (
                <>
                  <span style={{ marginRight: 'auto', fontSize: 12, color: connectionTestPassed ? '#117553' : 'var(--soft)' }}>
                    {connectionTestPassed ? '当前连接和证书验证通过' : '请先测试当前地址及证书'}
                  </span>
                  <Button
                    onClick={() => {
                      setDetailEditing(false)
                      setTestedSignature('')
                      setDetailTestState('idle')
                    }}
                  >
                    取消
                  </Button>
                  <Button
                    type="primary"
                    disabled={!connectionTestPassed || detailConfigLoading}
                    loading={detailSaving}
                    onClick={() => void saveEdit()}
                  >
                    保存
                  </Button>
                </>
              ) : (
                c.hasPermission('hosts.edit') && (
                  <Button type="primary" icon={<EditOutlined />} onClick={() => void beginEdit(activeHost)}>
                    编辑主机
                  </Button>
                )
              )}
            </div>
          </div>
        )}
      </Drawer>
    </>
  )
})
