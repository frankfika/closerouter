import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Box,
  CircleDollarSign,
  Cloud,
  Cpu,
  Database,
  Gauge,
  HardDrive,
  RefreshCw,
  Route,
  Server,
  TriangleAlert,
  Zap,
} from 'lucide-react'
import { ApiError, DashboardData, Deployment, fetchDashboard, Provider, setAdminToken, TokenBreakdown } from './api'

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; data: DashboardData }
  | { status: 'error'; message: string; code?: number }

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const integer = new Intl.NumberFormat('en')

function formatTokens(value: number) {
  return value < 1_000 ? integer.format(value) : compact.format(value)
}

function formatMoney(value: number, currency: string) {
  return new Intl.NumberFormat('en', {
    style: 'currency',
    currency: currency || 'USD',
    minimumFractionDigits: value > 0 && value < 1 ? 3 : 2,
    maximumFractionDigits: value > 0 && value < 1 ? 4 : 2,
  }).format(value)
}

function formatTime(value?: string) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const elapsed = Date.now() - date.getTime()
  if (elapsed >= 0 && elapsed < 60_000) return 'just now'
  if (elapsed >= 0 && elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m ago`
  if (elapsed >= 0 && elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h ago`
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
}

function isLocal(locality: string) {
  return locality === 'local' || locality === 'same_host' || locality === 'lan'
}

function StatusDot({ status }: { status: string }) {
  const normalized = status.toLowerCase()
  const tone = ['healthy', 'online', 'succeeded', 'available'].includes(normalized)
    ? 'good'
    : ['degraded', 'warning', 'pending'].includes(normalized)
      ? 'warn'
      : ['offline', 'failed', 'error', 'unavailable'].includes(normalized)
        ? 'bad'
        : 'quiet'
  return <span className={`status-dot ${tone}`} aria-label={status} />
}

function BrandMark() {
  return (
    <div className="brand-mark" aria-hidden="true">
      <ArrowDownRight size={15} strokeWidth={2.5} />
      <ArrowUpRight size={15} strokeWidth={2.5} />
    </div>
  )
}

function Skeleton() {
  return (
    <main className="content" aria-label="Loading dashboard">
      <div className="page-heading skeleton-heading"><span /><span /></div>
      <div className="metric-grid">
        {[0, 1, 2, 3].map((item) => <div className="metric-card skeleton-block" key={item} />)}
      </div>
      <div className="primary-grid">
        <div className="panel skeleton-panel" />
        <div className="panel skeleton-panel" />
      </div>
      <div className="panel skeleton-table" />
    </main>
  )
}

function ErrorState({ message, code, onRetry }: { message: string; code?: number; onRetry: () => void }) {
  const [token, setToken] = useState('')
  const needsAuth = code === 401
  const connect = (event: React.FormEvent) => {
    event.preventDefault()
    if (!token.trim()) return
    setAdminToken(token)
    onRetry()
  }
  return (
    <main className="content state-wrap">
      <div className="state-card">
        <div className={`state-icon ${needsAuth ? 'auth' : 'error'}`}>{needsAuth ? <Route size={24} /> : <TriangleAlert size={24} />}</div>
        <p className="eyebrow">{needsAuth ? 'Administrator access' : 'Connection interrupted'}</p>
        <h1>{needsAuth ? 'Connect to CloseRouter' : 'CloseRouter is unavailable'}</h1>
        <p>{needsAuth ? 'Enter the administrator token configured on this CloseRouter instance. It is kept only for this browser session.' : message}</p>
        {needsAuth ? (
          <form className="token-form" onSubmit={connect}>
            <input aria-label="Administrator token" autoComplete="current-password" autoFocus onChange={(event) => setToken(event.target.value)} placeholder="Administrator token" type="password" value={token} />
            <button className="button primary" disabled={!token.trim()} type="submit">Connect <ArrowUpRight size={15} /></button>
          </form>
        ) : <button className="button primary" onClick={onRetry}><RefreshCw size={15} /> Try again</button>}
        {!needsAuth && <code>GET /admin/v1/usage/summary</code>}
      </div>
    </main>
  )
}

function MetricCard({ icon, label, value, note }: { icon: React.ReactNode; label: string; value: string; note: string }) {
  return (
    <article className="metric-card">
      <div className="metric-top"><span className="metric-icon">{icon}</span><span>{label}</span></div>
      <strong>{value}</strong>
      <small>{note}</small>
    </article>
  )
}

