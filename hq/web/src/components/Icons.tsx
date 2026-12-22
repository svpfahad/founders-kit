/* One set of quiet line icons: 16 px box, 1.5 stroke, current colour. All decorative (aria-hidden). */
import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement>;

function Icon({ children, size = 16, ...p }: P & { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...p}
    >
      {children}
    </svg>
  );
}

/* Navigation */
export const IconHome = (p: P) => (
  <Icon {...p}>
    <path d="M2.5 7.5 8 3l5.5 4.5" />
    <path d="M4 6.5V13h8V6.5" />
  </Icon>
);
export const IconOutreach = (p: P) => (
  <Icon {...p}>
    <path d="M13.5 2.5 2.5 7l4.5 2 2 4.5z" />
    <path d="M13.5 2.5 7 9" />
  </Icon>
);
export const IconChats = (p: P) => (
  <Icon {...p}>
    <path d="M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z" />
  </Icon>
);
export const IconTasks = (p: P) => (
  <Icon {...p}>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 5v3l2 1.5" />
  </Icon>
);
export const IconHealth = (p: P) => (
  <Icon {...p}>
    <path d="M1.5 8.5h3l1.5-4 3 8 1.5-4h4" />
  </Icon>
);

/* Controls */
export const IconSearch = (p: P) => (
  <Icon {...p}>
    <circle cx="7" cy="7" r="4.25" />
    <path d="m10.25 10.25 3.25 3.25" />
  </Icon>
);
export const IconBack = (p: P) => (
  <Icon {...p}>
    <path d="M9.5 3.5 5 8l4.5 4.5" />
  </Icon>
);
export const IconChevron = (p: P) => (
  <Icon {...p}>
    <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
  </Icon>
);
export const IconPlus = (p: P) => (
  <Icon {...p}>
    <path d="M8 3.5v9M3.5 8h9" />
  </Icon>
);
export const IconCheck = (p: P) => (
  <Icon {...p}>
    <path d="m3.5 8.5 3 3 6-7" />
  </Icon>
);
export const IconCross = (p: P) => (
  <Icon {...p}>
    <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />
  </Icon>
);
export const IconStop = (p: P) => (
  <Icon {...p}>
    <rect x="4.5" y="4.5" width="7" height="7" rx="1" />
  </Icon>
);
export const IconArrowUp = (p: P) => (
  <Icon {...p}>
    <path d="M8 13V3.5M4 7.5l4-4 4 4" />
  </Icon>
);

/* States */
export const IconCaution = (p: P) => (
  <Icon {...p}>
    <path d="M8 2.5 14 13H2z" />
    <path d="M8 6.5v3M8 11.25v.01" />
  </Icon>
);
export const IconInfo = (p: P) => (
  <Icon {...p}>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 7.5v3.5M8 5.25v.01" />
  </Icon>
);
export const IconProgress = (p: P) => (
  <Icon {...p}>
    <circle cx="8" cy="8" r="4.5" strokeDasharray="2 2.4" />
  </Icon>
);

/* Update kinds */
export const IconReply = (p: P) => (
  <Icon {...p}>
    <path d="M6.5 4 3 7.5 6.5 11" />
    <path d="M3 7.5h6a4 4 0 0 1 4 4V12" />
  </Icon>
);
export const IconBooked = (p: P) => (
  <Icon {...p}>
    <rect x="2.5" y="3.5" width="11" height="10" rx="1.5" />
    <path d="M2.5 6.5h11M5.5 2v2.5M10.5 2v2.5" />
    <path d="m6 10 1.5 1.5L10.5 8.5" />
  </Icon>
);
export const IconChanged = (p: P) => (
  <Icon {...p}>
    <path d="M3 5.5h9l-2.5-2.5" />
    <path d="M13 10.5H4l2.5 2.5" />
  </Icon>
);
export const IconBrief = (p: P) => (
  <Icon {...p}>
    <path d="M4 2.5h5.5L12 5v8.5H4z" />
    <path d="M6 8h4M6 10.5h4" />
  </Icon>
);
export const IconSent = (p: P) => (
  <Icon {...p}>
    <path d="M4.5 11.5 11.5 4.5M6 4.5h5.5V10" />
  </Icon>
);
export const IconDot = (p: P) => (
  <Icon {...p}>
    <circle cx="8" cy="8" r="2" />
  </Icon>
);
