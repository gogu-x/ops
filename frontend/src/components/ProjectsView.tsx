import { useCallback, useEffect, useState } from 'react'
import { observer } from 'mobx-react-lite'
import { App as AntApp, Button, Drawer, Input, Modal, Select, Table, Tag } from 'antd'
import {
  CloudServerOutlined,
  DeleteOutlined,
  EditOutlined,
  FolderOpenOutlined,
  KeyOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import type { OpsModel } from '../store/model'
import { projectApi, type Project, type ProjectForm } from '../api/projects'
import { instanceApi } from '../api/instances'
import { hostApi, type Host } from '../api/hosts'
import { getErrorMessage } from '../api/client'

const emptyForm: ProjectForm = { name: '', note: '', env_vars: '' }

export const ProjectsView = observer(function ProjectsView({ c }: { c: OpsModel }) {
  const { message, modal } = AntApp.useApp()
  const [projects, setProjects] = useState<Project[]>([])
  const [hosts, setHosts] = useState<Host[]>([])
  const [serviceCountByProject, setServiceCountByProject] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [activeProject, setActiveProject] = useState<Project | null>(null)
  const [detailEditing, setDetailEditing] = useState(false)
  const [form, setForm] = useState<ProjectForm>(emptyForm)
  const [selectedHostIDs, setSelectedHostIDs] = useState<string[]>([])

  const canManage = c.user?.role === 'admin'

  const hostHasProject = (host: Host, projectId: string) =>
    host.project_id === projectId || host.project_ids?.includes(projectId) === true

  const projectHosts = (projectId: string) => hosts.filter((h) => hostHasProject(h, projectId))

  const hostProjectNames = (host: Host) => {
    const ids = [...new Set([...(host.project_ids || []), host.project_id].filter(Boolean))]
    return ids.map((id) => projects.find((p) => p.id === id)?.name || '其他项目').join('、')
  }

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const [availableProjects, serviceInstances, availableHosts] = await Promise.all([
        projectApi.list(),
        instanceApi.list(),
        hostApi.list(),
      ])
      setProjects(availableProjects)
      setHosts(availableHosts)
      const typesByProject = new Map<string, Set<string>>()
      for (const item of serviceInstances) {
        const ids = typesByProject.get(item.project_id) || new Set<string>()
        ids.add(item.service_type_id)
        typesByProject.set(item.project_id, ids)
      }
      setServiceCountByProject(Object.fromEntries([...typesByProject].map(([id, ids]) => [id, ids.size])))
      return availableProjects
    } catch {
      message.error('项目列表加载失败')
      return null
    } finally {
      setLoading(false)
    }
  }, [message])

  useEffect(() => {
    void loadAll()
  }, [loadAll, c.refreshTick])

  const openCreate = () => {
    setForm(emptyForm)
    setSelectedHostIDs([])
    setCreateOpen(true)
  }

  const openDetail = (project: Project) => {
    setActiveProject(project)
    setDetailEditing(false)
  }

  const beginEdit = (project: Project) => {
    setForm({ name: project.name, note: project.note, env_vars: project.env_vars || '' })
    setSelectedHostIDs(projectHosts(project.id).map((h) => h.id))
    setDetailEditing(true)
  }

  const createProject = async () => {
    if (!form.name.trim()) {
      message.warning('请输入项目名称')
      return
    }
    setSubmitting(true)
    try {
      await projectApi.create({ name: form.name.trim(), note: form.note.trim(), env_vars: form.env_vars })
      message.success('项目已创建')
      setCreateOpen(false)
      await loadAll()
    } catch (error) {
      message.error(getErrorMessage(error, '保存失败'))
    } finally {
      setSubmitting(false)
    }
  }

  const saveDetail = async () => {
    if (!activeProject) return
    if (!form.name.trim()) {
      message.warning('请输入项目名称')
      return
    }
    setSubmitting(true)
    let projectSaved = false
    try {
      await projectApi.update(activeProject.id, { name: form.name.trim(), note: form.note.trim(), env_vars: form.env_vars })
      projectSaved = true
      await projectApi.updateHosts(activeProject.id, selectedHostIDs)
      message.success('项目已更新')
      setDetailEditing(false)
      const latest = await loadAll()
      const updated = latest?.find((p) => p.id === activeProject.id)
      if (updated) setActiveProject(updated)
    } catch (error) {
      const reason = getErrorMessage(error, '保存失败')
      message.error(projectSaved ? `项目信息已保存，但主机绑定失败：${reason}` : reason)
      if (projectSaved) {
        const latest = await loadAll()
        const updated = latest?.find((p) => p.id === activeProject.id)
        if (updated) {
          setActiveProject(updated)
          setForm({ name: updated.name, note: updated.note, env_vars: updated.env_vars || '' })
        }
      }
    } finally {
      setSubmitting(false)
    }
  }

  const removeProject = (project: Project) => {
    modal.confirm({
      title: '删除确认',
      content: `确定删除项目「${project.name}」吗？仍有部署主机或服务实例的项目不能删除。`,
      okText: '删除',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await projectApi.remove(project.id)
          message.success('项目已删除')
          if (activeProject?.id === project.id) setActiveProject(null)
          await loadAll()
        } catch (error) {
          message.error(getErrorMessage(error, '删除失败'))
        }
      },
    })
  }

  const filtered = projects.filter((p) => {
    const q = keyword.trim().toLowerCase()
    return !q || p.name.toLowerCase().includes(q) || (p.note || '').toLowerCase().includes(q)
  })

  return (
    <>
      <section className="dl-workspace">
        <div className="dl-toolbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2>项目列表</h2>
            <Tag>{filtered.length} 个项目</Tag>
          </div>
          <div className="dl-filters">
            <Input
              className="search"
              allowClear
              prefix={<SearchOutlined />}
              placeholder="搜索项目名称或备注"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
            {canManage && (
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
                新建项目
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
            scroll={{ x: 700 }}
            locale={{ emptyText: '暂无项目，请先新建项目' }}
            columns={[
              {
                title: '项目名称',
                dataIndex: 'name',
                render: (_: unknown, row) => (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span className="kpi-icon" style={{ width: 34, height: 34, fontSize: 15, borderRadius: 9 }}>
                      <FolderOpenOutlined />
                    </span>
                    <div>
                      <button type="button" className="dl-name-btn" onClick={() => openDetail(row)}>
                        {row.name}
                      </button>
                      {row.note && <div style={{ fontSize: 12, color: 'var(--soft)' }}>{row.note}</div>}
                    </div>
                  </div>
                ),
              },
              {
                title: '环境变量模板',
                width: 150,
                render: (_: unknown, row) =>
                  row.env_vars ? (
                    <Tag icon={<KeyOutlined />} color="cyan">已配置</Tag>
                  ) : (
                    <span style={{ color: 'var(--soft)' }}>未配置</span>
                  ),
              },
              {
                title: '部署主机',
                width: 150,
                render: (_: unknown, row) => {
                  const count = projectHosts(row.id).length
                  return (
                    <span className={`dl-status ${count ? '' : 'warning'}`}>
                      {count ? `${count} 台主机` : '未绑定主机'}
                    </span>
                  )
                },
              },
              {
                title: '服务类型',
                width: 110,
                render: (_: unknown, row) => `${serviceCountByProject[row.id] || 0} 个`,
              },
              {
                title: '操作',
                width: 210,
                align: 'right',
                render: (_: unknown, row) => (
                  <div className="dl-actions">
                    <Button type="link" onClick={() => openDetail(row)}>详情</Button>
                    <Button type="link" onClick={() => c.go('services', { project: row.id })}>查看服务</Button>
                    {canManage && (
                      <Button type="link" danger icon={<DeleteOutlined />} onClick={() => removeProject(row)}>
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
        title="新建项目"
        width={680}
        confirmLoading={submitting}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
        onCancel={() => setCreateOpen(false)}
        onOk={() => void createProject()}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 8 }}>
          <label className="gp-field">
            <span>项目名称 <span style={{ color: '#e11d48' }}>*</span></span>
            <Input
              value={form.name}
              placeholder="例如 主线游戏服、活动服"
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <small>项目可以先独立创建，之后编辑时再绑定部署主机；未绑定主机的项目无法创建或部署服务实例。</small>
          </label>
          <label className="gp-field">
            <span>备注</span>
            <Input.TextArea
              rows={3}
              value={form.note}
              placeholder="可选，项目说明"
              onChange={(e) => setForm({ ...form, note: e.target.value })}
            />
          </label>
          <label className="gp-field">
            <span>环境变量模板</span>
            <Input.TextArea
              rows={10}
              className="mono"
              value={form.env_vars}
              placeholder={'直接粘贴部署参数/环境变量文本，例如：\n--etcd etcd:2379 \\\n--nats-url nats://nats:4222'}
              onChange={(e) => setForm({ ...form, env_vars: e.target.value })}
            />
            <small>这里粘贴的文本会作为该项目的默认环境变量模板，创建服务实例时自动预填，不影响模板本身。</small>
          </label>
        </div>
      </Modal>

      <Drawer
        open={!!activeProject}
        width={540}
        rootClassName="gp-drawer"
        onClose={() => {
          setActiveProject(null)
          setDetailEditing(false)
        }}
        title={
          activeProject && (
            <div className="gp-heading">
              <span className="gp-icon"><FolderOpenOutlined /></span>
              <div>
                <span>项目详情</span>
                <h2>{activeProject.name}</h2>
              </div>
            </div>
          )
        }
      >
        {activeProject && (
          <div className="gp-sheet">
            <div className="gp-scroll">
              {!detailEditing ? (
                <>
                  <div className="gp-group">
                    <div className="gp-group-title">
                      <h3>基本信息</h3>
                      <Tag>{serviceCountByProject[activeProject.id] || 0} 个服务类型</Tag>
                    </div>
                    <dl className="gp-data">
                      <dt>项目名称</dt><dd>{activeProject.name}</dd>
                      <dt>创建时间</dt><dd>{activeProject.created_at || '—'}</dd>
                      <dt>更新时间</dt><dd>{activeProject.updated_at || '—'}</dd>
                    </dl>
                    {activeProject.note && <div className="gp-note">{activeProject.note}</div>}
                  </div>

                  <div className="gp-group">
                    <div className="gp-group-title">
                      <h3>部署主机</h3>
                      <span>{projectHosts(activeProject.id).length} 台已绑定</span>
                    </div>
                    {projectHosts(activeProject.id).length ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {projectHosts(activeProject.id).map((host) => (
                          <div
                            key={host.id}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 10,
                              padding: '10px 12px',
                              borderRadius: 10,
                              border: '1px solid var(--line)',
                              background: '#fafbfd',
                            }}
                          >
                            <CloudServerOutlined style={{ color: 'var(--accent)', fontSize: 16 }} />
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontWeight: 600, fontSize: 13 }}>{host.name}</div>
                              <div className="mono" style={{ fontSize: 11.5, color: 'var(--soft)' }}>{host.docker_host}</div>
                            </div>
                            <Tag color="green">已绑定</Tag>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="gp-caption">尚未绑定部署主机</div>
                    )}
                  </div>

                  {activeProject.env_vars && (
                    <div className="gp-group">
                      <div className="gp-group-title"><h3>环境变量模板</h3></div>
                      <pre className="ops-code-box">{activeProject.env_vars}</pre>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="gp-group">
                    <div className="gp-group-title"><h3>项目信息</h3></div>
                    <label className="gp-field">
                      <span>项目名称 <span style={{ color: '#e11d48' }}>*</span></span>
                      <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                    </label>
                    <label className="gp-field">
                      <span>项目备注</span>
                      <Input.TextArea rows={3} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
                    </label>
                  </div>
                  <div className="gp-group">
                    <div className="gp-group-title"><h3>部署主机</h3></div>
                    <label className="gp-field">
                      <span>绑定的主机</span>
                      <Select
                        mode="multiple"
                        allowClear
                        placeholder="选择此项目可部署实例的主机"
                        value={selectedHostIDs}
                        onChange={setSelectedHostIDs}
                        options={hosts.map((host) => ({
                          value: host.id,
                          label: `${host.name} (${host.docker_host}${hostProjectNames(host) ? ` · 已绑定：${hostProjectNames(host)}` : ''})`,
                        }))}
                      />
                      <small>同一主机可绑定到多个项目。移除主机绑定前，请先迁移或删除部署在该主机上的服务实例。</small>
                    </label>
                  </div>
                  <div className="gp-group">
                    <div className="gp-group-title"><h3>环境变量模板</h3></div>
                    <label className="gp-field">
                      <span>默认环境变量</span>
                      <Input.TextArea
                        rows={10}
                        className="mono"
                        value={form.env_vars}
                        onChange={(e) => setForm({ ...form, env_vars: e.target.value })}
                      />
                      <small>创建服务实例时会自动预填，实例中可单独修改，不影响此模板。</small>
                    </label>
                  </div>
                </>
              )}
            </div>

            {canManage && (
              <div className="sheetEnd">
                {detailEditing ? (
                  <>
                    <Button onClick={() => setDetailEditing(false)}>取消</Button>
                    <Button type="primary" loading={submitting} onClick={() => void saveDetail()}>保存</Button>
                  </>
                ) : (
                  <>
                    <Button icon={<EditOutlined />} onClick={() => beginEdit(activeProject)}>编辑</Button>
                    <Button
                      type="primary"
                      onClick={() => {
                        const id = activeProject.id
                        setActiveProject(null)
                        c.go('services', { project: id })
                      }}
                    >
                      查看服务
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </Drawer>
    </>
  )
})
