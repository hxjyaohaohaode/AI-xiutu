import { DocumentComposer } from '../project-files/DocumentComposer';
import { blankWork, type WorkIntent } from '../project-files/create-work';
import { DocumentCollections } from '../project-files/DocumentCollections';
import { DocumentHistory } from '../project-files/DocumentHistory';
import { documentBacklinks } from '../project-files/document-backlinks';
import type { HeadingArrival } from '../project-files/RichDocumentEditor';
import type { DocumentDraft } from '../file-center/convert';
import { appendDocumentDraft } from '../file-center/document-draft';
import { defaultLayout, withDocumentLayout, sameDocumentFormat, readPresentation, rebaseDocumentFormat, writePresentation,
  writeOfficeBlock, type OfficeBlock, type DocumentFormat } from '@ai-xiutu/contracts';
import { emptyProjectSheet, readProjectSheet } from '@ai-xiutu/contracts/office-data';
import { blankPresentation } from '../project-files/presentation-model';
import { editableBriefDeck, presentationFromBrief } from '../project-files/brief-presentation';
import { ReportPresentationUpdate } from '../project-files/ReportPresentationUpdate';
import { OfficeSurface } from '../project-files/OfficeSurface';
import { OfficeMenu } from '../project-files/OfficeMenu';
import { DotsThree, Link as LinkIcon, FloppyDisk } from '@phosphor-icons/react';
import { SheetReportOrigin } from '../project-files/SheetReportOrigin';
import { BriefOutline } from '../project-files/BriefOutline';
import { ChartUpdatesPanel } from '../project-files/ChartUpdatesPanel';
import { chartSourceUpdates } from '../project-files/chart-source-updates';
import { rememberOfficeLocation } from '../project-files/office-location';
import { SampleFormatDialog } from '../project-files/SampleFormatDialog';
import { PresentationEditor } from '../project-files/PresentationEditor';
import { OfficeInsert } from '../project-files/OfficeInsert';
import { OfficeReferenceDialog } from '../project-files/OfficeReferenceDialog';
import { ProjectSheetEditor } from '../project-files/ProjectSheetEditor';
import { SpreadsheetImport } from '../project-files/SpreadsheetImport';
import type { CaptureProjectCover } from '../project-files/cover';
import { ExportContent } from '../project-files/ExportContent';
import { getLocale, t } from '../i18n';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import {
  ArrowRight,
  ArrowLeft,
  ArrowSquareOut,
  Check,
  ChatCircleDots,
  Clock,
  FileText,
  Images,
  Plus,
  ShareNetwork,
  DownloadSimple,
  UploadSimple,
  CheckCircle,
  NotePencil,
  Copy,
  ArrowClockwise,
  Eye,
  FolderOpen,
  CaretDown,
  CornersIn,
  CornersOut,
  PencilSimple,
  Trash,
  MagnifyingGlass,
} from '@phosphor-icons/react';
import {
  api,
  ApiError,
  downloadBlob,
  errorMessage,
  filenameBase,
  formatDate,
  jsonRequest,
} from '../lib/api';
import type {
  Asset,
  Artwork,
  Comment,
  Project,
  ProjectDocument,
  Revision,
  RevisionSummary,
  Task,
} from '../lib/types';
import { Busy, EmptyState, IconButton, InlineError, Modal } from './Ui';
import { ChoiceSelect } from './ChoiceSelect';
import { RubberSegment } from './control-motion';
import { StatusMark } from './StatusMark';
import { TaskStateMark } from './TaskStateMark';
import { ImagePreview } from './ImagePreview';
import { CommentDictation } from '../collaboration/CommentDictation';
import { FloatingNotice } from './FloatingNotice';
import { FeatureSkeleton } from './DeferredFeature';
import { interactionText } from '../workspace/interaction-copy';
import { RevisionTools, RevisionForkDialog, type CreatedRevisionBranch } from './RevisionTools';
import { MotionDetails } from '../motion/Presence';
import { useConfirmation } from './ConfirmationDialog';
import { confirmStableScope } from '../lib/confirmation-scope';
import { localPixelBudget } from '../editor/useEditor';
import { appendRevisionHistoryPage, type RevisionHistoryPage } from '../lib/revisionHistory';
import {
  documentDrafts,
  isDocumentSaveReceipt,
  projectDocumentsFromResponse,
  serializeDocumentDraft,
} from '../account/document-drafts';
import '../ai/decisions.css';

const FileCenter = lazy(() => import('../file-center/FileCenter').then((m) => ({ default: m.FileCenter })));
const ShareDialog = lazy(() => import('../project-files/ShareDialog').then((m) => ({ default: m.ShareDialog })));
const RichDocumentEditor = lazy(() => import('../project-files/RichDocumentEditor')
  .then(module => ({ default: module.RichDocumentEditor })));
const LiveDocumentEditor = lazy(() => import('../project-files/LiveDocumentEditor')
  .then(module => ({ default: module.LiveDocumentEditor })));
type DocumentContent = { title: string; body: string; formatting?: DocumentFormat | null };

// These gates reflect the API's current project role. The API remains authoritative.
export function workspacePermissions(role: string) {
  return {
    edit: ['owner', 'admin', 'editor'].includes(role),
    comment: ['owner', 'admin', 'editor', 'reviewer'].includes(role),
    share: ['owner', 'admin'].includes(role),
  };
}

export function canResolveProjectComment(
  role: string,
  currentUserId: string | undefined,
  authorId: string | undefined,
) {
  const permissions = workspacePermissions(role);
  return (
    permissions.comment && (permissions.edit || (!!currentUserId && authorId === currentUserId))
  );
}

