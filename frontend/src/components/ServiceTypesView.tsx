import { useCallback, useEffect, useRef, useState } from 'react'
import { observer } from 'mobx-react-lite'
import { Alert, App as AntApp, Button, Checkbox, Drawer, Input, Select, Table, Tag } from 'antd'
import { DeleteOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, TagsOutlined } from '@ant-design/icons'
import type { OpsModel } from '../store/model'
import { serviceApi, type ServiceParameterField, type ServiceType, type ServiceTypeForm } from '../api/services'
import { getErrorMessage } from '../api/client'

interface ParameterFieldDraft extends Omit<ServiceParameterField, 'options'> {
  key: number
  optionsText: string
}

export const ServiceTypesView = observer(function ServiceTypesView({ c }: { c: OpsModel }) {
  const { message, modal } = AntApp.useApp()
  const [types, setTypes] = useState<ServiceType[]>([])
  const [keyword, setKeyword] = useState('')
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [loadError, setLoadError] = useState('')

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingId, setEditingId] = useState('')
  const [name, setName] = useState('')
  const [readinessProbe, setReadinessProbe] = useState<ServiceTypeForm['readiness_probe']>({ type: '', port: 0, path: '/health' })
  const [fields, setFields] = useState<ParameterFieldDraft[]>([])
  const [expandedKey, setExpandedKey] = useState<number | null>(null)
  const nextKeyRef = useRef(0)

  const canManage = c.hasPermission(editingId ? 'service_types.edit' : 'service_types.create')

  const loadAll = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      setTypes(await serviceApi.list())
    } catch (error) {
      setLoadError(getErrorMessage(error, '读取服务类型失败'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadAll()
  }, [loadAll, c.refreshTick])

  const openCreate = () => {
    setEditingId('')
    setName('')
    setReadinessProbe({ type: '', port: 0, path: '/health' })
    setFields([])
    setExpandedKey(null)
    setDrawerOpen(true)
  }

  const openType = (type: ServiceType) => {
    setEditingId(type.id)
    setName(type.name)
    setReadinessProbe({ ...(type.readiness_probe || { type: '', port: 0, path: '/health' }) })
    setFields(
      (type.parameter_fields || []).map(({ options, ...field }) => ({
        ...field,
        key: nextKeyRef.current++,
        optionsText: (options || []).join('\n'),
      })),
    )
    setExpandedKey(null)
    setDrawerOpen(true)
  }

  const addField = () => {
    const key = nextKeyRef.current++
    setFields((prev) => [
      ...prev,
      { key, label: '', flag: '', kind: 'text', required: false, default_value: '', optionsText: '' },
    ])
    setExpandedKey(key)
  }

  const updateField = (index: number, patch: Partial<ParameterFieldDraft>) => {
    setFields((prev) => prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)))
  }

  const removeField = (index: number) => {
    setFields((prev) => prev.filter((_, idx) => idx !== index))
    setExpandedKey(null)
  }

  const saveType = async () => {
    if (!canManage) return
    if (!name.trim()) {
      message.warning('请填写类型名称')
      return
    }
    setSubmitting(true)
    try {
      const payload: ServiceTypeForm = {
        name: name.trim(),
        readiness_probe: readinessProbe,
        parameter_fields: fields.map((field) => ({
          label: field.label.trim(),
          flag: field.flag.trim(),
          kind: field.kind,
          required: field.kind !== 'fixed' && field.required,
          default_value: field.kind === 'text' || field.kind === 'fixed' ? field.default_value : field.default_value.trim(),
          ...(field.kind === 'select'
            ? { options: field.optionsText.split('\n').map((o) => o.trim()).filter(Boolean) }
            : {}),
        })),
      }
      if (editingId) await serviceApi.update(editingId, payload)
      else await serviceApi.create(payload)
      message.success(editingId ? '服务类型已更新' : '服务类型已创建')
      setDrawerOpen(false)
      await loadAll()
    } catch (error) {
      message.error(getErrorMessage(error, '保存失败'))
    } finally {
      setSubmitting(false)
    }
  }

  const removeType = (type: ServiceType) => {
    modal.confirm({
      title: '删除确认',
      content: `确定删除「${type.name}」吗？仍有实例使用的类型不能删除。`,
      okText: '删除',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await serviceApi.remove(type.id)
          message.success('服务类型已删除')
          await loadAll()
        } catch (error) {
          message.error(getErrorMessage(error, '删除失败'))
        }
      },
    })
  }

  const filtered = types.filter((item) => item.name.toLowerCase().includes(keyword.trim().toLowerCase()))

  return (
    <>
      {loadError && <Alert type="error" showIcon title={loadError} style={{ marginBottom: 16, borderRadius: 12 }} />}

      <section className="dl-workspace">
        <div className="dl-toolbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2>服务类型</h2>
            <Tag>{filtered.length} 类</Tag>
          </div>
          <div className="dl-filters">
            <Input
              className="search"
              allowClear
              prefix={<SearchOutlined />}
              placeholder="搜索类型名称"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void loadAll()}>
              刷新
            </Button>
            {c.hasPermission('service_types.create') && (
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
                新建服务类型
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
            scroll={{ x: 640 }}
            locale={{ emptyText: keyword.trim() ? '没有符合条件的服务类型' : '暂无服务类型' }}
            columns={[
              {
                title: '类型名称',
                dataIndex: 'name',
                render: (_: unknown, row) => (
                  <button type="button" className="dl-name-btn" onClick={() => openType(row)}>
                    {row.name}
                  </button>
                ),
              },
              {
                title: '启动参数',
                render: (_: unknown, row) =>
                  row.parameter_fields?.length ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span style={{ color: 'var(--muted)', fontSize: 12.5 }}>{row.parameter_fields.length} 个字段</span>
                      {row.parameter_fields.slice(0, 3).map((f, i) => (
                        <Tag key={i} className="mono">{f.flag || f.label}</Tag>
                      ))}
                    </div>
                  ) : (
                    <span style={{ color: 'var(--soft)' }}>未配置启动参数</span>
                  ),
              },
              {
                title: '操作',
                width: 160,
                align: 'right',
                render: (_: unknown, row) => (
                  <div className="dl-actions">
                    <Button type="link" onClick={() => openType(row)}>详情</Button>
                    {c.hasPermission('service_types.delete') && (
                      <Button type="link" danger onClick={() => removeType(row)}>删除</Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>
      </section>

      <Drawer
        open={drawerOpen}
        width={600}
        rootClassName="gp-drawer"
        onClose={() => setDrawerOpen(false)}
        title={
          <div className="gp-heading">
            <span className="gp-icon"><TagsOutlined /></span>
            <div>
              <span>服务类型配置</span>
              <h2>{editingId ? '服务类型详情' : '新建服务类型'}</h2>
            </div>
          </div>
        }
      >
        <div className="gp-sheet">
          <div className="gp-scroll">
            <div className="gp-group">
              <div className="gp-group-title"><h3>基本信息</h3></div>
              <label className="gp-field">
                <span>类型名称 <span style={{ color: '#e11d48' }}>*</span></span>
                <Input
                  value={name}
                  disabled={!canManage}
                  placeholder="例如 game、battle、gate"
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
            </div>

            <div className="gp-group">
              <div className="gp-group-title">
                <div>
                  <h3>启动参数表单</h3>
                  <div className="gp-caption">配置此服务类型需要填写的启动参数，无需额外参数时可留空。</div>
                </div>
                {canManage && (
                  <Button size="small" icon={<PlusOutlined />} onClick={addField}>
                    添加字段
                  </Button>
                )}
              </div>

              {fields.map((field, index) => {
                const expanded = expandedKey === field.key
                return (
                  <div key={field.key} className="group-card">
                    <div className="group-card-head">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        <strong>{field.label || '新字段'}</strong>
                        {field.flag && <Tag className="mono">{field.flag}</Tag>}
                      </div>
                      <Button
                        type="link"
                        size="small"
                        onClick={() => setExpandedKey(expanded ? null : field.key)}
                      >
                        {expanded ? '收起' : canManage ? '修改' : '查看'}
                      </Button>
                    </div>
                    {expanded && (
                      <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                        <div className="gp-pair">
                          <label className="gp-field">
                            <span>显示名称 <span style={{ color: '#e11d48' }}>*</span></span>
                            <Input
                              disabled={!canManage}
                              value={field.label}
                              placeholder="例如 最大玩家数"
                              onChange={(e) => updateField(index, { label: e.target.value })}
                            />
                          </label>
                          <label className="gp-field">
                            <span>启动参数 <span style={{ color: '#e11d48' }}>*</span></span>
                            <Input
                              disabled={!canManage}
                              value={field.flag}
                              placeholder="例如 --max-players"
                              onChange={(e) => updateField(index, { flag: e.target.value })}
                            />
                          </label>
                        </div>
                        <div className="gp-pair">
                          <label className="gp-field">
                            <span>输入类型</span>
                            <Select
                              disabled={!canManage}
                              value={field.kind}
                              onChange={(kind) => updateField(index, { kind })}
                              options={[
                                { label: '固定预设值', value: 'fixed' },
                                { label: '文本', value: 'text' },
                                { label: '整数', value: 'integer' },
                                { label: '下拉选择', value: 'select' },
                              ]}
                            />
                          </label>
                          <label className="gp-field">
                            <span>{field.kind === 'fixed' ? '固定预设值' : '默认值'}</span>
                            <Input
                              disabled={!canManage}
                              value={field.default_value}
                              placeholder={field.kind === 'fixed' ? '所有实例部署时使用此值' : '可留空'}
                              onChange={(e) => updateField(index, { default_value: e.target.value })}
                            />
                          </label>
                        </div>
                        {field.kind === 'select' && (
                          <label className="gp-field">
                            <span>可选值（每行一个）<span style={{ color: '#e11d48' }}>*</span></span>
                            <Input.TextArea
                              rows={3}
                              disabled={!canManage}
                              value={field.optionsText}
                              placeholder="每行填写一个可选值"
                              onChange={(e) => updateField(index, { optionsText: e.target.value })}
                            />
                          </label>
                        )}
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          {field.kind !== 'fixed' ? (
                            <Checkbox
                              disabled={!canManage}
                              checked={field.required}
                              onChange={(e) => updateField(index, { required: e.target.checked })}
                            >
                              必填
                            </Checkbox>
                          ) : (
                            <span />
                          )}
                          {canManage && (
                            <Button type="link" danger size="small" icon={<DeleteOutlined />} onClick={() => removeField(index)}>
                              移除
                            </Button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>

          <div className="sheetEnd">
            <Button onClick={() => setDrawerOpen(false)}>{canManage ? '取消' : '关闭'}</Button>
            {canManage && (
              <Button type="primary" loading={submitting} onClick={() => void saveType()}>
                保存
              </Button>
            )}
          </div>
        </div>
      </Drawer>
    </>
  )
})
