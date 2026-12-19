import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { observer } from 'mobx-react-lite'
import { App as AntApp, Avatar, Button, Drawer, Dropdown, Tooltip } from 'antd'
import {
  AppstoreOutlined,
  ArrowRightOutlined,
  ClockCircleOutlined,
  CloudServerOutlined,
  DashboardOutlined,
  DeploymentUnitOutlined,
  FolderOpenOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuOutlined,
  MenuUnfoldOutlined,
  ReloadOutlined,
  SyncOutlined,
  TagsOutlined,
  UserOutlined,
} from '@ant-design/icons'
import type { OpsModel, Page } from './store/model'
import { loginState } from './utils/sso'
import { HomeView } from './components/HomeView'
import { ProjectsView } from './components/ProjectsView'
import { HostsView } from './components/HostsView'
import { ServiceTypesView } from './components/ServiceTypesView'
import { ServicesView } from './components/ServicesView'
import { RolloutsView } from './components/RolloutsView'
import { AutoOpenView } from './components/AutoOpenView'

type Props = { c: OpsModel }
type NavPage = Exclude<Page, 'login'>

const pageMeta: Record<NavPage, { title: string; icon: ReactNode; desc: string }> = {
  home: { title: '控制台', icon: <DashboardOutlined />, desc: '全局项目、服务实例运行状态与近期事件概览' },
  services: { title: '服务实例', icon: <DeploymentUnitOutlined />, desc: '按项目与环境管理容器实例、部署、日志与资源监控' },
  serviceTypes: { title: '服务类型', icon: <TagsOutlined />, desc: '配置全局服务类型与容器启动参数表单' },
  rollouts: { title: '滚动发布', icon: <SyncOutlined />, desc: '按服组分波执行滚动重启或镜像更新任务' },
  autoOpen: { title: '自动开服', icon: <ClockCircleOutlined />, desc: '基于 Game 模板按计划自动创建并部署新服' },
  projects: { title: '项目管理', icon: <FolderOpenOutlined />, desc: '管理游戏项目、部署主机绑定与默认环境变量模板' },
  hosts: { title: '主机管理', icon: <CloudServerOutlined />, desc: '管理 Docker 宿主机连接、TLS 证书与连通性检测' },
}

function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M16 1 31 10 16 19 1 10Z" fill="#5eead4" />
      <path d="M1 14 14 22v9L1 23z" fill="#ecfffb" />
      <path d="M31 14 18 22v9l13-8z" fill="#14b8a6" />
    </svg>
  )
}

function RailBrand() {
  return (
    <div className="rail-brand">
      <Logo />
      <span className="rail-label">
        <b>GoTree</b>
        <small>运维平台</small>
      </span>
    </div>
  )
}

const Navigation = observer(function Navigation({ c, showMenu }: Props & { showMenu: () => void }) {
  const { modal } = AntApp.useApp()
  const page = c.page === 'login' ? 'home' : c.page
  const username = c.user?.username || 'Ops'
  const roleLabel = c.user?.role === 'admin' ? '平台管理员' : '普通用户'

  const handleLogout = () => {
    modal.confirm({
      title: '退出登录',
      content: '确定要退出当前运维平台会话吗？',
      okText: '退出登录',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: () => c.logout(),
    })
  }

  return (
    <header className="masthead work-header">
      <div className="mast-inner">
        <Button className="menu-trigger" aria-label="功能菜单" icon={<MenuOutlined />} onClick={showMenu} />
        <div className="wordmark">
          <Logo size={24} />
          <span>GoTree</span>
        </div>
        <nav className="crumbs" aria-label="当前位置">
          <span>运维平台</span>
          <i>/</i>
          <b>{pageMeta[page].title}</b>
        </nav>
        <div className="grow" />
        <span className="preview">
          <i />
          OPS 已连接
        </span>
        <Tooltip title="刷新数据">
          <button className="reset" aria-label="刷新数据" onClick={() => c.triggerRefresh()}>
            <ReloadOutlined />
          </button>
        </Tooltip>
        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              { key: 'role', icon: <UserOutlined />, label: roleLabel, disabled: true },
              { type: 'divider' },
              { key: 'logout', icon: <LogoutOutlined />, label: '退出登录', danger: true, onClick: handleLogout },
            ],
          }}
        >
          <button type="button" className="avatar" aria-label="账户菜单">
            <Avatar size={32}>{username.slice(0, 2).toUpperCase()}</Avatar>
            <span className="who">
              <b>{username}</b>
              <small>{roleLabel}</small>
            </span>
          </button>
        </Dropdown>
      </div>
    </header>
  )
})

