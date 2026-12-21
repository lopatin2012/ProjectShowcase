import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

function IconBase({ children, ...props }: IconProps) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

export function UserIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="8" r="3.6" />
      <path d="M4.8 19.4c.9-3.2 3.6-5 7.2-5s6.3 1.8 7.2 5" />
    </IconBase>
  );
}

export function LockIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="4.5" y="10.5" width="15" height="9.5" rx="2.7" />
      <path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" />
      <path d="M12 14.6v1.8" />
    </IconBase>
  );
}

export function EyeIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M2.8 12S6.2 5.8 12 5.8 21.2 12 21.2 12 17.8 18.2 12 18.2 2.8 12 2.8 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </IconBase>
  );
}

export function EyeOffIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M9.9 6.1c.7-.2 1.4-.3 2.1-.3 5.8 0 9.2 6.2 9.2 6.2a16.5 16.5 0 0 1-2.7 3.6" />
      <path d="M6.3 7.6A16 16 0 0 0 2.8 12s3.4 6.2 9.2 6.2c1.4 0 2.7-.4 3.8-.9" />
      <path d="M9.9 10a3 3 0 0 0 4.2 4.2" />
      <path d="m4 4 16 16" />
    </IconBase>
  );
}

export function ArrowRightIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4.5 12h14.5" />
      <path d="m13.5 6.5 5.5 5.5-5.5 5.5" />
    </IconBase>
  );
}

export function ArrowLeftIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M19.5 12H5" />
      <path d="m10.5 6.5-5.5 5.5 5.5 5.5" />
    </IconBase>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m5 12.5 4.4 4.3L19 7.2" />
    </IconBase>
  );
}

export function AlertIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.8v4.7" />
      <path d="M12 16.1h.01" strokeWidth="2.4" />
    </IconBase>
  );
}

export function ShieldIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 3.2 19 6v5.3c0 4.2-2.7 7.7-7 9.5-4.3-1.8-7-5.3-7-9.5V6l7-2.8Z" />
      <path d="m8.8 12.1 2.2 2.2 4.3-4.4" />
    </IconBase>
  );
}

export function PaperclipIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m8.2 12.8 6.1-6.1a3 3 0 0 1 4.2 4.2l-7.4 7.4a4.5 4.5 0 0 1-6.4-6.4l7.1-7.1a2.4 2.4 0 0 1 3.4 3.4l-6.5 6.5a1.2 1.2 0 0 1-1.7-1.7l5.9-5.9" />
    </IconBase>
  );
}

export function MailIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="3.2" y="5.2" width="17.6" height="13.6" rx="3" />
      <path d="m4.5 7.5 6.3 4.8a2 2 0 0 0 2.4 0l6.3-4.8" />
    </IconBase>
  );
}

export function SparkIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 3.5c.5 4.5 2.4 6.5 7 7-4.6.5-6.5 2.5-7 7-.5-4.5-2.4-6.5-7-7 4.6-.5 6.5-2.5 7-7Z" />
      <path d="M18.5 16.5c.2 1.7.9 2.4 2.5 2.6-1.6.2-2.3.9-2.5 2.6-.2-1.7-.9-2.4-2.5-2.6 1.6-.2 2.3-.9 2.5-2.6Z" />
    </IconBase>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </IconBase>
  );
}

export function XIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m6 6 12 12" />
      <path d="M18 6 6 18" />
    </IconBase>
  );
}

export function SettingsIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 13.5a1.7 1.7 0 0 0 .34 1.87l.06.06a2.05 2.05 0 1 1-2.9 2.9l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V19.7a2.05 2.05 0 1 1-4.1 0v-.09a1.7 1.7 0 0 0-1.1-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2.05 2.05 0 1 1-2.9-2.9l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H4.3a2.05 2.05 0 1 1 0-4.1h.09a1.7 1.7 0 0 0 1.56-1.1 1.7 1.7 0 0 0-.34-1.87L5.55 7.3a2.05 2.05 0 1 1 2.9-2.9l.06.06a1.7 1.7 0 0 0 1.87.34h.08a1.7 1.7 0 0 0 1.03-1.56V3.1a2.05 2.05 0 1 1 4.1 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2.05 2.05 0 1 1 2.9 2.9l-.06.06a1.7 1.7 0 0 0-.34 1.87v.08a1.7 1.7 0 0 0 1.56 1.03h.09a2.05 2.05 0 1 1 0 4.1h-.09a1.7 1.7 0 0 0-1.56 1.03Z" />
    </IconBase>
  );
}

