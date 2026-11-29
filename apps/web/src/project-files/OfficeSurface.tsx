import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';

export function OfficeStatusSurface({
  target,
  children,
}: {
  target: HTMLElement | null;
  children: ReactNode;
}) {
  return target ? createPortal(children, target) : children;
}

export function OfficeSurface({
  editing,
  children,
  onStatusHost,
  visible = true,
}: {
  editing: boolean;
  visible?: boolean;
  children: ReactNode;
  onStatusHost?: (host: HTMLDivElement | null) => void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!editing) return;
    const workspace = document.querySelector<HTMLElement>('.studio-workspace');
    if (!workspace) return;
    const alreadyInert = workspace.inert;
    workspace.classList.add('office-underlay');
    workspace.inert = true;
    const frame = requestAnimationFrame(() => {
      if (
        document.activeElement === document.body &&
        !document.querySelector('dialog[open], .fc-dialog')
      )
        surface.current?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      workspace.inert = alreadyInert;
      workspace.classList.remove('office-underlay');
      if (document.activeElement === document.body)
        workspace
          .querySelector<HTMLElement>('.document-row[aria-pressed=true], .document-continue')
          ?.focus({ preventScroll: true });
    };
  }, [editing]);
  return editing
    ? createPortal(
        <div
          className="office-immersive-root"
          ref={surface}
          tabIndex={-1}
          hidden={!visible}
          inert={!visible}
          role="main"
          aria-label={t('文件编辑器')}
        >
          {children}
          <div className="office-activity-host" ref={onStatusHost} />
        </div>,
        document.body,
      )
    : children;
}