function UsageSplit({ local, cloud }: { local: number; cloud: number }) {
  const total = local + cloud
  const localPercent = total ? Math.round((local / total) * 100) : 0
  return (
    <section className="panel usage-panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Execution locality</p><h2>Cloud vs. local</h2></div>
        <span className="period-pill">All time</span>
      </div>
      {total === 0 ? (
        <div className="compact-empty">
          <div className="empty-orbit"><Route size={22} /></div>
          <div><strong>No routed traffic yet</strong><p>Your first request will show where inference happened.</p></div>
        </div>
      ) : (
        <div className="usage-content">
          <div className="donut" style={{ '--local-angle': `${localPercent * 3.6}deg` } as React.CSSProperties}>
            <div><strong>{localPercent}%</strong><span>local</span></div>
          </div>
          <div className="split-legend">
            <div><span className="legend-swatch local" /><div><small>On your hardware</small><strong>{integer.format(local)}</strong></div></div>
            <div><span className="legend-swatch cloud" /><div><small>Cloud providers</small><strong>{integer.format(cloud)}</strong></div></div>
          </div>
        </div>
      )}
    </section>
  )
}

function UsageRows({ rows, empty }: { rows: TokenBreakdown[]; empty: string }) {
  if (rows.length === 0) return <p className="monthly-empty">{empty}</p>
  return (
    <div className="monthly-rows">
      {rows.map((row) => (
        <div className="monthly-row" key={row.id ?? row.name}>
          <div><strong>{row.name}</strong><small>{integer.format(row.requests)} requests · {integer.format(row.attempts)} attempts</small></div>
          <div className="token-columns">
            <span><small>Input</small>{formatTokens(row.inputTokens)}</span>
            <span><small>Output</small>{formatTokens(row.outputTokens)}</span>
            <strong>{formatTokens(row.totalTokens)}</strong>
          </div>
        </div>
      ))}
    </div>
  )
}

function MonthlyLedger({ data }: { data: DashboardData['monthly'] }) {
  const monthLabel = data.month
    ? new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(new Date(`${data.month}-01T00:00:00`))
    : 'This month'
  return (
    <section className="panel monthly-panel">
      <div className="panel-heading monthly-heading">
        <div><p className="eyebrow">Monthly token ledger</p><h2>{monthLabel}</h2></div>
        <div className="monthly-total"><small>Total tokens</small><strong>{formatTokens(data.totals.totalTokens)}</strong></div>
      </div>
      <div className="token-summary">
        <span><small>Input</small><strong>{formatTokens(data.totals.inputTokens)}</strong></span>
        <span><small>Output</small><strong>{formatTokens(data.totals.outputTokens)}</strong></span>
        <span><small>Reasoning</small><strong>{formatTokens(data.totals.reasoningTokens)}</strong></span>
        <span><small>Cache read</small><strong>{formatTokens(data.totals.cacheReadTokens)}</strong></span>
      </div>
      <div className="monthly-groups">
        <div><h3>Provider APIs</h3><UsageRows rows={data.byProvider} empty="No provider usage this month." /></div>
        <div><h3>Access keys</h3><UsageRows rows={data.byVirtualKey} empty="No API key usage this month." /></div>
      </div>
    </section>
  )
}

