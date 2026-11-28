import { ThemeSwitch } from './ThemeSwitch';
import { getLocale, t } from '../i18n';
import { ChoiceSelect } from './ChoiceSelect';
import { secureUuid } from '../lib/uuid';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  ChartBar,
  UsersThree,
  GearSix,
  Stack,
  SlidersHorizontal,
  Receipt,
  Plus,
  Copy,
  MagnifyingGlass,
  ArrowClockwise,
  ChatCircleDots,
} from '@phosphor-icons/react';
import { api, ApiError, errorMessage, formatDate, jsonRequest, settingsErrorMessage } from '../lib/api';
import { Busy, IconButton, InlineError, Modal } from './Ui';
import { StatusMark } from './StatusMark';
import { CheckControl } from './CheckControl';
import { SquishSwitch } from './control-motion';
import { FeatureSkeleton } from './DeferredFeature';
import { OpsReadCoordinator } from './ops-read';
import type { Asset, Project, PublicConfig } from '../lib/types';
import { Disclosure, OptionChips, ValueSlider } from './Controls';
import type { ImageCapabilities } from '../ai/types';
import { OPENAI_SPECIALIST_OPERATIONS, type OpenAISpecialistOperation } from '@ai-xiutu/contracts';
import type { AIOperation } from '../ai/types';
import { specialistTaskLabels } from '../ai/SpecialistOptions';
import { QuotaManager } from './QuotaManager';
import { SupportOps } from './SupportOps';
import { UsageDashboard } from '../usage/UsageDashboard';
import { useUsageResource } from '../usage/useUsageResource';
import { MotionDetails } from '../motion/Presence';
import { AssistantOpsPanel } from './AssistantOpsPanel';
import { UnknownJobsPanel } from './UnknownJobsPanel';
import { opsModelFields, auditLabels } from './ops-model-fields';
import { OpsAccountActions, type OpsAccount } from './OpsAccountActions';
import './ops-surface.css';

type OpsTab =
  | 'overview'
  | 'users'
  | 'config'
  | 'support'
  | 'plans'
  | 'models'
  | 'assistant'
  | 'quota'
  | 'audit'
  | 'usage'
  | 'reconciliation';
type ModelConfig = {
  id: string;
  version: number;
  label: string;
  provider: 'qwen' | 'ark' | 'openai';
  operations: AIOperation[];
  enabled: boolean;
  minWidth: number;
  maxWidth: number;
  minHeight: number;
  maxHeight: number;
  maxOutputs: number;
  unitCost: number;
  allowedQualities: string[];
  pointsPerPlan?: number;
  imageUnitCosts?: Record<string, number>;
  runtimeAvailable?: boolean;
  runtimeReason?: string | null;
  parameterCapabilities?: ImageCapabilities;
};
type ProviderCatalogItem = {
  id: string;
  label: string;
  provider: 'openai';
  operation?: 'generate-image' | 'transcribe' | OpenAISpecialistOperation;
  providerReady: boolean;
  accountVerified: false;
  maxDimension: number;
  parameterCapabilities?: ImageCapabilities;
};
type Plan = {
  id: string;
  version: number;
  name: string;
  units: number;
  priceCents: number;
  expiresAfterDays: number | null;
  active: boolean;
  kind: 'credits' | 'subscription';
  description: string;
  benefits: string[];
};
const emptyPlan = {
  name: '',
  units: 1000,
  priceCents: 0,
  expiresAfterDays: null,
  active: false,
  kind: 'credits',
  description: '',
  benefits: [],
} satisfies Omit<Plan, 'id' | 'version'>;
type Config = {
  revision: string;
  brand: PublicConfig['brand'];
  registrationMode: 'open' | 'invite';
  quota: { freeUnits: number };
  sharingDefaults?: unknown;
};
type Audit = {
  detail?: { reason?: string };
  id: string;
  action?: string;
  type?: string;
  reason?: string;
  actorId?: string;
  targetType?: string;
  targetId?: string;
  createdAt: string;
  entityId?: string;
  details?: Record<string, unknown>;
};
type Overview = {
  counts: Record<string, number>;
  pointTotals: Record<string, number>;
  capabilities: Record<string, unknown>;
};
const overviewMetrics = {
  users: '注册用户', spaces: '创作空间', projects: '项目', assets: '素材', artworks: '作品', jobs: 'AI任务',
} as const;
type OverviewMetric = keyof typeof overviewMetrics;

function OverviewBreakdown({ metric, close }: { metric: Exclude<OverviewMetric, 'users'>; close: () => void }) {
  const snapshot = useUsageResource<{ groups: { kind: string; count: number }[] }>(
    `/ops/overview/breakdown?metric=${metric}`, 'ops-overview', '',
  );
  const labels: Record<string, string> = {
    personal: '个人空间', team: '团队空间', queued: '等待中', running: '执行中', completed: '已完成',
    failed: '失败', cancelled: '已取消', unknown: '结果待核验',
  };
  return <Modal title={t(overviewMetrics[metric])} className="studio-dialog ops-breakdown" onClose={close}>
    {snapshot.loading && <Busy label={t('正在读取')} />}
    <InlineError message={snapshot.error} />
    {snapshot.data?.groups.length ? <dl className="ops-breakdown-rows">
      {snapshot.data.groups.map(({ kind, count }) => <div key={kind}>
        <dt>{t(labels[kind] ?? kind)}</dt><dd>{count.toLocaleString(getLocale())}</dd>
      </div>)}
    </dl> : snapshot.data && <p className="quiet-copy">{t('暂无记录')}</p>}
  </Modal>;
}
type OpsReadResult =
  | { tab: 'overview'; overview: Overview }
  | { tab: 'users'; users: OpsAccount[]; canManageAccounts: boolean }
  | { tab: 'config'; config: Config; projects: Project[] }
  | { tab: 'plans'; plans: Plan[] }
  | { tab: 'models'; models: ModelConfig[]; catalog: ProviderCatalogItem[] }
  | { tab: 'audit'; entries: Audit[]; nextCursor: string | null }
  | { tab: 'independent' };