export function WorksView({
  project,
  artworks,
  assets,
  onOpen,
  onImport,
  onCreate,
  onCopy,
  onShare,
}: {
  project: Project | null;
  artworks: Artwork[];
  assets: Asset[];
  onOpen: (artwork: Artwork) => void;
  onImport: () => void;
  onCreate: () => void;
  onCopy: () => void;
  onShare: () => void;
}) {
  return (
    <div className="content-view studio-view works-view">
      <div className="view-heading" data-motion="view-header">
        <div>
          <h1>{project?.title ?? t('项目作品')}</h1>
          {project?.description && <p>{project.description}</p>}
        </div>
        <div className="view-actions">
          {project && (
            <>
              <button className="button button-secondary" onClick={onCopy}>
                <Copy size={17} />
                {t('复制到空间')}
              </button>
              {['owner', 'admin'].includes(project.role) && (
                <button className="button button-secondary" onClick={onShare}>
                  <ShareNetwork size={17} />
                  {t('共享')}
                </button>
              )}
            </>
          )}
          <button className="button button-primary" onClick={onImport}>
            <Plus size={17} />
            {t('导入照片')}
          </button>
        </div>
      </div>
      {project && artworks.length > 0 && (
        <div className="studio-view-meta">
          <span>
            <Images size={16} />
            {artworks.length} {t('件作品')}
          </span>
        </div>
      )}
      {!project ? (
        <EmptyState
          icon={<Images size={34} />}
          title={t('尚未选择项目')}
          action={
            <button className="button button-secondary" onClick={onCreate}>
              {t('创建项目')}
              <ArrowRight size={16} />
            </button>
          }
        />
      ) : !artworks.length ? (
        <EmptyState
          icon={<Images size={34} />}
          title={t('这里还没有作品')}
          action={
            <button className="button button-secondary" onClick={onImport}>
              <UploadSimple size={17} />
              {t('打开照片')}
            </button>
          }
        />
      ) : (
        <div className="artwork-grid">
          {artworks.map((work) => {
            const asset = assets.find((a) => a.id === work.assetId);
            return (
              <button key={work.id} className="artwork-card" onClick={() => onOpen(work)}>
                <div
                  className="artwork-cover"
                  style={{ aspectRatio: asset ? `${asset.width} / ${asset.height}` : '4 / 3' }}
                  data-motion="artwork-media"
                  data-motion-pixels="true"
                >
                  {asset?.thumbnailUrl ||
                  (asset && asset.width * asset.height <= localPixelBudget()) ? (
                    <img src={asset!.thumbnailUrl ?? asset!.url} alt={work.title} loading="lazy" />
                  ) : (
                    <div className="large-source-cover">
                      <Images size={36} />
                      {asset && (
                        <small>
                          {asset.width}×{asset.height} {t('· 大尺寸原件')}
                        </small>
                      )}
                    </div>
                  )}
                  <span>
                    {t('打开编辑')}
                    <ArrowSquareOut size={15} />
                  </span>
                </div>
                <div className="artwork-card-meta" data-motion="artwork-meta">
                  <strong>{work.title}</strong>
                  <span>
                    {t('版本')}
                    {work.headVersion}
                    <i /> {formatDate(work.updatedAt)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function RevisionHistoryPanel({
  artwork,
  onOpenRevision,
  onRestoreRevision,
  currentUserId,
  onForkCreated,
  isDirty = true,
  canRestore = false,
}: {
  artwork: Artwork;
  onOpenRevision: (revision: RevisionSummary) => void | Promise<void>;
  onRestoreRevision?: (revision: RevisionSummary) => Promise<void>;
  currentUserId?: string;
  onForkCreated?: (result: CreatedRevisionBranch) => Promise<boolean | void>;
  isDirty?: boolean;
  canRestore?: boolean;
}) {
  const [revisions, setRevisions] = useState<RevisionSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loadingRevisions, setLoadingRevisions] = useState(true);
  const [nextBeforeVersion, setNextBeforeVersion] = useState<number | null>(null);
  const [historyHeadVersion, setHistoryHeadVersion] = useState<number | null>(null);
  const [historyReadFailed, setHistoryReadFailed] = useState(false);
  const historyRows = useRef<RevisionSummary[]>([]);
  const historyRequest = useRef<AbortController | null>(null);
  const historyScope = useRef('');
  historyScope.current = `${artwork.id}:${artwork.headVersion}`;
  const [busyRevision, setBusyRevision] = useState<string | null>(null);
  const [forkRevision, setForkRevision] = useState<RevisionSummary | null>(null);
  const [restore, setRestore] = useState<{
    revision: RevisionSummary;
    artworkId: string;
    headVersion: number;
  } | null>(null);
  const historyChanged =
    historyHeadVersion !== null && historyHeadVersion > artwork.headVersion;
  async function loadHistory(beforeVersion?: number) {
    if (historyRequest.current) return;
    const expected = historyScope.current;
    const controller = new AbortController();
    historyRequest.current = controller;
    setLoadingRevisions(true);
    setHistoryReadFailed(false);
    setError(null);
    try {
      const query =
        beforeVersion === undefined
          ? '?summary=true'
          : `?summary=true&beforeVersion=${beforeVersion}`;
      const response = await api<RevisionHistoryPage>(`/artworks/${artwork.id}/revisions${query}`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || historyScope.current !== expected) return;
      const page = appendRevisionHistoryPage(
        beforeVersion === undefined ? [] : historyRows.current,
        response,
        artwork.id,
        beforeVersion,
      );
      historyRows.current = page.revisions;
      setRevisions(page.revisions);
      setNextBeforeVersion(page.nextBeforeVersion);
      setHistoryHeadVersion((previous) =>
        page.headVersion === null ? previous : Math.max(previous ?? 0, page.headVersion),
      );
    } catch (failure) {
      if (!controller.signal.aborted && historyScope.current === expected) {
        setHistoryReadFailed(true);
        setError(errorMessage(failure));
      }
    } finally {
      if (historyRequest.current === controller) {
        historyRequest.current = null;
        if (!controller.signal.aborted && historyScope.current === expected)
          setLoadingRevisions(false);
      }
    }
  }
  useEffect(() => {
    historyRequest.current?.abort();
    historyRequest.current = null;
    historyRows.current = [];
    setRevisions([]);
    setNextBeforeVersion(null);
    setHistoryHeadVersion(null);
    setHistoryReadFailed(false);
    setError(null);
    setRestore(null);
    setForkRevision(null);
    setBusyRevision(null);
    void loadHistory();
    return () => {
      historyRequest.current?.abort();
      historyRequest.current = null;
    };
  }, [artwork.id, artwork.headVersion, currentUserId]);
  async function openRevision(revision: RevisionSummary) {
    if (busyRevision) return;
    const expected = historyScope.current;
    setBusyRevision(revision.id);
    setError(null);
    try {
      await onOpenRevision(revision);
    } catch (failure) {
      if (historyScope.current === expected) setError(errorMessage(failure));
    } finally {
      if (historyScope.current === expected) setBusyRevision(null);
    }
  }
  async function restoreRevision() {
    if (!restore || !canRestore || !onRestoreRevision || busyRevision || isDirty || historyChanged)
      return;
    if (artwork?.id !== restore.artworkId || artwork.headVersion !== restore.headVersion) {
      setError('当前作品版本已改变，请重新查看历史后恢复。');
      return;
    }
    const expected = historyScope.current;
    setBusyRevision(restore.revision.id);
    setError(null);
    try {
      await onRestoreRevision(restore.revision);
      if (historyScope.current === expected) setRestore(null);
    } catch (failure) {
      if (historyScope.current === expected) setError(errorMessage(failure));
    } finally {
      if (historyScope.current === expected) setBusyRevision(null);
    }
  }
  return (
    <section className="saved-versions" aria-label={t('云端版本')}>
      <InlineError message={error} />
      {loadingRevisions &&
        (revisions.length ? (
          <Busy label={t('正在读取版本')} />
        ) : (
          <FeatureSkeleton profile="panel" label={t('正在读取版本')} compact />
        ))}
      {!loadingRevisions && !revisions.length && !historyReadFailed && (
        <p className="control-note">{t('尚未读取到保存版本。')}</p>
      )}
      <div className="version-list">
        {revisions.map((revision) => (
          <div className="revision-entry" key={revision.id} data-motion="revision-entry">
            <button
              className="revision-open"
              disabled={!!busyRevision}
              onClick={() => void openRevision(revision)}
            >
              <Clock size={19} />
              <div>
                <strong>{revision.label || t('版本 {v0}', { v0: revision.version })}</strong>
                <small>{formatDate(revision.createdAt)}</small>
              </div>
              <span>
                {busyRevision === revision.id ? (
                  <Busy label="" />
                ) : (
                  t('V{v0}{v1}', {
                    v0: revision.version,
                    v1: revision.version === artwork.headVersion ? t(' · 当前') : '',
                  })
                )}
              </span>
            </button>
            <MotionDetails className="revision-more">
              <summary>{t('版本详情与操作')}</summary>
              <span className="revision-source-note">
                {revision.assetId !== artwork.assetId
                  ? t('使用此版本自己的原图来源')
                  : t('与当前作品使用同一原图')}{' '}
                {t('· 打开为本地草稿')}
              </span>
              {currentUserId && (
                <RevisionTools
                  actorId={currentUserId}
                  artworkId={artwork.id}
                  artworkTitle={artwork.title}
                  revision={revision}
                  canFork={canRestore && !!onForkCreated}
                  onForkRequested={() => setForkRevision(revision)}
                />
              )}
              {canRestore && onRestoreRevision && revision.version !== artwork.headVersion && (
                <button
                  className="revision-restore text-button"
                  disabled={!!busyRevision || isDirty || historyChanged}
                  title={
                    historyChanged
                      ? t('云端版本已更新，请重新打开作品后再恢复')
                      : isDirty
                        ? t('先保存或撤销本地修改后再恢复云端版本')
                        : undefined
                  }
                  onClick={() =>
                    setRestore({
                      revision,
                      artworkId: artwork.id,
                      headVersion: artwork.headVersion,
                    })
                  }
                >
                  {t('恢复为新版本')}
                </button>
              )}
            </MotionDetails>
          </div>
        ))}
      </div>
      {(nextBeforeVersion !== null || historyReadFailed) && (
        <button
          className="button button-secondary"
          disabled={loadingRevisions || !!busyRevision}
          onClick={() => void loadHistory(nextBeforeVersion ?? undefined)}
        >
          {loadingRevisions
            ? t('正在读取版本…')
            : historyReadFailed
              ? t('重试读取版本')
              : t('加载更早版本')}
        </button>
      )}
      {historyChanged && (
        <p className="control-note" role="status">
          {t('云端已更新至 V')}
          {historyHeadVersion}
          {t('。历史仍可查看；请重新打开作品后再恢复版本。')}
        </p>
      )}
      {isDirty && canRestore && onRestoreRevision && (
        <p className="control-note">
          {t('先保存或撤销本地修改后，才能将历史恢复为云端新版本。')}
        </p>
      )}
      {forkRevision &&
        forkRevision.artworkId === artwork.id &&
        currentUserId &&
        onForkCreated && (
          <RevisionForkDialog
            actorId={currentUserId}
            artwork={artwork}
            revision={forkRevision}
            onClose={() => setForkRevision(null)}
            onCreated={onForkCreated}
          />
        )}
      {restore && canRestore && (
        <Modal
          title={t('恢复 V{v0}', { v0: restore.revision.version })}
          subtitle={t('恢复会追加新版本，所有已有版本继续保留。')}
          canClose={() => !busyRevision}
          onClose={() => setRestore(null)}
        >
          <div className="ai-decision-confirm" data-motion="revision-restore">
            <p>
              {t('使用 V')}
              {restore.revision.version} {t('当时的原始图片与完整编辑配方，接在当前 V')}
              {restore.headVersion} {t('之后。不会把旧配方套用到另一张原图。')}
            </p>
            {isDirty && (
              <p className="parameter-error">
                {t('本地又有了未保存修改，请先保存或撤销，再恢复历史。')}
              </p>
            )}
            {historyChanged && (
              <p className="parameter-error">
                {t('云端已更新至 V')}
                {historyHeadVersion}
                {t('，请重新打开作品后再恢复。')}
              </p>
            )}
            <InlineError message={error} />
            <div className="ai-result-actions">
              <button
                className="button button-secondary"
                disabled={!!busyRevision}
                onClick={() => setRestore(null)}
              >
                {t('返回')}
              </button>
              <button
                className="button button-primary"
                disabled={
                  !!busyRevision ||
                  historyChanged ||
                  isDirty ||
                  artwork?.id !== restore.artworkId ||
                  artwork?.headVersion !== restore.headVersion
                }
                onClick={() => void restoreRevision()}
              >
                {busyRevision ? <Busy label={t('恢复中')} /> : t('确认恢复为新版本')}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}

export function CollaborateView({
  project,
  artwork,
  revision,
  refreshToken,
  onShare,
  currentUserId,
  embedded = false,
  onExpand,
  onReturnToEditor,
}: {
  embedded?: boolean;
  onExpand?: () => void;
  onReturnToEditor?: () => void;
  project: Project;
  artwork: Artwork | null;
  revision: Revision | null;
  refreshToken: number;
  onShare: () => void;
  currentUserId?: string;
}) {
  const permissions = workspacePermissions(project.role);
  const [comments, setComments] = useState<Comment[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [body, setBody] = useState('');
  const [commentEdit, setCommentEdit] = useState<Comment | null>(null);
  const [editedBody, setEditedBody] = useState('');
  const commentConfirmation = useConfirmation();
  const [taskTitle, setTaskTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const busy = pending !== null;
  const mutationLock = useRef(false);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [scope, setScope] = useState<'project' | 'version'>('project');
  const [commentFilter, setCommentFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [showCompleted, setShowCompleted] = useState(true);
  const [panelSection, setPanelSection] = useState<'discussion' | 'tasks'>('discussion');
  const requestGeneration = useRef(0);
  const activeProject = useRef<string | null>(project.id);
  activeProject.current = project.id;

  async function load(signal?: AbortSignal) {
    const generation = ++requestGeneration.current;
    const [c, t] = await Promise.all([
      api<{ comments: Comment[] }>(`/projects/${project.id}/comments`, { signal }),
      api<{ tasks: Task[] }>(`/projects/${project.id}/tasks`, { signal }),
    ]);
    if (
      signal?.aborted ||
      generation !== requestGeneration.current ||
      activeProject.current !== project.id
    )
      return;
    setComments(c.comments);
    setTasks(t.tasks);
    setHasLoaded(true);
  }
  useEffect(() => {
    const controller = new AbortController();
    if (!hasLoaded) setLoading(true);
    setError(null);
    void load(controller.signal)
      .catch((e) => !controller.signal.aborted && setError(errorMessage(e)))
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [project.id, refreshToken, reloadToken]);
  useEffect(() => {
    activeProject.current = project.id;
    return () => {
      activeProject.current = null;
      requestGeneration.current++;
    };
  }, [project.id]);
  useEffect(() => {
    if (!artwork || !revision || revision.artworkId !== artwork.id) setScope('project');
  }, [artwork?.id, revision?.id]);

  async function mutate(key: string, action: () => Promise<void>) {
    if (mutationLock.current) return;
    mutationLock.current = true;
    setPending(key);
    setError(null);
    try {
      await action();
      if (activeProject.current === project.id) await load();
    } catch (e) {
      if (activeProject.current === project.id) setError(errorMessage(e));
    } finally {
      mutationLock.current = false;
      if (activeProject.current === project.id) setPending(null);
    }
  }
  async function addComment(event: FormEvent) {
    event.preventDefault();
    if (!permissions.comment || !body.trim() || body.trim().length > 5000) return;
    if (scope === 'version' && (!artwork || !revision || revision.artworkId !== artwork.id)) {
      setError('当前作品版本已变化，请重新选择讨论范围。');
      return;
    }
    await mutate('comment', async () => {
      await api(
        `/projects/${project.id}/comments`,
        jsonRequest('POST', {
          body: body.trim(),
          ...(scope === 'version' && artwork && revision
            ? { artworkId: artwork.id, revisionId: revision.id }
            : {}),
        }),
      );
      if (activeProject.current === project.id) setBody('');
    });
  }
  async function addTask(event: FormEvent) {
    event.preventDefault();
    if (!permissions.edit || !taskTitle.trim() || taskTitle.trim().length > 120) return;
    await mutate('task', async () => {
      await api(`/projects/${project.id}/tasks`, jsonRequest('POST', { title: taskTitle.trim() }));
      if (activeProject.current === project.id) setTaskTitle('');
    });
  }
  async function changeTask(task: Task) {
    if (!permissions.edit) return;
    await mutate(`task:${task.id}`, async () => {
      await api(
        `/tasks/${task.id}`,
        jsonRequest('PATCH', {
          expectedVersion: task.version,
          status: task.status === 'done' ? 'todo' : task.status === 'todo' ? 'doing' : 'done',
        }),
      );
    });
  }
  async function resolve(comment: Comment) {
    if (!canResolveProjectComment(project.role, currentUserId, comment.authorId)) return;
    await mutate(`comment:${comment.id}`, async () => {
      await api(`/comments/${comment.id}`, jsonRequest('PATCH', { resolved: !comment.resolved }));
    });
  }
  const editOwnComment = (comment: Comment) => {
    setCommentEdit(comment);
    setEditedBody(comment.body);
  };
  async function saveComment(event: FormEvent) {
    event.preventDefault();
    if (!commentEdit || commentEdit.authorId !== currentUserId || !editedBody.trim()) return;
    await mutate('edit-comment', async () => {
      await api(`/comments/${commentEdit.id}`, jsonRequest('PATCH', {
        body: editedBody.trim(), expectedVersion: commentEdit.bodyVersion,
      }));
      setCommentEdit(null);
    });
  }
  async function removeComment(comment: Comment) {
    if (comment.authorId !== currentUserId ||
      !(await commentConfirmation.confirm({ title: t('删除批注'), description: t('这条批注将从项目讨论移除。'),
        confirmLabel: t('删除'), tone: 'danger' })) || activeProject.current !== project.id) return;
    await mutate('delete-comment', async () => {
      await api(`/comments/${comment.id}?expectedVersion=${comment.bodyVersion}`, { method: 'DELETE' });
    });
  }
  const openComments = comments.filter((comment) => !comment.resolved).length;
  const completedTasks = tasks.filter((task) => task.status === 'done').length;
  const visibleComments = comments.filter(
    (comment) =>
      commentFilter === 'all' ||
      (commentFilter === 'resolved' ? comment.resolved : !comment.resolved),
  );
  const visibleTasks = tasks.filter((task) => showCompleted || task.status !== 'done');
  return (
    <div
      className={`content-view studio-view collaboration-view${embedded ? ' collaboration-panel' : ''}`}
    >
      {commentConfirmation.dialog}
      <div className="view-heading" data-motion="view-header">
        <div className="collaboration-heading-title">
          <h1>{project.title}</h1>
          {!embedded && !loading && hasLoaded && (
            <dl className="collaboration-heading-stats" aria-label={t('项目协作概览')}>
              <div>
                <dt>{t('待解决')}</dt>
                <dd>{openComments}</dd>
              </div>
              <div>
                <dt>{t('进行中')}</dt>
                <dd>{tasks.filter((task) => task.status === 'doing').length}</dd>
              </div>
              <div>
                <dt>{t('已完成')}</dt>
                <dd>{completedTasks}</dd>
              </div>
            </dl>
          )}
        </div>
        <div className="view-actions">
          {!embedded && onReturnToEditor && (
            <button
              type="button"
              className="button button-quiet collaboration-compact-action"
              onClick={onReturnToEditor}
              aria-label={interactionText('keepEditing')}
              title={interactionText('keepEditing')}
            >
              <ArrowLeft size={17} />
              <span>{interactionText('keepEditing')}</span>
            </button>
          )}
          {embedded && onExpand && (
            <IconButton label={interactionText('expandCollaboration')} onClick={onExpand}>
              <ArrowSquareOut size={17} />
            </IconButton>
          )}
          <button
            className="button button-secondary collaboration-compact-action"
            onClick={() => setReloadToken((value) => value + 1)}
            disabled={loading || busy}
            aria-label={t('刷新')}
            title={t('刷新')}
          >
            <ArrowClockwise size={17} />
            <span>{t('刷新')}</span>
          </button>
          {permissions.share && (
            <button className="button button-secondary collaboration-share-action" onClick={onShare}
              aria-label={t('共享项目')} title={t('共享项目')}>
              <ShareNetwork size={17} />
              <span>{t('共享项目')}</span>
            </button>
          )}
        </div>
      </div>
      {!permissions.edit && (
        <p className="studio-access-note">
          <Eye size={16} />
          {permissions.comment
            ? t('你可以查看项目、发表意见，并处理自己留下的讨论。')
            : t('当前为浏览模式，可以查看项目讨论和任务进度。')}
        </p>
      )}
      <FloatingNotice message={error} onRetry={() => setReloadToken((value) => value + 1)} />
      {loading ? (
        <FeatureSkeleton profile="collaboration" label={t('正在读取讨论与任务')} compact />
      ) : !hasLoaded ? (
        <EmptyState
          icon={<ChatCircleDots size={32} />}
          title={t('暂时无法读取项目协作')}
          description={t('请重新读取；如果项目权限已变化，可以从空间导航切换到可访问的项目。')}
          action={
            <button
              className="button button-secondary"
              onClick={() => setReloadToken((value) => value + 1)}
            >
              <ArrowClockwise size={16} />
              {t('重新读取')}
            </button>
          }
        />
      ) : (
        <>
          {embedded && (
            <nav className="collaboration-panel-tabs" aria-label={t('项目协作')}>
              <RubberSegment
                value={panelSection}
                onChange={setPanelSection}
                label={t('项目协作')}
                options={[
                  {
                    value: 'discussion',
                    label: <>{t('项目讨论')} <small>{openComments}</small></>,
                  },
                  {
                    value: 'tasks',
                    label: <>{interactionText('tasks')} <small>{tasks.length - completedTasks}</small></>,
                  },
                ]}
              />
            </nav>
          )}
          <div className="collaboration-grid">
            <section
              className="surface discussion"
              data-motion="discussion"
              hidden={embedded && panelSection !== 'discussion'}
              inert={embedded && panelSection !== 'discussion'}
            >
              <div className="section-heading">
                <h2>
                  <ChatCircleDots size={20} />
                  {t('项目讨论')}
                </h2>
                <span>
                  {comments.length} {t('条')}
                </span>
              </div>
              <div className="studio-segments" role="group" aria-label={t('筛选讨论状态')}>
                {(
                  [
                    ['all', t('全部')],
                    ['open', t('待解决')],
                    ['resolved', t('已解决')],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    aria-pressed={commentFilter === value}
                    onClick={() => setCommentFilter(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="comments-list" aria-busy={busy}>
                {visibleComments.length ? (
                  visibleComments.map((comment) => (
                    <article
                      key={comment.id}
                      data-motion="comment"
                      className={`comment ${comment.resolved ? 'resolved' : ''}`}
                    >
                      <div className="comment-avatar" aria-hidden="true">
                        {(comment.authorName ?? t('创作者')).slice(0, 1)}
                      </div>
                      <div className="comment-body">
                        <header>
                          <strong>
                            {comment.authorName ?? t('项目成员')}
                            {comment.authorId === currentUserId && currentUserId ? (
                              <small className="comment-you">{t('你')}</small>
                            ) : null}
                          </strong>
                          <time dateTime={comment.createdAt}>{formatDate(comment.createdAt)}</time>
                        </header>
                        {commentEdit?.id === comment.id ? (
                          <form className="comment-edit-form" onSubmit={(event) => void saveComment(event)}>
                            <textarea aria-label={t('编辑批注')} value={editedBody} maxLength={5000}
                              onChange={(event) => setEditedBody(event.target.value)} autoFocus />
                            <div className="comment-edit-actions">
                              <CommentDictation disabled={busy} onText={(text) => setEditedBody((value) => (value + ' ' + text).trim().slice(0, 5000))} />
                              <button type="button" className="text-button" onClick={() => setCommentEdit(null)}>{t('取消')}</button>
                              <button type="submit" className="button button-primary" disabled={busy || !editedBody.trim()}>{t('保存批注')}</button>
                            </div>
                          </form>
                        ) : <p>{comment.body}</p>}
                        <footer>
                          <span>
                            {comment.revisionId === revision?.id && revision
                              ? t('当前作品 · V{v0}', { v0: revision.version })
                              : comment.revisionId
                                ? t('绑定作品版本')
                                : t('项目讨论')}
                          </span>
                          {permissions.comment && currentUserId && comment.authorId === currentUserId && (
                            <div className="comment-inline-actions">
                              <IconButton label={t('编辑批注')} disabled={busy} onClick={() => editOwnComment(comment)}><PencilSimple size={15} /></IconButton>
                              <IconButton label={t('删除批注')} disabled={busy} onClick={() => void removeComment(comment)}><Trash size={15} /></IconButton>
                            </div>
                          )}
                          {canResolveProjectComment(
                            project.role,
                            currentUserId,
                            comment.authorId,
                          ) ? (
                            <button
                              disabled={busy}
                              onClick={() => void resolve(comment)}
                              aria-label={
                                comment.resolved
                                  ? t('重新打开这条讨论')
                                  : t('将这条讨论标记为已解决')
                              }
                            >
                              {pending === `comment:${comment.id}` ? (
                                <Busy label={t('保存中')} />
                              ) : comment.resolved ? (
                                <>
                                  <Check size={14} />
                                  {t('已解决 · 重新打开')}
                                </>
                              ) : (
                                t('标记解决')
                              )}
                            </button>
                          ) : (
                            <span
                              className={`comment-resolution ${comment.resolved ? 'is-resolved' : ''}`}
                            >
                              {comment.resolved ? (
                                <>
                                  <Check size={14} />
                                  {t('已解决')}
                                </>
                              ) : (
                                t('待解决')
                              )}
                            </span>
                          )}
                        </footer>
                      </div>
                    </article>
                  ))
                ) : (
                  <div className="quiet-empty">
                    <p>
                      {comments.length
                        ? commentFilter === 'open'
                          ? t('没有待解决的意见')
                          : t('还没有已解决的意见')
                        : t('尚无讨论')}
                    </p>
                  </div>
                )}
              </div>
              {permissions.comment && (
                <form className="comment-composer" onSubmit={(event) => void addComment(event)}>
                  <label className="sr-only" htmlFor="comment-body">
                    {t('向项目成员发送意见')}
                  </label>
                  <textarea
                    id="comment-body"
                    value={body}
                    onChange={(event) => setBody(event.target.value)}
                    placeholder={t('输入意见或修改要求…')}
                    maxLength={5000}
                    disabled={busy}
                    required
                  />
                  <footer>
                    <ChoiceSelect<'project' | 'version'>
                      ariaLabel={t('讨论范围')}
                      value={scope}
                      disabled={busy}
                      size="compact"
                      onValueChange={setScope}
                      options={[
                        { value: 'project', label: t('整个项目') },
                        ...(artwork && revision && revision.artworkId === artwork.id
                          ? [
                              {
                                value: 'version' as const,
                                label: t('当前作品 · V{v0}', { v0: revision.version }),
                              },
                            ]
                          : []),
                      ]}
                    />
                    <CommentDictation disabled={busy} onText={(text) => setBody((value) => (value + ' ' + text).trim().slice(0, 5000))} />
                    <button
                      type="submit"
                      className="button button-primary"
                      disabled={busy || !body.trim()}
                    >
                      {pending === 'comment' ? (
                        <Busy label={t('发送中')} />
                      ) : (
                        <>
                          {t('发送意见')}
                          <ArrowRight size={16} />
                        </>
                      )}
                    </button>
                  </footer>
                </form>
              )}
            </section>
            <section
              className="surface task-panel"
              hidden={embedded && panelSection !== 'tasks'}
              inert={embedded && panelSection !== 'tasks'}
            >
              <div className="section-heading">
                <h2>
                  <CheckCircle size={20} />
                  {t('接下来做什么')}
                </h2>
                {tasks.length > 0 && (
                  <span>
                    {completedTasks}/{tasks.length}
                  </span>
                )}
              </div>
              {tasks.length > 0 && (
                <div
                  className="task-progress"
                  role="progressbar"
                  aria-label={t('项目任务完成进度')}
                  aria-valuemin={0}
                  aria-valuemax={tasks.length}
                  aria-valuenow={completedTasks}
                >
                  <span style={{ width: `${(completedTasks / tasks.length) * 100}%` }} />
                </div>
              )}
              {completedTasks > 0 && (
                <button
                  className="text-button task-filter"
                  aria-pressed={!showCompleted}
                  onClick={() => setShowCompleted((value) => !value)}
                >
                  {showCompleted
                    ? t('收起已完成')
                    : t('显示 {v0} 件已完成', { v0: completedTasks })}
                </button>
              )}
              <div className="task-list">
                {visibleTasks.map((task) => (
                  <div className={`task-item ${task.status}`} data-motion="task-item" key={task.id}>
                    {permissions.edit ? (
                      <button
                        disabled={busy}
                        aria-busy={pending === `task:${task.id}`}
                        aria-label={t('{v0}：{v1}', {
                          v0: task.title,
                          v1:
                            task.status === 'todo'
                              ? t('开始处理')
                              : task.status === 'doing'
                                ? t('标记完成')
                                : t('重新打开'),
                        })}
                        onClick={() => void changeTask(task)}
                      >
                        <TaskStateMark
                          state={task.status}
                          pending={pending === `task:${task.id}`}
                        />
                      </button>
                    ) : (
                      <span className="task-status-icon" aria-hidden="true">
                        <TaskStateMark state={task.status} />
                      </span>
                    )}
                    <div>
                      <strong>{task.title}</strong>
                      <small>
                        {task.status === 'todo'
                          ? t('待开始')
                          : task.status === 'doing'
                            ? t('进行中')
                            : t('已完成')}
                      </small>
                      {task.description && <p className="task-description">{task.description}</p>}
                    </div>
                  </div>
                ))}
                {!visibleTasks.length && (tasks.length > 0 || !permissions.edit) && (
                  <p className="quiet-copy">
                    {tasks.length ? t('当前任务都已完成。') : t('团队添加的任务会出现在这里。')}
                  </p>
                )}
              </div>
              {permissions.edit && (
                <form className="task-add" onSubmit={(event) => void addTask(event)}>
                  <input
                    aria-label={t('新任务标题')}
                    placeholder={t('添加一件要做的事')}
                    value={taskTitle}
                    disabled={busy}
                    onChange={(event) => setTaskTitle(event.target.value)}
                    maxLength={120}
                    required
                  />
                  <IconButton
                    label={t('添加任务')}
                    type="submit"
                    disabled={busy || !taskTitle.trim()}
                  >
                    {pending === 'task' ? <Busy label="" /> : <Plus size={19} />}
                  </IconButton>
                </form>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

export function DocumentsView({
  actorId,
  project,
  refreshToken,
  onDirtyChange,
  onUseDocument,
  onPublishDocument,
  onOpenAccount,
  visible,
  captureCover,
  onEditImage,
  requestedDocumentId,
  onDocumentOpened,
  workIntent, onWorkHandled, onOpenCollected, onStatusHost,
}: {
  actorId: string | null;
  project: Project;
  refreshToken: number;
  onDirtyChange: (dirty: boolean) => void;
  onUseDocument?: (doc: ProjectDocument) => void;
  onPublishDocument?: (doc: ProjectDocument) => void;
  onOpenAccount?: () => void;
  visible?: boolean;
  captureCover?: CaptureProjectCover;
  /** Opens a photo from the file center in the image editor (the app's own import flow). */
  onEditImage?: (file: File) => Promise<boolean>;
  workIntent?: WorkIntent | null;
  onWorkHandled?: (id: number) => void;
  onOpenCollected?: (projectId: string, documentId: string) => void;
  onStatusHost?: (host: HTMLDivElement | null) => void;
  requestedDocumentId?: string;
  onDocumentOpened?: () => void;
}) {
  const canEdit = !!actorId && workspacePermissions(project.role).edit;
  const ownerKey = JSON.stringify([actorId, project.id]);
  const [renderedOwner, setRenderedOwner] = useState(ownerKey);
  const retainedDraft = useSyncExternalStore(
    documentDrafts.subscribe,
    () => documentDrafts.get(actorId, project.id),
    () => null,
  );
  const [draftInEditor, setDraftInEditor] = useState(false);
  const editingLineage = useRef<number | null>(null);
  const recoveryDraft = draftInEditor ? null : retainedDraft;
  const pendingSave = retainedDraft?.saveState === 'pending';
  const uncertainCreation = !retainedDraft?.base && retainedDraft?.saveState === 'unknown';
  const [docs, setDocs] = useState<ProjectDocument[]>([]);
  const [selected, setSelected] = useState<ProjectDocument | null>(null);
  const [liveId, setLiveId] = useState<string | null>(null);
  const [livePending, setLivePending] = useState(false);
  const [autoSave, setAutoSave] = useState(false);
  const [reference, setReference] = useState<{ id: string; version: number } | null>(null);
  const [jumpHeading, setJumpHeading] = useState<HeadingArrival>();
  const [linkTrail, setLinkTrail] = useState<{ from: string; to: string }[]>([]);
  const linkRequest = useRef(0);
  const followingLink = useRef(false);
  const live = !!selected && selected.id === liveId;
  const [creating, setCreating] = useState(false);
  const [mobileList, setMobileList] = useState(true);
  const [documentsExpanded, setDocumentsExpanded] = useState(true);
  const [query, setQuery] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [formatting, setFormatting] = useState<DocumentFormat | null>(null);
  const [showFormatting, setShowFormatting] = useState(false);
  const [sharingDocument, setSharingDocument] = useState<{ id: string; title: string } | null>(null);
  const [fileCenter, setFileCenter] = useState(false);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [focusFile, setFocusFile] = useState(false);
  const restoreTools = useRef<HTMLButtonElement>(null);
  const [documentTools, setDocumentTools] = useState<HTMLDivElement | null>(null);
  const focusNewBody = useRef(false);
  const [editorSession, setEditorSession] = useState(0);
  const [sampleOpen, setSampleOpen] = useState(false);
  const [outline, setOutline] = useState<{ owner: string; source: ProjectDocument; deck: ReturnType<typeof editableBriefDeck> } | null>(null);
  const [sheetSource, setSheetSource] = useState(false);
  const projectSheet = useMemo(() => formatting?.paragraphs.length ? null : readProjectSheet(body), [body, formatting]);
  const presentation = useMemo(() => readPresentation(body), [body]);
  const chartUpdates = useMemo(() => chartSourceUpdates(body, docs), [body, docs]);
  const linkedDeck = useMemo(() => !presentation && selected ? docs.flatMap(doc => {
    const source = readPresentation(doc.body)?.source;
    return source?.documentId === selected.id ? [{ doc, version: source.version }] : [];
  }).sort((a, b) => b.version - a.version || b.doc.updatedAt.localeCompare(a.doc.updatedAt))[0] : undefined,
  [docs, selected, presentation]);
  const latestSource = presentation?.source && docs.find(doc => doc.id === presentation.source!.documentId && doc.version > presentation.source!.version);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<'save' | 'read' | null>(null);
  const busy = pending !== null;
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const saveLock = useRef(false);
  const activeOperation = useRef(0);
  const requestGeneration = useRef(0);
  const fileImport = useRef<AbortController | null>(null);
  useEffect(() => () => fileImport.current?.abort(), [fileCenter, ownerKey]);
  const activeOwner = useRef<string | null>(ownerKey);
  activeOwner.current = ownerKey;
  const currentDraft = useRef<DocumentContent>({ title, body, formatting });
  const insertInRichText = useRef<((block: OfficeBlock) => boolean) | null>(null);
  currentDraft.current = { title, body, formatting };
  const confirmation = useConfirmation();
  const documentScope = useRef({ selectedId: selected?.id, version: selected?.version, canEdit });
  documentScope.current = { selectedId: selected?.id, version: selected?.version, canEdit };
  async function confirmDiscard(description: string) {
    const result = await confirmStableScope(
      () => ({
        owner: activeOwner.current,
        retainedRevision: documentDrafts.get(actorId, project.id)?.revision,
        ...documentScope.current,
        ...currentDraft.current,
        saving: saveLock.current,
      }),
      () => confirmation.confirm({ description }),
    );
    if (result === 'changed') setError('文档或项目已更新，请核对当前文字后重新操作。');
    return result === 'confirmed';
  }
  useEffect(() => {
    onDirtyChange(dirty || livePending);
    return () => onDirtyChange(false);
  }, [dirty, livePending, onDirtyChange]);
  useEffect(() => {
    const controller = new AbortController();
    const generation = ++requestGeneration.current;
    setLoading(true);
    if (!actorId) return () => controller.abort();
    api<unknown>(`/projects/${project.id}/documents`, {
      signal: controller.signal,
    })
      .then((value) => {
        if (
          !controller.signal.aborted &&
          generation === requestGeneration.current &&
          activeOwner.current === ownerKey
        )
          setDocs(projectDocumentsFromResponse(value));
      })
      .catch(
        (e) =>
          !controller.signal.aborted &&
          activeOwner.current === ownerKey &&
          setError(errorMessage(e)),
      )
      .finally(
        () => !controller.signal.aborted && activeOwner.current === ownerKey && setLoading(false),
      );
    return () => controller.abort();
  }, [actorId, project.id, refreshToken, reloadToken]);
  useEffect(() => {
    activeOwner.current = ownerKey;
    setRenderedOwner(ownerKey);
    activeOperation.current++;
    saveLock.current = false;
    setPending(null);
    setDraftInEditor(false);
    editingLineage.current = null;
    setSelected(null);
    setLiveId(null);
    setLivePending(false);
    setAutoSave(false);
    setReference(null);
    setFileCenter(false);
    setJumpHeading(undefined);
    setLinkTrail([]);
    setCreating(false);
    setMobileList(true);
    setDocs([]);
    setQuery('');
    setTitle('');
    setBody('');
    setFormatting(null);
    setShowFormatting(false);
    setEditorSession(n => n + 1); setSheetSource(false);
    setDirty(false);
    setConflict(false);
    setError(null);
    return () => {
      if (activeOwner.current === ownerKey) activeOwner.current = null;
      activeOperation.current++;
      requestGeneration.current++;
    };
  }, [ownerKey]);

  useEffect(
    () =>
      documentDrafts.subscribeSaves((notice) => {
        if (
          activeOwner.current !== ownerKey ||
          notice.actorId !== actorId ||
          notice.projectId !== project.id
        )
          return;
        requestGeneration.current++;
        const saved = { ...notice.document };
        setDocs((previous) => [saved, ...previous.filter((item) => item.id !== saved.id)]);
        if (editingLineage.current !== notice.lineage) return;
        // A known receipt can arrive after this editor was remounted. Advance only
        // its matching lineage's base; never replace text entered after recovery.
        setSelected(saved);
        setCreating(false);
        setConflict(false);
        setDirty(
          currentDraft.current.title.trim() !== saved.title ||
            currentDraft.current.body !== saved.body || !sameDocumentFormat(currentDraft.current.formatting, saved.formatting),
        );
      }),
    [actorId, project.id, ownerKey],
  );

  useEffect(
    () =>
      documentDrafts.subscribeDiscards((notice) => {
        if (
          activeOwner.current !== ownerKey ||
          notice.actorId !== actorId ||
          notice.projectId !== project.id ||
          notice.lineage !== editingLineage.current
        )
          return;
        // AccountCenter can explicitly discard this editor's draft while its modal
        // is open. Resolve both copies together, without treating a save as discard.
        const base = notice.base ? { ...notice.base } : null;
        activeOperation.current++;
        requestGeneration.current++;
        saveLock.current = false;
        editingLineage.current = null;
        currentDraft.current = { title: base?.title ?? '', body: base?.body ?? '', formatting: base?.formatting };
        setSelected(base);
        setTitle(currentDraft.current.title);
        setBody(currentDraft.current.body);
        setFormatting(base?.formatting ?? null);
        setShowFormatting(!!base?.formatting?.paragraphs.length);
        setEditorSession(n => n + 1); setSheetSource(false);
        setPending(null);
        setCreating(false);
        setDraftInEditor(!!base);
        setDirty(false);
        setConflict(false);
        setError(null);
        if (!base) setMobileList(true);
      }),
    [actorId, project.id, ownerKey],
  );

  function updateDraft(next: DocumentContent): boolean {
    if (!actorId || activeOwner.current !== ownerKey || !canEdit) return false;
    const previous = documentDrafts.get(actorId, project.id);
    const base = previous && previous.lineage === editingLineage.current ? previous.base : selected;
    const changed = next.title !== (base?.title ?? '') || next.body !== (base?.body ?? '') ||
      !sameDocumentFormat(next.formatting, base?.formatting);
    const awaitingResult = !!previous && previous.saveState !== 'idle';
    const retainReversion = awaitingResult || conflict || !!newerVersion;
    if (changed || retainReversion) {
      const captured = documentDrafts.put({
        actorId,
        projectId: project.id,
        projectTitle: project.title,
        base,
        ...next,
      });
      if (!captured.ok) {
        setError(
          captured.reason === 'capacity'
            ? '本页保留的文档草稿已达上限。请先返回已有草稿的项目保存，或导出并丢弃，再编辑新的文档。'
            : '文字超过草稿保留范围，本次输入未应用。',
        );
        return false;
      }
      editingLineage.current = captured.draft.lineage;
    } else {
      if (previous) documentDrafts.remove(actorId, project.id, previous.revision);
      editingLineage.current = null;
    }
    // Synchronous capture precedes React state: a session update/unmount in the
    // same turn cannot discard the last typed character.
    currentDraft.current = next;
    setTitle(next.title);
    setBody(next.body);
    setFormatting(next.formatting ?? null);
    setDirty(changed || retainReversion);
    setDraftInEditor(true);
    return true;
  }

  function recoverDraft() {
    const draft = documentDrafts.get(actorId, project.id);
    if (!draft || busy || activeOwner.current !== ownerKey) return;
    setSelected(draft.base ? { ...draft.base } : null);
    setCreating(!draft.base);
    currentDraft.current = { title: draft.title, body: draft.body, formatting: draft.formatting };
    setFormatting(draft.formatting ?? null);
    setShowFormatting(!draft.base || !!draft.formatting?.paragraphs.length);
    setEditorSession(n => n + 1); setSheetSource(false);
    setTitle(draft.title);
    setBody(draft.body);
    setDirty(true);
    setDraftInEditor(true);
    editingLineage.current = draft.lineage;
    setMobileList(false);
    setError(null);
    setConflict(false);
  }

  function exportDraft() {
    const draft = documentDrafts.get(actorId, project.id);
    if (!draft || activeOwner.current !== ownerKey) return;
    try {
      downloadBlob(
        new Blob([serializeDocumentDraft(draft)], { type: 'application/json;charset=utf-8' }),
        `${filenameBase(draft.title || '未命名文档')}-未保存草稿.json`,
      );
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  async function discardRecovery() {
    const draft = documentDrafts.get(actorId, project.id);
    if (!draft || !actorId || busy || pendingSave) return;
    if (
      !(await confirmDiscard(
        '丢弃这份保留在本页的未保存草稿？此操作不会取消已经提交的保存请求，也不会删除云端文档。',
      ))
    )
      return;
    if (activeOwner.current !== ownerKey) return;
    if (!documentDrafts.discard(actorId, project.id, draft.revision)) {
      setError('草稿已经变化，请重新核对后操作。');
      return;
    }
    setError(null);
  }

  async function choose(doc: ProjectDocument | null, imported?: DocumentContent, saveImmediately = true, justSaved?: ProjectDocument) {
    if (doc) focusNewBody.current = false;
    if (saveLock.current || pendingSave || (!doc && !canEdit)) return false;
    if (livePending) {
      setError('共编的本机修改还在同步。请先退出共编并保留草稿，再切换文档。');
      return false;
    }
    if (recoveryDraft) {
      setError('请先恢复或丢弃本页保留的草稿，再切换文档；可以先导出一份。');
      return false;
    }
    if (justSaved && (documentDrafts.get(actorId, project.id) || currentDraft.current.body !== justSaved.body ||
        currentDraft.current.title.trim() !== justSaved.title || !sameDocumentFormat(currentDraft.current.formatting, justSaved.formatting))) return false;
    if (!justSaved && dirty && autoSave && selected && !conflict && !newerVersion &&
        retainedDraft?.saveState === 'idle' && title.trim()) {
      const saved = await persistCurrentDraft();
      if (!saved || activeOwner.current !== ownerKey || documentDrafts.get(actorId, project.id)) return false;
      if (doc?.id === saved.id) doc = saved;
    } else if (
      !justSaved && dirty &&
      !(await confirmDiscard(
        uncertainCreation
          ? '上次新建结果尚未确认。建议先导出草稿；切换会丢弃本页文字，但不会取消已经提交的保存请求。确定切换吗？'
          : '这份文档还有未保存的修改。放弃修改并切换吗？',
      ))
    )
      return false;
    if (activeOwner.current !== ownerKey) return false;
    const previous = documentDrafts.get(actorId, project.id);
    if (previous && actorId) documentDrafts.remove(actorId, project.id, previous.revision);
    let next: DocumentContent = { title: doc?.title ?? '', body: doc?.body ?? '', formatting: doc?.formatting };
    editingLineage.current = null;
    if (imported && actorId) {
      const captured = documentDrafts.put({ ...imported, actorId, projectId: project.id, projectTitle: project.title, base: null });
      if (!captured.ok) {
        setError('文字超过草稿保留范围，本次输入未应用。');
        return false;
      }
      next = imported;
      editingLineage.current = captured.draft.lineage;
    }
    setSelected(doc);
    setOutline(null);
    setLiveId(null);
    setJumpHeading(undefined);
    setCreating(!doc);
    setMobileList(false);
    setTitle(next.title);
    setBody(next.body);
    currentDraft.current = next;
    setFormatting(next.formatting ?? null);
    setShowFormatting(!doc || !!next.formatting?.paragraphs.length);
    setEditorSession(n => n + 1); setSheetSource(false);
    setDraftInEditor(true);
    setDirty(!!imported);
    setError(null);
    setConflict(false);
    if (imported && saveImmediately) await persistCurrentDraft();
    return true;
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (
      saveLock.current ||
      pendingSave ||
      uncertainCreation ||
      !canEdit ||
      !title.trim() ||
      title.trim().length > 120 ||
      (!dirty && selected)
    )
      return;
    await persistCurrentDraft();
  }
  async function persistCurrentDraft() {
    if (saveLock.current || activeOwner.current !== ownerKey || !canEdit) return;
    const operation = ++activeOperation.current;
    const capturedDraft = documentDrafts.get(actorId, project.id);
    if (!capturedDraft || !documentDrafts.beginSave(capturedDraft)) {
      setError('草稿状态已变化，请先核对当前内容再保存。');
      return;
    }
    saveLock.current = true;
    setPending('save');
    setError(null);
    const snapshot = {
      title: capturedDraft.title.trim(),
      body: capturedDraft.body,
      ...(capturedDraft.formatting || capturedDraft.base?.formatting
        ? { formatting: capturedDraft.formatting ?? null } : {}),
    };
    let receipt: ProjectDocument | undefined;
    try {
      const result = await api<{ document?: unknown }>(
        capturedDraft.base
          ? `/documents/${capturedDraft.base.id}`
          : `/projects/${project.id}/documents`,
        jsonRequest(capturedDraft.base ? 'PATCH' : 'POST', {
          ...snapshot,
          ...(capturedDraft.base ? { expectedVersion: capturedDraft.base.version } : {}),
        }),
      );
      if (!isDocumentSaveReceipt(capturedDraft, result?.document))
        throw new Error('保存回执不完整，当前草稿已保留。请核对云端列表，不要重复新建。');
      receipt = result.document;
      // Receipt settlement is lineage-scoped and safe after unmount/expiry;
      // explicit actor cleanup removes that lineage and cannot be resurrected.
      documentDrafts.acknowledgeSave(capturedDraft, result.document);
      if (activeOwner.current !== ownerKey || activeOperation.current !== operation) return;
      const generation = ++requestGeneration.current;
      const list = projectDocumentsFromResponse(
        await api<unknown>(`/projects/${project.id}/documents`),
      );
      if (activeOwner.current === ownerKey && generation === requestGeneration.current)
        setDocs(list);
    } catch (e) {
      if (!receipt)
        documentDrafts.finishUnconfirmedSave(
          capturedDraft,
          e instanceof ApiError && e.status >= 400 && e.status < 500,
        );
      if (activeOwner.current === ownerKey && activeOperation.current === operation) {
        setError(
          receipt
            ? t('文档已保存，但列表暂未刷新。{reason}', { reason: t(errorMessage(e)) })
            : errorMessage(e),
        );
        if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') setConflict(true);
      }
    } finally {
      if (activeOperation.current === operation) {
        saveLock.current = false;
        if (activeOwner.current === ownerKey) setPending(null);
      }
    }
    return receipt;
  }
  async function readLatest() {
    if (!selected || saveLock.current || pendingSave) return;
    if (dirty && !(await confirmDiscard('读取最新版本会替换当前未保存的文字。确定继续吗？')))
      return;
    if (activeOwner.current !== ownerKey) return;
    const operation = ++activeOperation.current;
    const replacedDraft = documentDrafts.get(actorId, project.id);
    saveLock.current = true;
    setPending('read');
    setError(null);
    try {
      const generation = ++requestGeneration.current;
      const list = projectDocumentsFromResponse(
        await api<unknown>(`/projects/${project.id}/documents`),
      );
      if (
        activeOwner.current !== ownerKey ||
        activeOperation.current !== operation ||
        documentScope.current.selectedId !== selected.id ||
        documentScope.current.version !== selected.version ||
        documentDrafts.get(actorId, project.id)?.revision !== replacedDraft?.revision
      )
        return;
      const latest = list.find((doc) => doc.id === selected.id);
      if (!latest) throw new Error('这份文档已不可访问，请重新选择文档。');
      if (generation === requestGeneration.current) setDocs(list);
      setSelected(latest);
      setTitle(latest.title);
      setBody(latest.body);
      currentDraft.current = { title: latest.title, body: latest.body, formatting: latest.formatting };
      setFormatting(latest.formatting ?? null);
      setShowFormatting(!!latest.formatting?.paragraphs.length);
      setEditorSession(n => n + 1); setSheetSource(false);
      if (replacedDraft && actorId)
        documentDrafts.remove(actorId, project.id, replacedDraft.revision);
      editingLineage.current = null;
      setDirty(false);
      setConflict(false);
    } catch (e) {
      if (activeOwner.current === ownerKey && activeOperation.current === operation)
        setError(errorMessage(e));
    } finally {
      if (activeOperation.current === operation) {
        saveLock.current = false;
        if (activeOwner.current === ownerKey) setPending(null);
      }
    }
  }
  const visibleDocs = docs.filter((doc) =>
    doc.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const newerVersion =
    selected && docs.some((doc) => doc.id === selected.id && doc.version > selected.version);
  useEffect(() => { setFileMenuOpen(false); setFocusFile(false); }, [selected?.id, mobileList]);
  useEffect(() => { if (focusFile) restoreTools.current?.focus({preventScroll:true}); }, [focusFile]);
  const openingRequested = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedDocumentId) { openingRequested.current = null; return; }
    if (loading || renderedOwner !== ownerKey || openingRequested.current === requestedDocumentId) return;
    openingRequested.current = requestedDocumentId;
    const requested = requestedDocumentId;
    const valid = () => activeOwner.current === ownerKey && openingRequested.current === requested;
    async function openRequested() {
      try {
        let target = docs.find(doc => doc.id === requested);
        if (!target) {
          const response = await api<{documents: ProjectDocument[]}>('/projects/' + project.id + '/documents');
          if (!valid()) return;
          target = projectDocumentsFromResponse(response).find(doc => doc.id === requested);
        }
        if (!valid()) return;
        if (target) await choose(target);
        else setError('链接的文档不存在，或你没有访问权限。');
      } catch (cause) { if (valid()) setError(errorMessage(cause)); }
      finally { if (valid()) onDocumentOpened?.(); }
    }
    void openRequested();
  }, [requestedDocumentId, loading, docs, ownerKey, renderedOwner]);
  useEffect(() => {
    if (selected && !requestedDocumentId && renderedOwner === ownerKey) rememberOfficeLocation(project.id, selected.id);
  }, [project.id, selected?.id, requestedDocumentId, ownerKey, renderedOwner]);
  const handledCreation = useRef(0);
  useEffect(() => {
    if (!workIntent || loading || renderedOwner !== ownerKey || handledCreation.current === workIntent.id) return;
    handledCreation.current = workIntent.id;
    onWorkHandled?.(workIntent.id);
    if (workIntent.kind === 'files') { setFileCenter(true); return; }
    if (!canEdit) { setError('当前项目没有编辑权限。'); return; }
    focusNewBody.current = ['document','brief','meeting','sheet'].includes(workIntent.kind);
    void choose(null, blankWork(workIntent.kind)).then(opened => {
      if (opened && activeOwner.current === ownerKey) setAutoSave(true);
      else focusNewBody.current = false;
    });
  }, [workIntent, loading, renderedOwner, ownerKey, canEdit]);
  const flushOfficeDraft = useRef(persistCurrentDraft);
  flushOfficeDraft.current = persistCurrentDraft;
  useEffect(() => {
    if (!autoSave || !canEdit || !selected || !dirty || busy || live ||
        conflict || newerVersion || pendingSave || retainedDraft?.saveState !== 'idle' || error || !title.trim()) return;
    const timer = setTimeout(() => { void flushOfficeDraft.current(); }, 1650);
    return () => clearTimeout(timer);
  }, [autoSave, canEdit, selected, dirty, busy, live, conflict, newerVersion, pendingSave,
      retainedDraft?.saveState, error, title, body, formatting]);
  function updateLiveDocument(document: ProjectDocument) {
    if (activeOwner.current !== ownerKey || liveId !== document.id || documentScope.current.selectedId !== document.id) return;
    setSelected(document);
    setDocs(items => items.some(item => item.id === document.id && item.version > document.version)
      ? items : [document, ...items.filter(item => item.id !== document.id)]);
    setTitle(document.title);
    setBody(document.body);
    setFormatting(document.formatting ?? null);
    currentDraft.current = document;
  }
  function receiveFormDocument(saved: ProjectDocument) {
    if (activeOwner.current !== ownerKey || documentScope.current.selectedId !== saved.id) return;
    setReloadToken(token => token + 1);
    if (documentScope.current.selectedId !== saved.id || (documentScope.current.version ?? 0) > saved.version ||
        documentDrafts.get(actorId, project.id) || saveLock.current) return;
    setSelected(saved); setTitle(saved.title); setBody(saved.body); setFormatting(saved.formatting ?? null);
    currentDraft.current = saved;
  }
  function openReference(id: string, version: number) {
    setReference({ id, version });
  }
  async function makePresentation() {
    if (!selected || !canEdit || live || recoveryDraft || conflict || newerVersion ||
        saveLock.current || uncertainCreation || pendingSave) return;
    try {
      const source = dirty ? await persistCurrentDraft() : selected;
      if (!source || activeOwner.current !== ownerKey || documentDrafts.get(actorId, project.id) ||
          documentScope.current.selectedId !== source.id || !documentScope.current.canEdit) return;
      if (readProjectSheet(source.body)) {
        await createFromSource(source, presentationFromBrief(source));
      } else {
        setOutline({ owner: ownerKey, source, deck: editableBriefDeck(source) });
      }
    } catch (cause) { setError(errorMessage(cause)); }
  }
  async function createFromSource(source: ProjectDocument, next: string) {
    const suffix = t('汇报演示') + (linkedDeck ? ' V' + source.version : '');
    const name = source.title.slice(0, 117 - suffix.length) + ' · ' + suffix;
    if (await choose(null, { title: name, body: next }, true, source)) setAutoSave(true);
  }
  async function acceptOutline(body: string) {
    if (!outline || outline.owner !== ownerKey || activeOwner.current !== ownerKey) return;
    const source = outline.source;
    const latest = projectDocumentsFromResponse(await api<unknown>(`/projects/${project.id}/documents`)).find(doc => doc.id === source.id);
    if (activeOwner.current !== ownerKey || documentScope.current.selectedId !== source.id) return;
    if (!latest || !documentScope.current.canEdit || latest.version !== source.version ||
        documentScope.current.version !== source.version || documentDrafts.get(actorId, project.id)) {
      setOutline(null);
      setError(t('讲义状态已变化，请读取最新版本后重新审阅。'));
      return;
    }
    await createFromSource(source, body);
    setOutline(null);
  }
  // Read the current project list before following or returning along a reference.
  // A link can point to a new report, or to a document the member can no longer read.
  async function openLinkedDocument(id: string, heading?: string, returning = false) {
    if (followingLink.current) return;
    const from = documentScope.current.selectedId;
    const arrival = heading ? { address: heading, request: ++linkRequest.current } : undefined;
    if (from === id) {
      if (arrival) setShowFormatting(true);
      setJumpHeading(arrival);
      return;
    }
    followingLink.current = true;
    const stillHere = () => activeOwner.current === ownerKey && documentScope.current.selectedId === from;
    try {
      const list = projectDocumentsFromResponse(await api<unknown>(`/projects/${project.id}/documents`, { cache: 'no-store' }));
      if (!stillHere()) return;
      setDocs(list);
      const target = list.find((item) => item.id === id);
      if (!target) {
        setError('链接的文档不存在，或你没有访问权限。');
        return;
      }
      if (!await choose(target) || activeOwner.current !== ownerKey) return;
      if (from) setLinkTrail((trail) => returning
        ? trail.slice(0, -1)
        : [...trail.slice(-19), { from, to: id }]);
      if (arrival) setShowFormatting(true);
      setJumpHeading(arrival);
    } catch (cause) {
      if (stillHere()) setError(errorMessage(cause));
    } finally {
      followingLink.current = false;
    }
  }
  const backlinkIndex = useMemo(() => documentBacklinks(docs), [docs]);
  const backlinks = (selected && backlinkIndex.get(selected.id.toLowerCase())) ?? [];
  const backlinkButton = (doc: ProjectDocument) => (
    <button key={doc.id} type="button" title={doc.title} onClick={() => void openLinkedDocument(doc.id)}>{doc.title}</button>
  );
  const linkTargets = docs.filter((doc) => doc.id !== selected?.id);
  const previousLink = linkTrail.at(-1);
  const linkBack = previousLink && previousLink.to === selected?.id ? docs.find((doc) => doc.id === previousLink.from) : undefined;
  function insertOfficeBlock(block: OfficeBlock) {
    if (insertInRichText.current) return insertInRichText.current(block);
    const current = currentDraft.current;
    const body = current.body + (current.body ? '\n\n' : '') + writeOfficeBlock(block) + '\n';
    if (!updateDraft({ ...current, body, formatting: rebaseDocumentFormat(current.body, body, current.formatting) })) return false;
    setShowFormatting(true);
    return true;
  }
  async function prepareFile(draft: DocumentDraft) {
    if (activeOwner.current !== ownerKey || !documentScope.current.canEdit) return null;
    if (!draft.embeddedPictures?.length) return draft;
    fileImport.current?.abort();
    const controller = new AbortController();
    fileImport.current = controller;
    const selectedId = documentScope.current.selectedId;
    try {
      const { materializeOfficeDraft } = await import('../file-center/save-office-images');
      const result = await materializeOfficeDraft(draft, project.id, controller.signal);
      return controller.signal.aborted || activeOwner.current !== ownerKey ||
        documentScope.current.selectedId !== selectedId || !documentScope.current.canEdit ? null : result;
    } finally {
      if (fileImport.current === controller) fileImport.current = null;
    }
  }
  async function appendFile(input: DocumentDraft) {
    const draft = await prepareFile(input);
    if (!draft) return false;
    if (!canEdit || !actorId || live || saveLock.current || pendingSave || activeOwner.current !== ownerKey ||
      documentScope.current.selectedId !== selected?.id || (!selected && !creating)) return false;
    const current = currentDraft.current;
    const combined = appendDocumentDraft(current, draft);
    if (!combined || !updateDraft({ ...current, ...combined })) return false;
    if (combined.formatting?.paragraphs.length) setShowFormatting(true);
    return true;
  }
  if (!actorId || renderedOwner !== ownerKey)
    return (
      <div className="content-view studio-view documents-view">
        <FeatureSkeleton profile="documents" label={t('正在同步文档账号')} />
      </div>
    );
  const editing = !mobileList && (!!selected || (creating && canEdit) || dirty);
  return (
    <OfficeSurface editing={editing} onStatusHost={onStatusHost} visible={visible}><div className="content-view studio-view documents-view"
      data-focus-file={focusFile || undefined} onKeyDown={event => {
        if (focusFile && event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
          event.preventDefault(); setFocusFile(false);
        }
      }} data-office-editing={editing || undefined} data-office-kind={presentation ? 'slides' : projectSheet ? 'sheet' : 'document'}>
          {fileCenter && (
            <Suspense fallback={<FeatureSkeleton profile="documents" label={t('正在打开文件中心')} />}>
              <FileCenter
                onClose={() => setFileCenter(false)}
                onEditImage={canEdit ? onEditImage : undefined}
                onAppend={canEdit && !live && !presentation && !projectSheet && (selected || creating) ? appendFile : undefined}
                onImport={canEdit ? async (draft) => {
                  const imported = await prepareFile(draft);
                  if (!imported) return false;
                  const ok = await choose(null, { title: imported.title, body: imported.body, ...(imported.formatting ? { formatting: imported.formatting } : {}) });
                  if (ok) setFileCenter(false);
                  return ok;
                } : undefined}
              />
            </Suspense>
          )}
      {confirmation.dialog}
      {outline?.owner === ownerKey && outline.source.id === selected?.id && canEdit && <BriefOutline key={outline.source.id + ':' + outline.source.version}
        deck={outline.deck} sourceTitle={outline.source.title} onCreate={acceptOutline} onClose={() => setOutline(null)}/>}
      {reference && <OfficeReferenceDialog key={reference.id + ':' + reference.version} {...reference}
        onOpenCurrent={reference.id === selected?.id ? undefined : () => {
          const target = reference.id;
          setReference(null);
          void openLinkedDocument(target);
        }} onClose={() => setReference(null)} />}
      <div className="view-heading" data-motion="view-header">
        <div>
          <h1 className="sr-only">{project.title}</h1>
        </div>
        <span className="studio-count">
          <FileText size={17} />
          {loading ? t('读取中') : t('{v0} 份文档', { v0: docs.length })}
        </span>
      </div>
      {recoveryDraft && (
        <section
          className="document-draft-recovery"
          aria-label={t('保留的未保存草稿')}
          data-testid="document-draft-recovery"
        >
          <div className="document-draft-copy">
            <span className="document-draft-kicker">
              <NotePencil size={16} aria-hidden />
              {t('本页保留了一份未保存草稿')}
            </span>
            <h2>{recoveryDraft.title || t('未命名文档')}</h2>
            <p>
              {recoveryDraft.base
                ? t('基于版本 {v0} · ', { v0: recoveryDraft.base.version })
                : t('尚未确认云端版本 · ')}
              {recoveryDraft.body.length.toLocaleString(getLocale())}{' '}
              {t('字。恢复后需自行保存；刷新或关闭本页会丢失草稿。')}
            </p>
          </div>
          <div className="document-draft-actions">
            <button
              type="button"
              className="button button-primary"
              disabled={busy}
              onClick={recoverDraft}
              data-testid="document-draft-recover"
            >
              <NotePencil size={16} aria-hidden />
              {canEdit ? t('恢复编辑') : t('查看草稿')}
            </button>
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={exportDraft}
              data-testid="document-draft-export"
            >
              <DownloadSimple size={16} aria-hidden />
              {t('导出草稿')}
            </button>
            <button
              type="button"
              className="text-button"
              disabled={busy || pendingSave}
              onClick={() => void discardRecovery()}
              data-testid="document-draft-discard"
            >
              {t('丢弃草稿')}
            </button>
          </div>
        </section>
      )}
      {retainedDraft && retainedDraft.saveState !== 'idle' && (
        <div
          className="document-draft-status"
          role="status"
          data-testid="document-draft-save-state"
        >
          <p>
            {pendingSave
              ? t('上次保存请求仍在等待结果。你可以继续整理文字，结果确认前不会再次提交。')
              : uncertainCreation
                ? t(
                    '上次新建结果尚未确认，当前已暂停再次新建。请刷新云端列表核对；先导出草稿，再决定打开已有文档或丢弃本页草稿。',
                  )
                : t('上次保存结果尚未确认。文字仍保留在本页，请先核对云端版本。')}
          </p>
          <button
            type="button"
            className="text-button"
            disabled={loading || busy}
            onClick={() => setReloadToken((value) => value + 1)}
          >
            <ArrowClockwise size={15} aria-hidden />
            {t('刷新云端列表')}
          </button>
        </div>
      )}
      {!canEdit && (
        <p className="studio-access-note">
          <Eye size={16} />
          {dirty
            ? t('当前编辑权限已变化，未保存的文字仍保留，可选择并复制。')
            : t('当前为浏览模式，可以查看和复制项目文档。')}
        </p>
      )}
      {!selected && !creating && <InlineError message={error} />}
      <div className="documents-layout document-workspace" data-mobile-view={mobileList ? 'list' : 'editor'}>
        {!editing && <aside
          className="surface document-list"
          data-motion="document-list"
          aria-label={t('项目文档列表')}
        >
          {(selected || creating || dirty) && (
            <button
              type="button"
              className="document-continue text-button"
              onClick={() => setMobileList(false)}
            >
              {t('继续编辑当前文档')}
              <ArrowRight size={16} />
            </button>
          )}
          {canEdit && (
            <button
              className="button button-secondary button-full"
              disabled={busy || pendingSave || !!recoveryDraft}
              onClick={() => choose(null)}
            >
              <Plus size={17} />
              {t('新建文档')}
            </button>
          )}
          {canEdit && <details className="document-new-options"><summary>{t('更多新建方式')}</summary>
            <div className="office-new-files" aria-label={t('新建文件')}>
              <button type="button" className="text-button" disabled={busy || pendingSave || !!recoveryDraft}
                onClick={() => void choose(null, { title: t('未命名演示'), body: writePresentation(blankPresentation(t('幻灯片') + ' 1'))! })
                  .then(opened => { if (opened) setAutoSave(true); })}>
                {t('新建演示')}
              </button>
              <button type="button" className="text-button" disabled={busy || pendingSave || !!recoveryDraft}
                onClick={() => void choose(null, { title: t('未命名工作表'), body: emptyProjectSheet([t('名称'), t('数值'), t('结果')]) })
                  .then(opened => { if (opened) setAutoSave(true); })}>
                {t('新建工作表')}
              </button>
            </div>
          <ChoiceSelect className="document-template-chooser" ariaLabel={t('从模板新建')}
            placeholder={t('从模板新建')} value=""
            disabled={busy || !!pendingSave || !!recoveryDraft}
            options={[
              { value: 'report', label: t('项目简报') },
              { value: 'brief', label: t('创作简报') },
              { value: 'meeting', label: t('会议笔记') },
            ]}
            onValueChange={(value) => {
              const headings = value === 'report' ? ['主要结论', '数据与配图', '后续行动'] :
                value === 'brief' ? ['创作目标', '素材与参考', '交付要求'] : ['讨论事项', '结论', '待办'];
              void choose(null, {
                title: t(value === 'report' ? '项目简报' : value === 'brief' ? '创作简报' : '会议笔记'),
                body: headings.map((heading) => `## ${t(heading)}\n\n`).join('\n'),
              }, false);
            }} />
          <SpreadsheetImport key={'spreadsheet-import:' + ownerKey} disabled={busy || !!pendingSave || !!recoveryDraft}
            onImport={(draft) => choose(null, draft)} /></details>}
          <button type="button" className="text-button document-file-center" onClick={() => setFileCenter(true)}>
            <FolderOpen size={16} aria-hidden />
            {t('打开文件')}
          </button>
          {onOpenCollected && <DocumentCollections key={'collections:' + ownerKey} project={project} selected={selected}
            canEdit={canEdit} onOpen={onOpenCollected} />}
          {docs.length > 0 && (
            <label className="document-search">
              <MagnifyingGlass size={16} />
              <input
                aria-label={t('搜索项目文档')}
                placeholder={t('查找文档…')}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          )}
          {loading && <FeatureSkeleton profile="panel" label={t('正在读取')} compact />}
          <div className="document-tree-reference" data-open={documentsExpanded}>
          <button type="button" className="document-tree-root" aria-expanded={documentsExpanded}
            onClick={() => setDocumentsExpanded((value) => !value)}>
            <FolderOpen size={16} aria-hidden />
            <span>{project.title}</span><small>{docs.length}</small>
          </button>
          <div className="document-tree-fold" inert={!documentsExpanded}>
          <ul className="document-rows">
            {visibleDocs.map((doc) => (
              <li key={doc.id}>
              <button
                className={`document-row ${selected?.id === doc.id ? 'selected' : ''}`}
                aria-pressed={selected?.id === doc.id}
                disabled={busy || pendingSave || !!recoveryDraft}
                onClick={() => choose(doc)}
              >
                <FileText size={16} />
                <span title={doc.title}>
                  {doc.title}
                  <small>
                    V{doc.version} · {formatDate(doc.updatedAt)}
                  </small>
                </span>
              </button>
              </li>
            ))}
          </ul>
          </div>
          </div>
          {!loading && query && !visibleDocs.length && <p className="quiet-copy">{t('没有符合条件的文档。')}</p>}
          <button
            className="text-button document-refresh"
            disabled={loading || busy}
            onClick={() => {
              setError(null);
              setReloadToken((value) => value + 1);
            }}
          >
            <ArrowClockwise size={15} />
            {t('刷新列表')}
          </button>
        </aside>}
        {editing ? (
          <form
            className="surface document-editor"
            onKeyDown={event => {
              if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && !event.nativeEvent.isComposing) {
                event.preventDefault(); event.stopPropagation();
                event.currentTarget.querySelector<HTMLButtonElement>('.office-save-command:not(:disabled)')?.click();
              }
            }}
            onSubmit={(event) => void save(event)}
            data-motion="document-editor"
          >
            {focusFile && <button type="button" ref={restoreTools} className="office-command office-restore-tools" aria-label={t('显示编辑工具')} title={t('显示编辑工具')} onClick={() => setFocusFile(false)}><CornersIn size={18}/></button>}
            <header key={selected?.id ?? ownerKey} className="document-editor-label office-file-bar" aria-label={t('文件工具')}>
              <button type="button" className="office-command document-back" title={t('文档列表')} aria-label={t('文档列表')}
                onClick={() => setMobileList(true)}><ArrowLeft size={20}/></button>
            <input
              className="document-title"
              aria-label={t('文档标题')}
              placeholder={t('文档标题')}
              value={title}
              readOnly={!canEdit || pending === 'read' || live}
              onChange={(event) => {
                updateDraft({ ...currentDraft.current, title: event.target.value });
              }}
              maxLength={120}
              required
            />
              <span
                className={dirty ? 'document-save-state is-dirty' : 'document-save-state'}
                aria-live="polite"
              >
                {busy || pendingSave ? (
                  <StatusMark
                    state="running"
                    size="small"
                    label={pending === 'read' ? t('读取中') : t('保存中')}
                  />
                ) : retainedDraft?.saveState === 'unknown' ? (
                  <StatusMark state="unknown" size="small" label={t('保存结果待确认')} />
                ) : !canEdit ? (
                  t('只读文档')
                ) : dirty ? (
                  t('有未保存修改')
                ) : selected ? (
                  <StatusMark state="done" size="small" label={t('已保存')} />
                ) : (
                  t('尚未保存')
                )}
              </span>

              <div className="office-file-actions">
                <div ref={setDocumentTools} className="office-document-commands"/>
            {linkBack && <button type="button" className="text-button document-link-back" disabled={busy || livePending}
              onClick={() => void openLinkedDocument(linkBack.id, undefined, true)}>
              <ArrowLeft size={15} aria-hidden />{t('返回 {v0}', { v0: linkBack.title })}
            </button>}
                {(presentation?.source || backlinks.length > 0 || chartUpdates || selected?.body.includes('源表版本 V')) && (
                  <OfficeMenu label="来源与引用" icon={<LinkIcon size={18}/>} className="office-source-menu">
            {selected && !presentation && !projectSheet && <SheetReportOrigin key={ownerKey+':'+selected.id}
              doc={selected} canRefresh={canEdit && !dirty && !live && !pendingSave && !busy && !newerVersion && !conflict}
              saved={receiveFormDocument} open={id=>void openLinkedDocument(id)}/>}
            {presentation?.source && <button type="button" className="text-button document-link-back"
              onClick={() => openReference(presentation.source!.documentId, presentation.source!.version)}>
              <FileText size={15} aria-hidden />{t('查看来源文档 V{v0}', { v0: presentation.source.version })}
            </button>}
            {latestSource && <button type="button" className="text-button document-link-back" disabled={busy || pendingSave}
              onClick={() => void openLinkedDocument(latestSource.id)}>{t('打开新版来源 V{v0}', { v0: latestSource.version })}</button>}
            {selected && latestSource && !dirty && !live && canEdit && latestSource.body.includes('源表版本 V') && <ReportPresentationUpdate
              key={selected.id + ':' + selected.version + ':' + latestSource.id + ':' + latestSource.version}
              document={selected} source={latestSource} projectId={project.id} disabled={busy || pendingSave || !!newerVersion || conflict}
              apply={next => {
                if (activeOwner.current !== ownerKey || !documentScope.current.canEdit || documentScope.current.selectedId !== selected.id ||
                    documentScope.current.version !== selected.version || currentDraft.current.body !== selected.body ||
                    documentDrafts.get(actorId, project.id) || saveLock.current) return false;
                return updateDraft({ ...currentDraft.current, body: next, formatting: null });
              }} />}
            {!live && chartUpdates && canEdit && <ChartUpdatesPanel key={selected?.id ?? ownerKey} updates={chartUpdates}
              disabled={busy || pendingSave || !!newerVersion || conflict} onApply={keys => {
                try {
                  const next = chartUpdates.apply(keys);
                  if (updateDraft({ ...currentDraft.current, body: next, formatting: presentation ? null : rebaseDocumentFormat(body, next, formatting) })) {
                    setEditorSession(n => n + 1);
                    setError(null);
                  }
                } catch (cause) { setError(errorMessage(cause)); }
              }}/>}
            {backlinks.length > 0 && (
              <nav className="document-backlinks" aria-label={t('反向链接')}>
                <span>{t('{v0} 份文档链接到这里', { v0: backlinks.length })}</span>
                {backlinks.slice(0, 8).map(backlinkButton)}
                {backlinks.length > 8 && <details key={selected?.id}>
                  <summary>{t('更多引用文档（{v0}）', { v0: backlinks.length - 8 })}</summary>
                  <div>{backlinks.slice(8).map(backlinkButton)}</div>
                </details>}
              </nav>
            )}
                  </OfficeMenu>
                )}
                {selected && <button type="button" className="office-command" aria-label={t('分享')} title={t('分享')}
                  onClick={() => setSharingDocument({ id: selected.id, title: selected.title })}><ShareNetwork size={18}/></button>}
                {!live && <>
                {canEdit && (
                  <button
                    type="submit"
                    className="office-command office-save-command" aria-label={t('保存文档')} title={t('保存文档')}
                    disabled={
                      busy ||
                      pendingSave ||
                      uncertainCreation ||
                      !title.trim() ||
                      (!dirty && !!selected)
                    }
                  >
                    {busy ? (
                      <Busy label={pending === 'read' ? t('读取中') : t('保存中')} />
                    ) : (
                      <>
                        <FloppyDisk size={19} />
                      </>
                    )}
                  </button>
                )}
                </>}
                <OfficeMenu label="文件操作" expanded={fileMenuOpen} onExpanded={setFileMenuOpen} icon={<DotsThree size={23} weight="bold"/>} className="office-file-menu">
                  <button type="button" className="text-button" onClick={() => { setFileMenuOpen(false); setFocusFile(true); }}><CornersOut size={16}/> {t('专注编辑')}</button>
                  <button type="button" className="text-button" onClick={() => { setFileMenuOpen(false); setFileCenter(true); }}>
                    <FolderOpen size={16}/> {t('打开文件')}
                  </button>
              {selected && canEdit && !live && (
                <DocumentHistory
                  key={ownerKey + selected.id}
                  document={selected}
                  canRestore={!dirty && !pendingSave && !busy && !conflict && !newerVersion}
                  onDraft={(snapshot) => {
                    if (!documentScope.current.canEdit || activeOwner.current !== ownerKey ||
                      documentScope.current.selectedId !== snapshot.id || saveLock.current ||
                      documentDrafts.get(actorId, project.id) || snapshot.version >= selected.version)
                      return false;
                    if (!updateDraft(snapshot)) return false;
                    setShowFormatting(!!snapshot.formatting?.paragraphs.length);
                    setEditorSession(value => value + 1);
                    setSheetSource(false);
                    setError(null);
                    return true;
                  }}
                />
              )}
              {selected && canEdit && !presentation && !projectSheet && !live && (
                <button type="button" className="text-button" disabled={dirty || busy || pendingSave || !!recoveryDraft || !!newerVersion}
                  onClick={() => setLiveId(selected.id)}>{t('实时共编')}</button>
              )}
              {selected && canEdit && !live && <label className="office-autosave">
                <input type="checkbox" checked={autoSave} onChange={e => setAutoSave(e.target.checked)} />
                {t('自动保存')}
              </label>}
                  {!live && <>
                {linkedDeck && <button type="button" className="text-button" disabled={busy || pendingSave}
                  onClick={() => void openLinkedDocument(linkedDeck.doc.id)}>{t('打开关联演示')}</button>}
                {selected && canEdit && !presentation && body.trim() && (!linkedDeck || dirty || linkedDeck.version !== selected.version) &&
                  <button type="button" className="button button-secondary"
                    disabled={busy || pendingSave || uncertainCreation || !!recoveryDraft || conflict || !!newerVersion}
                    onClick={() => void makePresentation()}>
                    {t(linkedDeck ? '从当前版本另建演示' : dirty ? '保存并制作演示' : '制作汇报演示')}
                  </button>}
                {onPublishDocument && selected && canEdit && !dirty && <button type="button" className="text-button" disabled={busy || pendingSave} onClick={()=>onPublishDocument(selected)}>{t('发布到作品社区')}</button>}
                {onUseDocument && selected && canEdit && !dirty && (
                  <button type="button" className="text-button" disabled={busy || pendingSave}
                    onClick={() => onUseDocument(selected)}>{t('用此文档与 AI 创作')}</button>
                )}
                {onOpenAccount && <button type="button" className="text-button" onClick={onOpenAccount}>{t('账号与使用')}</button>}
                <ExportContent key={selected?.id ?? ownerKey} onExported={() => setFileMenuOpen(false)} title={title} body={body} formatting={formatting}
                  formats={presentation ? ['pptx', 'pdf', 'html'] : projectSheet ? ['docx', 'pptx', 'xlsx', 'svg', 'png'] : undefined}
                  captureCover={presentation ? undefined : captureCover} />
                {dirty && retainedDraft && (
                  <button type="button" className="button button-secondary" onClick={exportDraft}>
                    <DownloadSimple size={16} aria-hidden />
                    {t('导出草稿')}
                  </button>
                )}
                  </>}
                </OfficeMenu>
              </div>
            </header>
            {live && selected ? <Suspense fallback={<Busy label={t('正在连接共编')} />}>
              <LiveDocumentEditor key={ownerKey + selected.id} document={selected} actorId={actorId} projectId={project.id}
                sources={docs} onReference={openReference} onOpenDocument={(id, heading) => void openLinkedDocument(id, heading)} focusHeading={jumpHeading}
                readOnly={!canEdit} onCloud={updateLiveDocument} onPending={setLivePending}
                onClose={recovery => {
                  if (recovery && !updateDraft({ ...recovery, title: currentDraft.current.title })) return false;
                  setLiveId(null);
                  setLivePending(false);
                  setShowFormatting(true);
                  setEditorSession(value => value + 1);
                  setError(null);
                  return true;
                }} />
            </Suspense>
            : presentation ? <PresentationEditor key={ownerKey + ':' + editorSession} document={presentation} title={title} projectId={project.id} sources={docs}
              readOnly={!canEdit || pending === 'read'} onChange={value => updateDraft({ title: currentDraft.current.title, body: value, formatting: null })} />
            : projectSheet && !sheetSource ? <ProjectSheetEditor key={ownerKey + ':' + editorSession} sheet={projectSheet} title={title}
              onOpenReport={id=>void openLinkedDocument(id)}
              onGridReady={input => { if (focusNewBody.current) { focusNewBody.current=false; input.focus(); } }}
              destination={selected && actorId && !dirty && !busy && !pendingSave && !newerVersion && !conflict
                ? { documentId:selected.id, version:selected.version, actorId, saved:receiveFormDocument } : undefined}
              chart={formatting?.layout?.chart ?? 'bar'} onChart={chart => updateDraft({...currentDraft.current,
                formatting: withDocumentLayout(formatting, {...(formatting?.layout ?? defaultLayout), chart})})}
              onSource={()=>setSheetSource(true)} readOnly={!canEdit || pending === 'read'}
              onChange={value => updateDraft({...currentDraft.current,body:value})}/>
            : <>
              {projectSheet && <button type="button" className="text-button document-format-toggle"
                onClick={() => setSheetSource(false)}>{t('工作表')}</button>}
              {sampleOpen && canEdit && !projectSheet && <SampleFormatDialog body={body} format={formatting}
                sources={docs.filter(doc => doc.id !== selected?.id && !readPresentation(doc.body) && !readProjectSheet(doc.body))}
                onClose={()=>setSampleOpen(false)} onApply={format=>{const accepted=updateDraft({...currentDraft.current,formatting:format});if(accepted)setShowFormatting(true);return accepted;}}/>}
              <DocumentComposer toolsHost={documentTools} onSample={!projectSheet && canEdit ? ()=>setSampleOpen(true) : undefined} key={`composer-${editorSession}`} body={body} title={title} formatting={formatting}
                insertTools={!projectSheet && canEdit ? <OfficeInsert key={editorSession} projectId={project.id} captureCover={captureCover}
                  documents={docs.filter(doc => doc.id !== selected?.id)} onInsert={insertOfficeBlock} /> : undefined}
                onReference={openReference}
                onOpenDocument={(id, heading) => void openLinkedDocument(id, heading)}
                readOnly={!canEdit || pending === 'read'}
                onChange={(value, nextFormat) => updateDraft({ title: currentDraft.current.title, body:value, formatting:nextFormat })}
                onRich={!showFormatting && !formatting?.paragraphs.length && !projectSheet ? () => setShowFormatting(true) : undefined}
                richEditor={(showFormatting || !!formatting?.paragraphs.length) && <Suspense fallback={<Busy label={t('读取中')} />}>
                  <RichDocumentEditor body={body} formatting={formatting} focusOnCreate={focusNewBody.current} readOnly={!canEdit || pending === 'read'} onReference={openReference}
                    onInsertReady={insert => { insertInRichText.current = insert; }}
                    documents={linkTargets} onOpenDocument={(id, heading) => void openLinkedDocument(id, heading)} focusHeading={jumpHeading}
                    onChange={next => updateDraft({...next, title:currentDraft.current.title})}/>
                </Suspense> || undefined}
              />
            </>}
            {!live && (newerVersion || conflict) && (
              <div className="document-conflict">
                <span>{t('云端已有更新。当前文字已保留，读取前可先复制需要的内容。')}</span>
                <button
                  type="button"
                  className="text-button"
                  disabled={busy || pendingSave}
                  onClick={() => void readLatest()}
                >
                  <ArrowClockwise size={15} />
                  {t('读取最新版本')}
                </button>
              </div>
            )}
            <InlineError message={error} />
            {sharingDocument && (
              <Suspense fallback={null}>
                <ShareDialog documentId={sharingDocument.id} title={sharingDocument.title} onClose={() => setSharingDocument(null)} />
              </Suspense>
            )}
          </form>
        ) : (
          <div className="surface document-placeholder" hidden={docs.length > 0}>
            <EmptyState
              icon={<NotePencil size={34} />}
              title={docs.length ? t('选择文档') : t('创建第一份文档')}
              description={!docs.length && !canEdit ? t('团队保存文档后，你可以在这里阅读。') : undefined}
              action={
                canEdit && !recoveryDraft ? (
                  <button className="button button-secondary" onClick={() => choose(null)}>
                    <Plus size={17} />
                    {t('新建文档')}
                  </button>
                ) : undefined
              }
            />
          </div>
        )}
      </div>
    </div></OfficeSurface>
  );
}