const OpsMenu = observer(function OpsMenu({ c, onNavigate, collapsed = false }: Props & { onNavigate?: () => void; collapsed?: boolean }) {
  const groups: Array<[string, NavPage[]]> = []
  const overviewPages: NavPage[] = []
  if (c.hasPermission('dashboard.view')) overviewPages.push('home')
  if (overviewPages.length) groups.push(['概览', overviewPages])

  const servicePages: NavPage[] = []
  if (c.hasPermission('services.view')) {
    servicePages.push('services', 'serviceTypes', 'rollouts', 'autoOpen')
  } else if (c.hasPermission('service_types.view')) {
    servicePages.push('serviceTypes')
  }
  if (servicePages.length) groups.push(['服务编排', servicePages])

  const infraPages: NavPage[] = []
  if (c.hasPermission('projects.view')) infraPages.push('projects')
  if (c.hasPermission('hosts.view')) infraPages.push('hosts')
  if (infraPages.length) groups.push(['基础设施', infraPages])

  const username = c.user?.username || 'OPS'

  return (
    <div className="rail-content">
      <div className="rail-project">
        <small>当前工作区</small>
        <div className="rail-identity" title={`${username} · 运维控制台`}>
          <div className="stamp">OPS</div>
          <div className="rail-name">
            <b>运维控制台</b>
            <span className="state-dot">在线</span>
          </div>
        </div>
      </div>
      <nav className="rail-nav" aria-label="运维平台功能">
        {groups.map(([section, pages]) => (
          <div key={section} className="rail-group">
            <small>{section}</small>
            {pages.map((key) => (
              <Tooltip key={key} title={collapsed ? pageMeta[key].title : null} placement="right">
                <button
                  type="button"
                  aria-label={pageMeta[key].title}
                  aria-current={c.page === key ? 'page' : undefined}
                  onClick={() => {
                    c.go(key)
                    onNavigate?.()
                  }}
                >
                  {pageMeta[key].icon}
                  <span className="rail-label">{pageMeta[key].title}</span>
                </button>
              </Tooltip>
            ))}
          </div>
        ))}
      </nav>
    </div>
  )
})

const Workspace = observer(function Workspace({ c }: Props) {
  const page = c.page === 'login' ? 'home' : c.page
  const meta = pageMeta[page]

  useEffect(() => {
    document.title = `${meta.title} · GoTree 运维平台`
  }, [meta.title])

  return (
    <>
      {page === 'home' && <HomeView c={c} />}
      {page === 'services' && <ServicesView c={c} />}
      {page === 'serviceTypes' && <ServiceTypesView c={c} />}
      {page === 'rollouts' && <RolloutsView c={c} />}
      {page === 'autoOpen' && <AutoOpenView c={c} />}
      {page === 'projects' && <ProjectsView c={c} />}
      {page === 'hosts' && <HostsView c={c} />}
    </>
  )
})

function LoginGate() {
  const { center, status } = useMemo(() => loginState(sessionStorage), [])
  const title = status === 'forbidden' ? '无权访问运维平台' : status === 'failed' ? '登录验证失败' : '请从项目中心进入'
  const desc =
    status === 'forbidden'
      ? '当前账号没有可访问的 OPS 页面，请联系管理员开通查看权限。'
      : status === 'failed'
        ? 'OPS 登录凭据校验失败或已过期，请返回项目中心重新打开。'
        : '你尚未登录 OPS 运维平台。请先在项目中心完成登录并点击入口进入。'

  return (
    <main className="gate-page">
      <div className="gate-shell">
        <section className="gate-card" aria-labelledby="gate-heading">
          <div className="gate-brand">
            <div className="gate-logo"><Logo size={24} /></div>
            <div className="gate-brand-text">
              <b>GoTree · 运维平台</b>
              <span>容器编排、主机与自动化发布中心</span>
            </div>
          </div>
          <div className="gate-body">
            <div className="gate-badge" aria-hidden="true">
              <AppstoreOutlined />
            </div>
            <h1 id="gate-heading">{title}</h1>
            <p className="gate-desc">{desc}</p>
            <ol className="gate-steps">
              <li><span>1</span>前往项目中心并登录管理员账号</li>
              <li><span>2</span>点击「OPS 运维平台」入口自动完成单点登录</li>
            </ol>
            <div className="gate-actions">
              {center ? (
                <a className="gate-primary" href={center} rel="noreferrer">
                  <span>返回项目中心</span>
                  <ArrowRightOutlined />
                </a>
              ) : (
                <button type="button" className="gate-secondary" onClick={() => location.reload()}>
                  <ReloadOutlined />
                  <span>重新加载</span>
                </button>
              )}
            </div>
          </div>
        </section>
        <p className="gate-foot">GoTree 统一管理平台 · 如无目标权限请联系超级管理员</p>
      </div>
    </main>
  )
}

const WorkspaceLayout = observer(function WorkspaceLayout({ c }: Props) {
  const [collapsed, setCollapsed] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1000px)')
    const onResize = () => {
      if (media.matches) setMenuOpen(false)
    }
    media.addEventListener('change', onResize)
    return () => media.removeEventListener('change', onResize)
  }, [])

  return (
    <div className={collapsed ? 'workspace-shell is-compact' : 'workspace-shell'}>
      <aside className="work-rail">
        <RailBrand />
        {!menuOpen && <OpsMenu c={c} collapsed={collapsed} />}
        <button
          type="button"
          className="rail-fold"
          aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
          onClick={() => setCollapsed(!collapsed)}
        >
          {collapsed ? <MenuUnfoldOutlined /> : <><MenuFoldOutlined />收起侧栏</>}
        </button>
      </aside>
      <main>
        <Navigation c={c} showMenu={() => setMenuOpen(true)} />
        <article>
          <Workspace c={c} />
        </article>
      </main>
      {menuOpen && (
        <Drawer
          open
          placement="left"
          width={266}
          title={<RailBrand />}
          rootClassName="rail-drawer"
          styles={{ body: { padding: 0 } }}
          onClose={() => setMenuOpen(false)}
        >
          <OpsMenu c={c} onNavigate={() => setMenuOpen(false)} />
        </Drawer>
      )}
    </div>
  )
})

const App = observer(function App({ c }: Props) {
  if (c.page === 'login') return <LoginGate />
  return <WorkspaceLayout c={c} />
})

export default App