const tabs: { id: OpsTab; label: string; icon: React.ReactNode }[] = [
  { id: 'overview', label: '运行概览', icon: <ChartBar size={19} /> },
  { id: 'users', label: '用户管理', icon: <UsersThree size={19} /> },
  { id: 'config', label: '站点与注册', icon: <GearSix size={19} /> },
  { id: 'plans', label: '权益套餐', icon: <Stack size={19} /> },
  { id: 'support', label: '赞赏与兑换', icon: <Receipt size={19} /> },
  { id: 'models', label: '模型能力', icon: <SlidersHorizontal size={19} /> },
  { id: 'assistant', label: '语音与协作模型', icon: <ChatCircleDots size={19} /> },
  { id: 'quota', label: '额度调整', icon: <Plus size={19} /> },
  { id: 'usage', label: '用量账本', icon: <ChartBar size={19} /> },
  { id: 'reconciliation', label: '生成任务核验', icon: <Receipt size={19} /> },
  { id: 'audit', label: '操作审计', icon: <Receipt size={19} /> },
];
export function OpsDashboard({
  onBack,
  onConfigChanged,
}: {
  onBack: () => void;
  onConfigChanged: () => void;
}) {
  const [tab, setTab] = useState<OpsTab>('overview');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);
  const [readReady, setReadReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [users, setUsers] = useState<OpsAccount[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const selectedUser = users.find((user) => user.id === selectedUserId);
  const [accountFormOpen, setAccountFormOpen] = useState(false);
  const [metric, setMetric] = useState<Exclude<OverviewMetric, 'users'> | null>(null);
  const [canManageAccounts, setCanManageAccounts] = useState(false);
  const [query, setQuery] = useState('');
  const [config, setConfig] = useState<Config | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [modelSearch, setModelSearch] = useState('');
  const [modelPage, setModelPage] = useState(0);
  const modelQuery = modelSearch.trim().toLowerCase();
  const matchingModels = models.filter((model) =>
    model.id.toLowerCase().includes(modelQuery) || model.label.toLowerCase().includes(modelQuery));
  const modelLastPage = Math.max(0, Math.ceil(matchingModels.length / 8) - 1);
  const catalogPage = Math.min(modelPage, modelLastPage);
  const [providerCatalog, setProviderCatalog] = useState<ProviderCatalogItem[]>([]);
  const [entries, setEntries] = useState<Audit[]>([]);
  const [auditPages, setAuditPages] = useState<(string | null)[]>([null]);
  const [auditNext, setAuditNext] = useState<string | null>(null);
  const auditCursor = auditPages.at(-1) ?? null;
  const [reason, setReason] = useState('');
  const [invite, setInvite] = useState('');
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [spaceId, setSpaceId] = useState('');
  const [units, setUnits] = useState(200);
  const [adjustKey, setAdjustKey] = useState(() => secureUuid());
  const [planDraft, setPlanDraft] = useState<Omit<Plan, 'id' | 'version'>>(emptyPlan);
  const [planEditing, setPlanEditing] = useState<Pick<Plan, 'id' | 'version'> | null>(null);
  const [planBenefits, setPlanBenefits] = useState('');
  const [planFormOpen, setPlanFormOpen] = useState(false);
  const modelForm = useRef<HTMLFormElement>(null);
  const [modelEdit, setModelEdit] = useState<(ModelConfig & { baseId?: string }) | null>(null);
  const modelFields = modelEdit
    ? opsModelFields(
        modelEdit,
        providerCatalog.find((model) => model.id === modelEdit.id)?.parameterCapabilities,
      )
    : null;
  useEffect(() => {
    modelForm.current?.scrollIntoView({ block: 'nearest' });
  }, [modelEdit?.baseId, Boolean(modelEdit)]);
  const [managedProjects, setManagedProjects] = useState<Project[]>([]);
  const [logoProject, setLogoProject] = useState('');
  const [reader] = useState(() => new OpsReadCoordinator());
  const opsBody = useRef<HTMLElement>(null);
  const mounted = useRef(false);
  const actionPending = useRef(false);
  const logoUploadOwner = useRef(0);
  const currentTab = useRef(tab);
  const currentQuery = useRef(query);
  currentTab.current = tab;
  currentQuery.current = query;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      reader.cancel();
    };
  }, [reader]);
  const load = useCallback(
    async (search = currentQuery.current, successMessage?: string) => {
      if (!mounted.current || currentTab.current !== tab) return;
      setLoading(true);
      setReadReady(false);
      setError(null);
      await reader.run(
        { tab, query: search },
        async (scope, signal): Promise<OpsReadResult> => {
          if (scope.tab === 'overview')
            return { tab: 'overview', overview: await api<Overview>('/ops/overview', { signal }) };
          if (scope.tab === 'users') {
            const accounts = await api<{ users: OpsAccount[]; canManageAccounts: boolean }>(
              `/ops/users?query=${encodeURIComponent(scope.query)}`,
              { signal },
            );
            return { tab: 'users', ...accounts };
          }
          if (scope.tab === 'config') {
            const [nextConfig, projects] = await Promise.allSettled([
              api<Config>('/ops/config', { signal }),
              api<{ projects: Project[] }>('/projects', { signal }),
            ]);
            if (nextConfig.status === 'rejected') throw nextConfig.reason;
            return { tab: 'config', config: nextConfig.value,
              projects: projects.status === 'fulfilled' ? projects.value.projects : [] };
          }
          if (scope.tab === 'plans')
            return {
              tab: 'plans',
              plans: (await api<{ plans: Plan[] }>('/ops/plans', { signal })).plans,
            };
          if (scope.tab === 'models') {
            const result = await api<{
              models: ModelConfig[];
              providerModelCatalog?: ProviderCatalogItem[];
            }>('/ops/models', { signal });
            return {
              tab: 'models',
              models: result.models,
              catalog: result.providerModelCatalog ?? [],
            };
          }
          if (scope.tab === 'audit')
            return {
              tab: 'audit',
              ...(await api<{ entries: Audit[]; nextCursor: string | null }>(
                '/ops/audit?limit=10' + (auditCursor ? '&before=' + encodeURIComponent(auditCursor) : ''),
                { signal },
              )),
            };
          return { tab: 'independent' };
        },
        {
          current: (scope) => mounted.current && currentTab.current === scope.tab,
          value(result) {
            setReadReady(true);
            if (result.tab === 'overview') setOverview(result.overview);
            else if (result.tab === 'users') {
              setUsers(result.users);
              setCanManageAccounts(result.canManageAccounts);
            }
            else if (result.tab === 'plans') setPlans(result.plans);
            else if (result.tab === 'audit') {
              setEntries(result.entries);
              setAuditNext(result.nextCursor);
            }
            else if (result.tab === 'models') {
              setModels(result.models);
              setProviderCatalog(result.catalog);
            } else if (result.tab === 'config') {
              const managed = result.projects.filter((project) =>
                ['owner', 'admin'].includes(project.role),
              );
              setConfig(result.config);
              setManagedProjects(managed);
              setLogoProject((current) =>
                managed.some((project) => project.id === current)
                  ? current
                  : (managed[0]?.id ?? ''),
              );
            }
            if (successMessage) setSuccess(successMessage);
          },
          error: (failure) => setError(errorMessage(failure)),
          settled: () => setLoading(false),
        },
      );
    },
    [tab, reader, auditCursor],
  );
  useEffect(() => {
    void load();
    setReason('');
    setSuccess('');
    return () => reader.cancel();
  }, [load, reader]);
  async function action(work: () => Promise<unknown>, message: string, reload = true) {
    if (actionPending.current) return;
    actionPending.current = true;
    setBusy(true);
    setError(null);
    setSuccess('');
    try {
      await work();
      if (mounted.current && currentTab.current === tab) {
        setSuccess(message);
        if (reload) await load();
      }
    } catch (e) {
      if (mounted.current && currentTab.current === tab) setError(settingsErrorMessage(e));
    } finally {
      actionPending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const reasonField = (
    <label className="ops-save-reason">
      {t('操作原因')}
      <input
        value={reason}
        onInvalid={(event) => {
          if (reason.trim().length < 3)
            event.currentTarget.setCustomValidity(t('请填写操作原因，至少 3 个字符。'));
        }}
        onChange={(e) => {
          e.currentTarget.setCustomValidity('');
          setReason(e.target.value);
        }}
        placeholder={t('写明调整依据，作为审计记录')}
        minLength={3}
        maxLength={500}
        required
      />
    </label>
  );
  function validateReason(event: FormEvent<HTMLFormElement>) {
    if (reason.trim().length >= 3) return true;
    const field = event.currentTarget.querySelector<HTMLInputElement>('.ops-save-reason input');
    field?.setCustomValidity(t('请填写操作原因，至少 3 个字符。'));
    field?.reportValidity();
    return false;
  }
  function selectTab(next: OpsTab) {
    if (next === tab) return;
    logoUploadOwner.current++;
    setSelectedUserId(null);
    setMetric(null);
    setAccountFormOpen(false);
    setPlanFormOpen(false);
    if (next === 'audit') setAuditPages([null]);
    reader.cancel();
    setLoading(true);
    setTab(next);
  }
  return (
    <div className="ops-layout">
      <aside className="ops-sidebar" data-motion="ops-navigation">
        <button className="text-button" onClick={onBack}>
          <ArrowLeft size={18} />
          {t('返回创作')}
        </button>
        <nav aria-label={t('运营功能')}>
          {tabs.map((item) => (
            <button
              key={item.id}
              data-ops-nav={item.id}
              aria-current={tab === item.id ? 'page' : undefined}
              className={tab === item.id ? 'selected' : ''}
              onClick={() => selectTab(item.id)}
            >
              {item.icon}
              {t(item.label)}
            </button>
          ))}
        </nav>
        <ChoiceSelect
          className="ops-mobile-nav"
          ariaLabel={t('运营功能')}
          value={tab}
          size="compact"
          options={tabs.map((item) => ({ value: item.id, label: t(item.label) }))}
          onValueChange={selectTab}
        />
      </aside>
      <main
        className="ops-content" ref={opsBody}
        data-ops-tab={tab}
        data-read-state={loading ? 'loading' : readReady ? 'ready' : 'error'}
        aria-busy={loading}
      >
        <header className="ops-page-heading">
          <h1>{t(tabs.find((item) => item.id === tab)?.label ?? '')}</h1>
          <div className="ops-content-actions">
            <ThemeSwitch />
            <IconButton label={t('刷新管理数据')} onClick={() => void load()}>
              <ArrowClockwise size={21} />
            </IconButton>
          </div>
        </header>
        <InlineError message={tab === 'models' && modelEdit ? null : error} />
        {success && (
          <div className="success-note" role="status">
            <StatusMark state="done" size="small" label={t(success)} />
          </div>
        )}
        {tab === 'users' && (
          <form
            className="search-form"
            onSubmit={(event) => {
              event.preventDefault();
              setSuccess('');
              setSelectedUserId(null);
              void load(query, '已更新搜索结果');
            }}
          >
            <MagnifyingGlass size={19} />
            <input
              aria-label={t('查找用户')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('搜索手机号或昵称')}
            />
            <button className="button button-secondary" disabled={busy}>
              {t('查询')}
            </button>
          </form>
        )}
        {loading ? (
          <FeatureSkeleton
            profile={
              tab === 'overview'
                ? 'operations'
                : tab === 'config'
                  ? 'panel'
                  : tab === 'usage'
                    ? 'usage'
                    : 'table'
            }
            label={t('读取真实数据')}
            compact
          />
        ) : readReady ? (
          <>
            {tab === 'overview' && overview && (
              <>
                <div className="ops-overview-cards">
                  {(Object.keys(overviewMetrics) as OverviewMetric[]).map((key) => (
                    <button type="button" key={key} data-ops-metric={key}
                      onClick={() => key === 'users' ? selectTab('users') : setMetric(key)}>
                      <span>{t(overviewMetrics[key])}</span>
                      <ArrowUpRight size={16} aria-hidden="true" />
                      <strong>{overview.counts[key]?.toLocaleString(getLocale()) ?? '—'}</strong>
                    </button>
                  ))}
                </div>
                {metric && <OverviewBreakdown key={metric} metric={metric} close={() => setMetric(null)} />}
                <section className="surface ops-section">
                  <h2>{t('服务能力')}</h2>
                  <div className="capability-list">
                    {Object.entries(overview.capabilities)
                      .filter(([, value]) => typeof value === 'boolean')
                      .map(([key, value]) => (
                        <div key={key}>
                          <span>
                            {{
                              smsConfigured: t('短信验证码'),
                              providerConfigured: t('模型服务配置'),
                              moderationConfigured: t('内容审核配置'),
                              aiConfigured: t('AI执行'),
                              paymentConfigured: t('在线收款'),
                              imageGenerationConfigured: t('图像生成'),
                            }[key] ?? key}
                          </span>
                          <span className="ops-capability-state" data-enabled={value}>
                            {value ? t('已启用 / 已配置') : t('未启用')}
                          </span>
                        </div>
                      ))}
                  </div>
                </section>
              </>
            )}
            {tab === 'users' && (
              <>
                <div className="surface ops-section">
                  <div className="section-heading">
                    <h2>{t('用户列表')}</h2>
                    <button type="button" className="button button-secondary" onClick={() => {
                      setReason(''); setError(null); setAccountFormOpen(true);
                    }}><Plus size={17} />{t('创建待验证用户')}</button>
                  </div>
                  <div className="ops-user-list">
                    {users.map((user) => (
                      <button type="button" className="ops-user-row" key={user.id}
                        onClick={() => { setReason(''); setError(null); setSelectedUserId(user.id); }}>
                        <div className="comment-avatar">{user.displayName.slice(0, 1)}</div>
                        <div>
                          <strong>{user.displayName}</strong>
                          <small>
                            {user.phoneMasked && <>{user.phoneMasked} · </>}
                            {t(user.managesAccounts ? '账号管理员' : user.isOperator ? '运营者' : '用户')}
                          </small>
                        </div>
                        <span className="soft-tag">
                          {t(user.status === 'closed' ? '已注销' : user.status === 'active'
                            ? '正常' : user.status === 'banned' ? '已限制' : '待短信验证')}
                        </span>
                        <ArrowUpRight size={16} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                  {!users.length && <p className="quiet-copy">{t('没有符合条件的用户。')}</p>}
                </div>
                {accountFormOpen && <Modal title={t('创建待验证用户')} profile="detail"
                  className="studio-dialog ops-side-detail" onClose={() => setAccountFormOpen(false)} canClose={() => !actionPending.current}>
                <form
                  className="stack-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!validateReason(e)) return;
                    void action(
                      async () => {
                        await api(
                          '/ops/users',
                          jsonRequest('POST', { phone, displayName: name, reason }),
                        );
                        setPhone(''); setName(''); setReason(''); setAccountFormOpen(false);
                      },
                      t('待验证用户已创建'),
                    );
                  }}
                >
                  <div className="field-grid">
                    <label>
                      {t('手机号')}
                      <input
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        required
                      />
                    </label>
                    <label>
                      {t('显示名称')}
                      <input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        required
                        maxLength={40}
                      />
                    </label>
                  </div>

                  {reasonField}
                  <InlineError message={error} />
                  <button
                    className="button button-secondary"
                    disabled={busy || reason.trim().length < 3}
                  >
                    {t('创建邀请账号')}
                  </button>
                </form>
                </Modal>}
              </>
            )}
            {tab === 'config' && config && (
              <form
                className="surface ops-section stack-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!validateReason(e)) return;
                  void action(async () => {
                    const saved = await api<Config>(
                      '/ops/config',
                      jsonRequest('PATCH', {
                        brand: {
                          name: config.brand.name,
                          tagline: config.brand.tagline,
                          logoAssetId: config.brand.logoAssetId ?? null,
                        },
                        registrationMode: config.registrationMode,
                        expectedRevision: config.revision,
                        quota: { freeUnits: config.quota.freeUnits },
                        reason,
                      }),
                    );
                    if (mounted.current && currentTab.current === 'config') setConfig(saved);
                    onConfigChanged();
                  }, t('配置已保存'), false);
                }}
              >
                <h2>{t('站点与周期权益')}</h2>
                <div className="field-grid">
                  <label>
                    {t('品牌名称')}
                    <input
                      value={config.brand.name}
                      onChange={(e) =>
                        setConfig({ ...config, brand: { ...config.brand, name: e.target.value } })
                      }
                      required
                      maxLength={24}
                    />
                  </label>
                  <label>
                    {t('注册方式')}
                    <ChoiceSelect
                      ariaLabel={t('注册方式')}
                      value={config.registrationMode}
                      onValueChange={(value) => setConfig({ ...config, registrationMode: value })}
                      options={[
                        { value: 'open', label: t('开放注册') },
                        { value: 'invite', label: t('仅限邀请码') },
                      ]}
                    />
                  </label>
                </div>
                <label>
                  {t('品牌说明')}
                  <input
                    value={config.brand.tagline}
                    onChange={(e) =>
                      setConfig({ ...config, brand: { ...config.brand, tagline: e.target.value } })
                    }
                    maxLength={120}
                  />
                </label>
                <div className="brand-logo-config">
                  <label>
                    {t('品牌图标（将公开显示）')}
                    {config.brand.logoUrl && (
                      <img
                        className="brand-logo-preview"
                        src={config.brand.logoUrl}
                        alt={t('待使用的品牌图标')}
                      />
                    )}
                    <ChoiceSelect
                      ariaLabel={t('品牌图标存放项目')}
                      value={logoProject}
                      onValueChange={setLogoProject}
                      placeholder={t('请先创建一个你管理的项目')}
                      disabled={!managedProjects.length}
                      options={managedProjects.map((project) => ({
                        value: project.id,
                        label: project.title,
                      }))}
                    />
                  </label>
                  <label className="logo-file-label">
                    {t('选择图标图片')}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      disabled={!logoProject || busy}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file || !logoProject) return;
                        const owner = ++logoUploadOwner.current;
                        const projectId = logoProject;
                        void action(
                          async () => {
                            const form = new FormData();
                            form.append('file', file);
                            const result = await api<{ asset: Asset }>(
                              `/projects/${projectId}/assets`,
                              { method: 'POST', body: form },
                            );
                            if (
                              !mounted.current ||
                              currentTab.current !== 'config' ||
                              owner !== logoUploadOwner.current
                            )
                              return;
                            setConfig((current) =>
                              current
                                ? {
                                    ...current,
                                    brand: {
                                      ...current.brand,
                                      logoAssetId: result.asset.id,
                                      logoUrl: result.asset.url,
                                    },
                                  }
                                : current,
                            );
                          },
                          t('图标已上传；点击保存配置后才公开显示。'),
                          false,
                        );
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="text-button"
                    disabled={!config.brand.logoAssetId}
                    onClick={() =>
                      setConfig({
                        ...config,
                        brand: { ...config.brand, logoAssetId: null, logoUrl: null },
                      })
                    }
                  >
                    {t('恢复默认图标')}
                  </button>
                  <p className="fine-print">
                    {t(
                      '图标将在登录页、导航和网站标签中公开。请使用你有权公开的标志，不要选择私人照片。',
                    )}
                  </p>
                </div>
                <label>
                  {t('每月免费服务点')}
                  <input
                    type="number"
                    min="0"
                    max="100000"
                    value={config.quota.freeUnits}
                    onChange={(e) =>
                      setConfig({ ...config, quota: { freeUnits: Number(e.target.value) } })
                    }
                    required
                  />
                </label>

                {reasonField}
                <button
                  className="button button-primary"
                  disabled={busy}
                >
                  {busy ? <Busy /> : t('保存配置')}
                </button>
                <div className="sidebar-divider" />
                <h2>{t('注册邀请码')}</h2>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy || reason.trim().length < 3}
                  onClick={() =>
                    void action(
                      async () => {
                        const v = await api<{ invitation: { code: string } }>(
                          '/ops/registration-invites',
                          jsonRequest('POST', { maxUses: 1, expiresInDays: 7, reason }),
                        );
                        setInvite(v.invitation.code);
                      },
                      t('已生成一个注册邀请码'),
                      false,
                    )
                  }
                >
                  {t('生成 7 天单次邀请码')}
                </button>
                {invite && (
                  <div className="generated-code">
                    <code>{invite}</code>
                    <IconButton
                      label={t('复制注册邀请码')}
                      onClick={() =>
                        navigator.clipboard
                          ? navigator.clipboard
                              .writeText(invite)
                              .catch(() => setError(t('请手动复制邀请码。')))
                          : setError(t('当前环境不能自动复制，请手动选择邀请码。'))
                      }
                    >
                      <Copy size={18} />
                    </IconButton>
                  </div>
                )}
              </form>
            )}
            {tab === 'plans' && (
              <>
                <section className="surface ops-section">
                  <div className="section-heading">
                    <h2>{t('套餐目录')}</h2>
                    <div className="ops-heading-actions">
                      <button type="button" className="text-button" onClick={() => selectTab('support')}>{t('管理赞赏码')}</button>
                      <button type="button" className="button button-primary" onClick={() => {
                        setPlanEditing(null); setPlanDraft(emptyPlan); setPlanBenefits(''); setReason(''); setError(null); setPlanFormOpen(true);
                      }}><Plus size={17} />{t('创建权益套餐')}</button>
                    </div>
                  </div>

                  {plans.map((plan) => (
                    <div className="plan-row" key={plan.id}>
                      <div>
                        <strong>{plan.name}</strong>
                        <small>
                          {plan.units} {t('点 ·')}{' '}
                          {plan.expiresAfterDays
                            ? t('{v0} 天有效', { v0: plan.expiresAfterDays })
                            : t('无自动到期')}{' '}
                          · V{plan.version ?? 1}
                        </small>
                      </div>
                      <strong>¥{(plan.priceCents / 100).toFixed(2)}</strong>
                      <span className="soft-tag">
                        {plan.active ? t('可用目录项') : t('未上架')}
                      </span>
                      <button className="text-button" disabled={busy} onClick={() => {
                        const { id, version, name, units, priceCents, expiresAfterDays, active, kind, description, benefits } = plan;
                        setPlanEditing({ id, version });
                        setPlanDraft({ name, units, priceCents, expiresAfterDays, active, kind, description, benefits });
                        setPlanBenefits(benefits.join('\n'));
                        setReason(''); setError(null); setPlanFormOpen(true);
                      }}>{t('编辑套餐')}</button>
                    </div>
                  ))}
                  {!plans.length && (
                    <p className="quiet-copy">{t('还没有权益套餐。')}</p>
                  )}
                </section>
                {planFormOpen && <Modal title={t(planEditing ? '编辑权益套餐' : '创建权益套餐')}
                  className="studio-dialog ops-side-detail" profile="detail" canClose={() => !actionPending.current}
                  onClose={() => setPlanFormOpen(false)}>
                <form
                  className="stack-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!validateReason(e)) return;
                    void action(async () => {
                      const body = { ...planDraft, benefits: planBenefits.split(/\r?\n/).map((line) => line.trim()).filter(Boolean), reason };
                      await (planEditing
                        ? api(`/ops/plans/${planEditing.id}`, jsonRequest('PATCH', { ...body, expectedVersion: planEditing.version }))
                        : api('/ops/plans', jsonRequest('POST', body)));
                      setPlanEditing(null);
                      setPlanDraft(emptyPlan);
                      setPlanBenefits('');
                      setPlanFormOpen(false);
                    }, t(planEditing ? '套餐新版本已保存' : '套餐目录已创建'));
                  }}
                >
                  <label>
                    {t('套餐名称')}
                    <input
                      value={planDraft.name}
                      onChange={(e) => setPlanDraft({ ...planDraft, name: e.target.value })}
                      required
                      maxLength={100}
                    />
                  </label>
                  <div className="field-grid">
                    <label>
                      {t('点数')}
                      <input
                        type="number"
                        min="1"
                        value={planDraft.units}
                        onChange={(e) =>
                          setPlanDraft({ ...planDraft, units: Number(e.target.value) })
                        }
                        required
                      />
                    </label>
                    <label>
                      {t('价格（元）')}
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={planDraft.priceCents / 100}
                        onChange={(e) =>
                          setPlanDraft({
                            ...planDraft,
                            priceCents: Math.round(Number(e.target.value) * 100),
                          })
                        }
                        required
                      />
                    </label>
                  </div>
                  <div className="field-grid">
                    <label>{t('套餐类型')}
                      <select value={planDraft.kind} onChange={(e) => setPlanDraft({ ...planDraft, kind: e.target.value as Plan['kind'] })}>
                        <option value="credits">{t('充值')}</option>
                        <option value="subscription">{t('订阅')}</option>
                      </select>
                    </label>
                    <SquishSwitch className="setting-switch" checked={planDraft.active}
                      disabled={busy} label={t('在用户端展示')}
                      onCheckedChange={(active) => setPlanDraft({ ...planDraft, active })} />
                  </div>
                  <MotionDetails className="ops-plan-options">
                    <summary>{t('有效期与权益说明')}</summary>
                    <div className="stack-form">
                      <label>{t('有效天数（空为不自动到期）')}
                        <input type="number" min={1} max={3650} value={planDraft.expiresAfterDays ?? ''}
                          onChange={(e) => setPlanDraft({ ...planDraft, expiresAfterDays: e.target.value ? Number(e.target.value) : null })} />
                      </label>
                      <label>{t('套餐说明')}
                        <textarea rows={2} value={planDraft.description} maxLength={400}
                          onChange={(e) => setPlanDraft({ ...planDraft, description: e.target.value })} />
                      </label>
                      <label>{t('套餐权益（每行一项）')}
                        <textarea rows={3} value={planBenefits} maxLength={1212}
                          onChange={(e) => setPlanBenefits(e.target.value)} />
                      </label>
                    </div>
                  </MotionDetails>
                  {reasonField}
                  <InlineError message={error} />
                  <div className="dialog-actions">
                    {planEditing && <button type="button" className="button button-secondary" disabled={busy} onClick={() => {
                      setPlanEditing(null);
                      setPlanDraft(emptyPlan);
                      setPlanBenefits('');
                      setPlanFormOpen(false);
                    }}>{t('取消编辑')}</button>}
                    <button className="button button-primary" disabled={busy}>
                      {t(planEditing ? '保存套餐' : '创建套餐')}
                    </button>
                  </div>
                </form>
                </Modal>}
              </>
            )}
            {tab === 'models' && (
              <div className="ops-model-workspace">
                <div className="surface ops-section ops-model-catalog">
                  <div className="section-heading">
                    <h2>{t('模型能力目录')}</h2>
                    <button
                      className="button button-secondary"
                      onClick={() =>
                        setModelEdit({
                          id: '',
                          version: 0,
                          label: '',
                          provider: 'qwen',
                          operations: ['edit-plan'],
                          enabled: false,
                          minWidth: 64,
                          maxWidth: 4096,
                          minHeight: 64,
                          maxHeight: 4096,
                          maxOutputs: 1,
                          unitCost: 1,
                          allowedQualities: ['auto'],
                        })
                      }
                    >
                      <Plus size={17} />
                      {t('添加模型')}
                    </button>
                  </div>

                  {!!providerCatalog.length && (
                    <Disclosure
                      title={t('从已核验的模型档案添加')}
                      summary={providerCatalog.length + t(' 个供应商标识')}
                      role="ops-content"
                    >
                      <label>
                        {t('选择模型档案')}
                        <ChoiceSelect
                          ariaLabel={t('供应商模型档案')}
                          value=""
                          disabled={busy}
                          onValueChange={(value) => {
                            const item = providerCatalog.find((model) => model.id === value);
                            if (!item) return;
                            const existing = models.find((model) => model.id === item.id);
                            setModelEdit(
                              existing
                                ? { ...existing, baseId: existing.id }
                                : {
                                    id: item.id,
                                    version: 0,
                                    label: item.label,
                                    provider: item.provider,
                                    operations: [item.operation ?? 'generate-image'],
                                    enabled: false,
                                    minWidth: 64,
                                    maxWidth: item.maxDimension,
                                    minHeight: 64,
                                    maxHeight: item.maxDimension,
                                    maxOutputs: 1,
                                    unitCost: 1,
                                    allowedQualities: [
                                      ...(item.parameterCapabilities?.quality.values ?? ['auto']),
                                    ],
                                  },
                            );
                          }}
                          options={[
                            { value: '', label: t('选择后填写服务点和运营范围') },
                            ...providerCatalog.map((item) => ({
                              value: item.id,
                              label: item.label,
                              description: item.providerReady
                                ? t('执行环境已配置')
                                : t('执行环境未配置'),
                            })),
                          ]}
                        />
                      </label>
                    </Disclosure>
                  )}
                  <input className="ops-model-search" type="search" aria-label={t('筛选模型 ID')}
                    placeholder={t('搜索模型名称或 ID')} value={modelSearch}
                    onChange={(event) => { setModelSearch(event.target.value); setModelPage(0); }} />
                  <div className="ops-task-model-list">
                  {matchingModels.slice(catalogPage * 8, (catalogPage + 1) * 8).map((model) => (
                    <button
                      className="model-row"
                      data-motion="ops-row"
                      aria-pressed={modelEdit?.baseId === model.id}
                      disabled={busy}
                      key={model.id}
                      onClick={() => setModelEdit({ ...model, baseId: model.id })}
                    >
                      <div>
                        <strong>{model.label || model.id}</strong>
                        {model.label !== model.id && <small>{model.id}</small>}
                      </div>
                      <span className="ops-model-row-state" title={model.runtimeReason ?? undefined}>
                        {t(!model.enabled ? '目录停用' : model.runtimeAvailable ? '当前操作可执行' : '执行环境未开放')}
                      </span>
                    </button>
                  ))}
                  {!matchingModels.length && <p className="quiet-copy">{t('没有符合条件的模型。')}</p>}
                  </div>
                  {modelLastPage > 0 && (
                    <div className="ops-page-nav">
                      <button type="button" className="text-button" disabled={catalogPage === 0} onClick={() => setModelPage(catalogPage - 1)}>{t('上一页')}</button>
                      <span>{t('第 {page} 页', { page: catalogPage + 1 })}</span>
                      <button type="button" className="text-button" disabled={catalogPage >= modelLastPage} onClick={() => setModelPage(catalogPage + 1)}>{t('下一页')}</button>
                    </div>
                  )}
                </div>
                {modelEdit ? (
                  <form
                    ref={modelForm}
                    className="surface ops-section stack-form ops-model-editor"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!validateReason(e)) return;
                      if (!modelEdit.operations.length || !modelEdit.allowedQualities.length) {
                        setError(t('请至少选择一项任务用途及适用的质量。'));
                        return;
                      }
                      const {
                        id,
                        label,
                        provider,
                        operations,
                        enabled,
                        minWidth,
                        maxWidth,
                        minHeight,
                        maxHeight,
                        maxOutputs,
                        unitCost,
                        allowedQualities,
                        imageUnitCosts,
                      } = modelEdit;
                      void action(async () => {
                          const { model } = await api<{ model: ModelConfig }>(
                            `/ops/models/${encodeURIComponent(id)}`,
                            jsonRequest('PUT', {
                              expectedVersion: modelEdit.baseId === id ? modelEdit.version : 0,
                              label,
                              provider,
                              operations,
                              enabled,
                              minWidth,
                              maxWidth,
                              minHeight,
                              maxHeight,
                              maxOutputs,
                              unitCost,
                              allowedQualities,
                              ...(imageUnitCosts ? { imageUnitCosts } : {}),
                              reason,
                            }),
                          );
                          if (mounted.current && currentTab.current === tab)
                            setModelEdit((current) =>
                              current === modelEdit ? { ...model, baseId: model.id } : current,
                            );
                          if (mounted.current && currentTab.current === tab)
                            setModels((items) => [...items.filter((item) => item.id !== model.id), model]
                              .sort((left, right) => left.id.localeCompare(right.id)));
                      }, t('模型目录配置已更新'), false);
                    }}
                  >
                    <h2 className="ops-editor-title">{modelEdit.label || t('新模型目录项')}</h2>
                    <InlineError message={error} />
                    {modelEdit.baseId && !modelEdit.runtimeAvailable && modelEdit.runtimeReason && (
                      <p className="control-note">{t(modelEdit.runtimeReason)}</p>
                    )}
                    <div className="ops-model-form-grid">
                    <label>
                      {t('供应商模型 ID')}
                      <input
                        value={modelEdit.id}
                        onChange={(e) => setModelEdit({ ...modelEdit, id: e.target.value })}
                        disabled={busy || !!modelEdit.baseId}
                        pattern="[a-zA-Z0-9][a-zA-Z0-9._:\-]{0,119}"
                        maxLength={120}
                        required
                      />
                    </label>
                    <label>
                      {t('供应商')}
                      <ChoiceSelect
                        ariaLabel={t('模型供应商')}
                        value={modelEdit.provider ?? 'qwen'}
                        disabled={busy}
                        onValueChange={(provider) => {
                          setModelEdit({
                            ...modelEdit,
                            provider,
                            operations: provider !== 'qwen' ? ['generate-image'] : ['edit-plan'],
                            imageUnitCosts: undefined,
                          });
                        }}
                        options={[
                          { value: 'qwen', label: t('阿里云 · Qwen') },
                          { value: 'ark', label: t('火山方舟 · Ark') },
                          { value: 'openai', label: 'OpenAI' },
                        ]}
                      />
                    </label>
                    <fieldset className="model-operations">
                      <legend>{t('用于哪些任务')}</legend>
                      {(modelEdit.provider !== 'qwen'
                        ? [['generate-image', t('图片生成')], ...(modelEdit.provider === 'openai' ? [['transcribe', t('语音识别')], ...OPENAI_SPECIALIST_OPERATIONS.map((operation) => [operation, t(specialistTaskLabels[operation])])] : [])]
                        : [
                            ['edit-plan', t('调整建议')],
                            ['generate-text', t('文字生成')],
                            ['transcribe', t('语音识别')],
                          ]
                      ).map(([operation, label]) => (
                        <CheckControl
                          key={operation}
                          label={label}
                          disabled={busy}
                          checked={(modelEdit.operations ?? ['edit-plan']).includes(
                            operation as ModelConfig['operations'][number],
                          )}
                          onChange={(e) => {
                            const nextOperation = operation as ModelConfig['operations'][number];
                            setModelEdit({
                              ...modelEdit,
                              operations: e.target.checked
                                ? [...(modelEdit.operations ?? []), nextOperation]
                                : (modelEdit.operations ?? []).filter(
                                    (value) => value !== nextOperation,
                                  ),
                            });
                          }}
                        />
                      ))}
                    </fieldset>
                    <label>
                      {t('显示名称')}
                      <input
                        value={modelEdit.label}
                        maxLength={120}
                        disabled={busy}
                        onChange={(e) => setModelEdit({ ...modelEdit, label: e.target.value })}
                        required
                      />
                    </label>
                    <div className="ops-model-fields">
                      {(
                        [
                          ['minWidth', t('最小宽度')],
                          ['maxWidth', t('最大宽度')],
                          ['minHeight', t('最小高度')],
                          ['maxHeight', t('最大高度')],
                          ['maxOutputs', t('最大输出数')],
                          [
                            'unitCost',
                            modelFields?.image ? t('默认每张服务点') : t('每次任务服务点'),
                          ],
                        ] as const
                      )
                        .filter(
                          ([key]) =>
                            key === 'unitCost' ||
                            (key === 'maxOutputs' ? modelFields?.outputs : modelFields?.sizes),
                        )
                        .map(([key, label]) => (
                          <label key={key}>
                            <span>{label}</span>
                            <input
                              type="number"
                              value={modelEdit[key]}
                              min={key === 'unitCost' || key === 'maxOutputs' ? 1 : 64}
                              max={
                                key === 'unitCost'
                                  ? 100000
                                  : key === 'maxOutputs'
                                    ? modelFields?.maxOutputs
                                    : modelFields?.maxDimension
                              }
                              step={1}
                              disabled={busy}
                              required
                              onChange={(event) =>
                                setModelEdit({ ...modelEdit, [key]: Number(event.target.value) })
                              }
                            />
                          </label>
                        ))}
                    </div>
                    {!!modelFields?.qualities.length && (
                      <div className="parameter-row">
                        <div className="parameter-label">{t('允许的质量选项')}</div>
                        <div className="option-chips" role="group" aria-label={t('模型允许质量')}>
                          {modelFields.qualities.map((quality) => (
                            <button
                              type="button"
                              key={quality}
                              aria-pressed={modelEdit.allowedQualities.includes(quality)}
                              disabled={busy}
                              onClick={() =>
                                setModelEdit({
                                  ...modelEdit,
                                  allowedQualities: modelEdit.allowedQualities.includes(quality)
                                    ? modelEdit.allowedQualities.filter(
                                        (value) => value !== quality,
                                      )
                                    : [...modelEdit.allowedQualities, quality],
                                })
                              }
                            >
                              {
                                (
                                  {
                                    auto: t('自动'),
                                    low: t('低'),
                                    medium: t('中'),
                                    high: t('高'),
                                    xhigh: t('超高'),
                                    max: t('最高'),
                                  } as Record<string, string>
                                )[quality]
                              }
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {modelFields?.image && (
                      <Disclosure
                        title={t('按质量设置每张服务点')}
                        summary={t('未设置则使用默认价格')}
                        role="ops-content"
                      >
                        {modelEdit.allowedQualities.map((quality) => (
                          <div className="quality-cost-row" key={quality}>
                            <SquishSwitch
                              className="setting-switch"
                              label={`${quality} ${t('独立价格')}`}
                              checked={modelEdit.imageUnitCosts?.[quality] !== undefined}
                              disabled={busy}
                              onCheckedChange={(checked) => {
                                const next = { ...modelEdit.imageUnitCosts };
                                if (checked) next[quality] = modelEdit.unitCost;
                                else delete next[quality];
                                setModelEdit({ ...modelEdit, imageUnitCosts: next });
                              }}
                            />
                            {modelEdit.imageUnitCosts?.[quality] !== undefined && (
                              <ValueSlider
                                label={quality + t(' 每张服务点')}
                                value={modelEdit.imageUnitCosts[quality]!}
                                min={1}
                                max={100000}
                                disabled={busy}
                                onChange={(value) =>
                                  setModelEdit({
                                    ...modelEdit,
                                    imageUnitCosts: {
                                      ...modelEdit.imageUnitCosts,
                                      [quality]: value,
                                    },
                                  })
                                }
                              />
                            )}
                          </div>
                        ))}
                      </Disclosure>
                    )}
                    <SquishSwitch
                      className="setting-switch ops-wide-field"
                      label={t('启用目录项')}
                      checked={modelEdit.enabled}
                      disabled={busy}
                      onCheckedChange={(enabled) => setModelEdit({ ...modelEdit, enabled })}
                    />
                    </div>
                    {reasonField}
                    <div className="ops-model-save">
                      <button type="button" className="button button-secondary" disabled={busy}
                        onClick={() => setModelEdit(null)}>{t('取消编辑')}</button>
                      <button className="button button-primary" disabled={busy}>
                        {busy ? <Busy /> : t('保存模型范围')}
                      </button>
                    </div>
                  </form>
                ) : <p className="control-note ops-model-editor-empty">{t('请选择要编辑的模型。')}</p>}
              </div>
            )}
            {tab === 'support' && <SupportOps onGrant={() => selectTab('quota')} />}
            {tab === 'quota' && <QuotaManager />}
            {tab === 'assistant' && <AssistantOpsPanel />}
            {tab === 'reconciliation' && <UnknownJobsPanel />}
            {tab === 'usage' && <UsageDashboard operator />}
            {tab === 'audit' && (
              <section className="surface ops-section ops-audit">
                <h2>{t('最新操作记录')}</h2>
                {entries.length ? (
                  <div className="audit-list">
                    {entries.map((entry) => (
                      <details className="ops-audit-entry" key={entry.id}>
                        <summary>
                          <strong>{t(auditLabels[entry.action ?? entry.type ?? ''] ?? entry.action ?? '管理操作')}</strong>
                          <time dateTime={entry.createdAt}>{formatDate(entry.createdAt)}</time>
                        </summary>
                        <div className="ops-audit-body">
                          {(entry.reason ?? entry.detail?.reason) && <p>{entry.reason ?? entry.detail?.reason}</p>}
                          <dl>
                            <div><dt>ID</dt><dd>{entry.id}</dd></div>
                            <div><dt>{t('操作')}</dt><dd>{entry.action ?? entry.type ?? '—'}</dd></div>
                            {(entry.targetId || entry.entityId) && (
                              <div><dt>{t('目标')}</dt><dd>{entry.targetType} {entry.targetId ?? entry.entityId}</dd></div>
                            )}
                          </dl>
                        </div>
                      </details>
                    ))}
                  </div>
                ) : (
                  <p className="quiet-copy">{t('尚无可显示的操作记录。')}</p>
                )}
                <nav className="ops-page-nav" aria-label={t('操作审计分页')}>
                  <button type="button" className="button button-secondary" disabled={auditPages.length < 2}
                    onClick={() => {
                      setAuditPages((pages) => pages.slice(0, -1));
                      opsBody.current?.scrollTo({ top: 0 });
                    }}>{t('上一页')}</button>
                  <span>{t('第 {page} 页', { page: auditPages.length })}</span>
                  <button type="button" className="button button-secondary" disabled={!auditNext}
                    onClick={() => {
                      if (auditNext) setAuditPages((pages) => [...pages, auditNext]);
                      opsBody.current?.scrollTo({ top: 0 });
                    }}>{t('下一页')}</button>
                </nav>
              </section>
            )}
          </>
        ) : null}
        {tab === 'users' && selectedUser && <Modal title={selectedUser.displayName} profile="detail"
          subtitle={selectedUser.phoneMasked || undefined} className="studio-dialog ops-side-detail"
          onClose={() => setSelectedUserId(null)} canClose={() => !actionPending.current}>
          <div className="stack-form">
            <div className="ops-account-summary">
              <span className="soft-tag">{t(selectedUser.managesAccounts ? '账号管理员' : selectedUser.isOperator ? '运营者' : '用户')}</span>
              <span className="soft-tag">{t(selectedUser.status === 'closed' ? '已注销' : selectedUser.status === 'active' ? '正常'
                : selectedUser.status === 'banned' ? '已限制' : '待短信验证')}</span>
            </div>
            {!selectedUser.managesAccounts && selectedUser.status !== 'closed' &&
              (!selectedUser.isOperator || canManageAccounts) && reasonField}
            <InlineError message={error} />
            {success && <p role="status">{t(success)}</p>}
            <OpsAccountActions user={selectedUser} canManageAccounts={canManageAccounts}
              reason={reason} disabled={busy || loading || !readReady} action={action} />
          </div>
        </Modal>}
      </main>
    </div>
  );
}
