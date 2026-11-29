import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { t } from '../i18n';

export function OfficeMenu({
  label,
  icon,
  children,
  className = '',
  expanded,
  onExpanded,
}: {
  label: string;
  icon: ReactNode;
  children: ReactNode;
  className?: string;
  expanded?: boolean;
  onExpanded?: (value: boolean) => void;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = expanded ?? localOpen;
  const setOpen = onExpanded ?? setLocalOpen;
  const root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !document.querySelector('dialog[open], .fc-dialog')
      ) {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, setOpen]);
  return (
    <div
      className={'office-menu ' + className}
      ref={root}
      onKeyDown={(event) => {
        if (
          open &&
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          !(event.target as HTMLElement).closest('[role=listbox]')
        ) {
          const dialog = (event.target as HTMLElement).closest('dialog[open], .fc-dialog');
          if (dialog && !dialog.contains(root.current)) return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        className="office-command"
        ref={trigger}
        type="button"
        title={t(label)}
        aria-label={t(label)}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {icon}
      </button>
      <div id={id} className="office-menu-content" hidden={!open}>
        {children}
      </div>
    </div>
  );
}
