/* ==========================================================================
   NRK Nedlaster – SVG-ikoner
   Faste, klarerte SVG-ikoner. Ingen brukerdata går inn i disse strengene.
   Ikonene er tegnet for NRK Nedlaster; mønsteret med ett ikonkart er hentet
   fra HolyArrs (https://github.com/HolyArrs/HolyArrs), AGPL-3.0.
   ========================================================================== */

export const svgWrap = (body) =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;

export const ICONS = {
  search: svgWrap('<circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 4.5 4.5"/>'),
  arrowRight: svgWrap('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  arrowLeft: svgWrap('<path d="M19 12H5M11 6l-6 6 6 6"/>'),
  play: svgWrap('<path d="M8 5.4v13.2L19 12 8 5.4Z" fill="currentColor" stroke="none"/>'),
  download: svgWrap('<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>'),
  check: svgWrap('<path d="M5 12.6l4.2 4.2L19 7"/>'),
  x: svgWrap('<path d="M6 6l12 12M18 6 6 18"/>'),
  link: svgWrap('<path d="M10.5 13.5a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1.6 1.6"/><path d="M13.5 10.5a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1.6-1.6"/>'),
  folder: svgWrap('<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7.5Z"/>'),
  film: svgWrap('<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M7.5 5v14M16.5 5v14M3 10h4.5M3 14h4.5M16.5 10H21M16.5 14H21"/>'),
  clock: svgWrap('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  captions: svgWrap('<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M10 10.4a2.2 2.2 0 1 0 0 3.2M16.5 10.4a2.2 2.2 0 1 0 0 3.2"/>'),
  monitor: svgWrap('<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M8 20.5h8M12 16.5v4"/>'),
  alert: svgWrap('<path d="M12 4.5 21 19.5H3L12 4.5Z"/><path d="M12 10v4.2M12 17.2h.01"/>'),
  info: svgWrap('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>'),
  refresh: svgWrap('<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16m0 4v-4h-4"/>'),
  trash: svgWrap('<path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.8 12a1.7 1.7 0 0 0 1.7 1.5h6a1.7 1.7 0 0 0 1.7-1.5l.8-12M10 11v5.5M14 11v5.5"/>'),
  inbox: svgWrap('<path d="M4 13.5 6.3 6a2 2 0 0 1 1.9-1.4h7.6A2 2 0 0 1 17.7 6L20 13.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-4.5Z"/><path d="M4 13.5h4l1.2 2.2h5.6l1.2-2.2h4"/>'),
  layers: svgWrap('<path d="M12 3.5 3.5 8 12 12.5 20.5 8 12 3.5Z"/><path d="M3.5 12.5 12 17l8.5-4.5M3.5 16.5 12 21l8.5-4.5"/>'),
  external: svgWrap('<path d="M14 4h6v6M20 4l-8.5 8.5M10 6H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/>'),
  chevronDown: svgWrap('<path d="m6 9 6 6 6-6"/>'),
  loader: svgWrap('<path d="M12 3a9 9 0 1 0 9 9"/>'),
  cast: svgWrap('<path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h11A2.5 2.5 0 0 1 20 8.5v7a2.5 2.5 0 0 1-2.5 2.5h-3.5"/><path d="M4 13.2a6.3 6.3 0 0 1 6.3 6.3M4 16.9a2.6 2.6 0 0 1 2.6 2.6M4 20.4h.01"/>'),
  pause: svgWrap('<rect x="6.5" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/>'),
  skipBack: svgWrap('<path d="M11 6 5 12l6 6V6Z" fill="currentColor" stroke="none"/><path d="M19 6 13 12l6 6V6Z" fill="currentColor" stroke="none"/>'),
  skipForward: svgWrap('<path d="M13 6l6 6-6 6V6Z" fill="currentColor" stroke="none"/><path d="M5 6l6 6-6 6V6Z" fill="currentColor" stroke="none"/>'),
  volume: svgWrap('<path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4Z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>'),
  mute: svgWrap('<path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4Z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>'),
  stop: svgWrap('<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>'),
  listPlus: svgWrap('<path d="M4 6h10M4 11h10M4 16h7"/><path d="M18 11v7M14.5 14.5h7"/>'),
  queue: svgWrap('<path d="M4 6h10M4 11h10M4 16h7"/><path d="M18 11v7M14.5 14.5h7"/>'),
};

export function svgIcon(name) {
  const template = document.createElement('template');
  template.innerHTML = ICONS[name] || '';
  const svg = template.content.firstElementChild;
  if (svg) {
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
  }
  return svg;
}