export function LogoutIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M9.5 4.5H6.2A2.2 2.2 0 0 0 4 6.7v10.6a2.2 2.2 0 0 0 2.2 2.2h3.3" />
      <path d="M15.5 8.2 19.3 12l-3.8 3.8" />
      <path d="M19.2 12H9.5" />
    </IconBase>
  );
}

export function PencilIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m14.7 5.3 4 4" />
      <path d="M4.5 19.5 5.4 15 15.9 4.5a1.6 1.6 0 0 1 2.3 0l1.3 1.3a1.6 1.6 0 0 1 0 2.3L9 18.6l-4.5.9Z" />
    </IconBase>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4.5 7h15" />
      <path d="M9.3 7V5.2A1.2 1.2 0 0 1 10.5 4h3a1.2 1.2 0 0 1 1.2 1.2V7" />
      <path d="m6.5 7 .8 11.1A2 2 0 0 0 9.3 20h5.4a2 2 0 0 0 2-1.9L17.5 7" />
      <path d="M10.2 11v5.2" />
      <path d="M13.8 11v5.2" />
    </IconBase>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />
    </IconBase>
  );
}

export function FolderIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M3.5 7.2A2.2 2.2 0 0 1 5.7 5h3.6l2 2.2h7a2.2 2.2 0 0 1 2.2 2.2v7.4a2.2 2.2 0 0 1-2.2 2.2H5.7a2.2 2.2 0 0 1-2.2-2.2V7.2Z" />
    </IconBase>
  );
}

export function TaskIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="4.5" y="4.5" width="15" height="15" rx="4" />
      <path d="m8.5 12.2 2.3 2.3 4.7-4.8" />
    </IconBase>
  );
}

export function DownloadIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 4v11" />
      <path d="m7.8 11 4.2 4.2 4.2-4.2" />
      <path d="M5 19.5h14" />
    </IconBase>
  );
}

export function KeyIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="8.2" cy="15.8" r="3.8" />
      <path d="m11 13 8-8" />
      <path d="m15.8 8.2 2.2 2.2" />
      <path d="m13.5 10.5 1.8 1.8" />
    </IconBase>
  );
}

export function TagIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4.2 11.4V5.6A1.4 1.4 0 0 1 5.6 4.2h5.8l8.4 8.4-7.2 7.2-8.4-8.4Z" />
      <circle cx="8.6" cy="8.6" r="1.3" />
    </IconBase>
  );
}

export function CalendarIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="3.5" y="5.2" width="17" height="15.3" rx="3.2" />
      <path d="M3.5 9.6h17" />
      <path d="M8 3.5v3.2" />
      <path d="M16 3.5v3.2" />
      <path d="M8 13.2h.01" strokeWidth="2.4" />
      <path d="M12 13.2h.01" strokeWidth="2.4" />
      <path d="M16 13.2h.01" strokeWidth="2.4" />
      <path d="M8 16.8h.01" strokeWidth="2.4" />
      <path d="M12 16.8h.01" strokeWidth="2.4" />
    </IconBase>
  );
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m14.5 6.5-5.5 5.5 5.5 5.5" />
    </IconBase>
  );
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m9.5 6.5 5.5 5.5-5.5 5.5" />
    </IconBase>
  );
}

export function BellIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M6.2 9.8a5.8 5.8 0 0 1 11.6 0c0 3.4 1.2 4.8 1.8 5.5H4.4c.6-.7 1.8-2.1 1.8-5.5Z" />
      <path d="M9.8 18.2a2.3 2.3 0 0 0 4.4 0" />
    </IconBase>
  );
}

export function TransferIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="8.2" cy="8" r="3.2" />
      <path d="M2.8 19c.7-2.9 2.8-4.7 5.4-4.7 1.5 0 2.9.5 4 1.5" />
      <path d="M14.5 11h6" />
      <path d="m18 8.5 2.5 2.5-2.5 2.5" />
      <path d="M14.5 16h6" />
      <path d="m18 13.5 2.5 2.5-2.5 2.5" />
    </IconBase>
  );
}

export function PrintIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M7 8V4.5h10V8" />
      <rect x="4" y="8" width="16" height="8.5" rx="2.2" />
      <path d="M7 13h10v6.5H7z" />
      <path d="M16.6 11.2h.01" strokeWidth="2.4" />
    </IconBase>
  );
}

export function HistoryIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
      <path d="M4.5 4.8v4.4h4.4" />
      <path d="M12 8.2V12l2.7 1.7" />
    </IconBase>
  );
}