function Infrastructure({ providers, deployments }: { providers: Provider[]; deployments: Deployment[] }) {
  const rows = useMemo(() => providers.map((provider) => {
    const models = deployments.filter((model) => model.providerId === provider.id)
    const healthy = models.filter((model) => model.available && ['healthy', 'online', 'unknown'].includes(model.health)).length
    const status = provider.enabled ? provider.health : 'disabled'
    return { provider, models, healthy, status }
  }), [providers, deployments])

  return (
    <section className="panel infrastructure-panel" id="models">
      <div className="panel-heading">
        <div><p className="eyebrow">Live inventory</p><h2>Providers & models</h2></div>
        <span className="count-label">{deployments.length} models</span>
      </div>
      {rows.length === 0 ? (
        <div className="compact-empty table-empty">
          <div className="empty-orbit"><Server size={22} /></div>
          <div><strong>No providers connected</strong><p>Add a cloud API or local runtime to populate the catalog.</p></div>
        </div>
      ) : (
        <div className="table-scroll">
          <table>
            <thead><tr><th>Provider</th><th>Locality</th><th>Models</th><th>Health</th><th>Last check</th></tr></thead>
            <tbody>{rows.map(({ provider, models, healthy, status }) => (
              <tr key={provider.id}>
                <td><div className="provider-cell"><span className="provider-glyph">{isLocal(provider.locality) ? <Cpu size={15} /> : <Cloud size={15} />}</span><div><strong>{provider.name}</strong><small>{provider.kind}</small></div></div></td>
                <td><span className={`locality-badge ${isLocal(provider.locality) ? 'local' : 'cloud'}`}>{isLocal(provider.locality) ? 'Local' : 'Cloud'}</span></td>
                <td><strong className="model-count">{models.length || provider.modelCount}</strong><small className="healthy-count">{healthy || '—'} ready</small></td>
                <td><span className="health-label"><StatusDot status={status} />{status}</span></td>
                <td className="muted-cell">{formatTime(provider.lastCheckedAt)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function RecentRequests({ data }: { data: DashboardData['requests'] }) {
  return (
    <section className="panel requests-panel" id="ledger">
      <div className="panel-heading">
        <div><p className="eyebrow">Ledger entries</p><h2>Recent requests</h2></div>
        <span className="live-label"><span /> live</span>
      </div>
      {data.length === 0 ? (
        <div className="compact-empty requests-empty">
          <div className="empty-orbit"><Database size={22} /></div>
          <div><strong>The ledger is clean</strong><p>Metadata from routed requests will appear here. Prompt content stays private.</p></div>
        </div>
      ) : (
        <div className="request-list">
          {data.map((request) => (
            <article className="request-row" key={request.id}>
              <span className={`request-route ${isLocal(request.locality) ? 'local' : 'cloud'}`}>{isLocal(request.locality) ? <HardDrive size={15} /> : <Cloud size={15} />}</span>
              <div className="request-main"><strong>{request.requestedModel}</strong><small>{request.providerName ?? request.resolvedModel ?? 'Automatic routing'}</small></div>
              <div className="request-stat"><strong>{formatTokens(request.totalTokens)}</strong><small>tokens</small></div>
              <div className="request-stat desktop-stat"><strong>{request.latencyMs ? `${(request.latencyMs / 1000).toFixed(1)}s` : '—'}</strong><small>latency</small></div>
              <div className="request-status"><span><StatusDot status={request.status} />{request.status}</span><small>{formatTime(request.createdAt)}</small></div>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}

function Dashboard({ data, refresh, refreshing }: { data: DashboardData; refresh: () => void; refreshing: boolean }) {
  const { summary, providers, deployments, requests } = data
  const successRate = summary.requests ? (summary.successfulRequests / summary.requests) * 100 : 0
  const onlineModels = deployments.filter((model) => model.available).length
  return (
    <main className="content" id="overview">
      <div className="page-heading">
        <div><h1>Overview</h1><p className="heading-copy">Usage across cloud providers and local models.</p></div>
        <button className="button secondary" onClick={refresh} disabled={refreshing}><RefreshCw className={refreshing ? 'spin' : ''} size={15} /> Refresh</button>
      </div>
      <div className="metric-grid">
        <MetricCard icon={<Activity size={16} />} label="Requests" value={integer.format(summary.requests)} note={`${successRate.toFixed(summary.requests ? 1 : 0)}% completed`} />
        <MetricCard icon={<Zap size={16} />} label="Tokens routed" value={formatTokens(summary.totalTokens)} note={`${formatTokens(summary.inputTokens)} in · ${formatTokens(summary.outputTokens)} out`} />
        <MetricCard icon={<CircleDollarSign size={16} />} label="Cloud spend" value={formatMoney(summary.estimatedCost, summary.currency)} note="Estimated from recorded usage" />
        <MetricCard icon={<Gauge size={16} />} label="Models online" value={integer.format(onlineModels)} note={`Across ${integer.format(providers.length)} providers`} />
      </div>
      <MonthlyLedger data={data.monthly} />
      <div className="primary-grid">
        <UsageSplit local={summary.localRequests} cloud={summary.cloudRequests} />
        <Infrastructure providers={providers} deployments={deployments} />
      </div>
      <RecentRequests data={requests} />
      <footer><span><Box size={13} /> Request metadata stays on this machine.</span></footer>
    </main>
  )
}

export default function App() {
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true)
    else setState({ status: 'loading' })
    try {
      const data = await fetchDashboard()
      setState({ status: 'ready', data })
    } catch (error) {
      setState({
        status: 'error',
        message: error instanceof Error ? error.message : 'CloseRouter did not return a readable response.',
        code: error instanceof ApiError ? error.status : undefined,
      })
    } finally {
      setRefreshing(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-inner">
          <a className="brand" href="/" aria-label="CloseRouter dashboard"><BrandMark /><span>close<strong>router</strong></span></a>
          <nav aria-label="Main navigation">
            <a className="nav-item active" href="#overview">Overview</a>
            <a className="nav-item" href="#models">Models</a>
            <a className="nav-item" href="#ledger">Ledger</a>
          </nav>
          <div className="system-state"><span className="pulse-dot" /><div><strong>Local</strong><small>127.0.0.1</small></div></div>
        </div>
      </header>
      {state.status === 'loading' && <Skeleton />}
      {state.status === 'error' && <ErrorState code={state.code} message={state.message} onRetry={() => void load()} />}
      {state.status === 'ready' && <Dashboard data={state.data} refresh={() => void load(true)} refreshing={refreshing} />}
    </div>
  )
}
