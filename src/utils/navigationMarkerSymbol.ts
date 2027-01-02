import type { NavigationMarkerStyle } from './navigationPresentation';

const SVG_NS = 'http://www.w3.org/2000/svg';

function appendPath(svg: SVGSVGElement, d: string, fill = 'currentColor'): void {
  const path = svg.ownerDocument.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', fill);
  path.setAttribute('stroke', '#ffffff');
  path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
}

function appendCircle(
  svg: SVGSVGElement,
  cx: number,
  cy: number,
  radius: number,
  fill = 'currentColor',
): void {
  const circle = svg.ownerDocument.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('cx', String(cx));
  circle.setAttribute('cy', String(cy));
  circle.setAttribute('r', String(radius));
  circle.setAttribute('fill', fill);
  circle.setAttribute('stroke', '#ffffff');
  circle.setAttribute('stroke-width', '1.8');
  svg.appendChild(circle);
}

/** Construit une icône SVG locale à partir de formes statiques, sans HTML externe. */
export function createNavigationMarkerSymbol(
  style: NavigationMarkerStyle,
  documentRef: Document = document,
): SVGSVGElement {
  const svg = documentRef.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 40 40');
  svg.setAttribute('width', '40');
  svg.setAttribute('height', '40');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('aria-hidden', 'true');

  switch (style) {
    case 'car':
      appendPath(svg, 'M8 16 L11 8 Q12 6 14 6 H26 Q28 6 29 8 L32 16 L35 18 V31 H5 V18 Z');
      appendPath(svg, 'M13 10 H27 L29 16 H11 Z', '#dff7f5');
      appendCircle(svg, 11, 30, 3.2, '#0f172a');
      appendCircle(svg, 29, 30, 3.2, '#0f172a');
      break;
    case 'motorcycle':
      appendCircle(svg, 9, 29, 4, '#0f172a');
      appendCircle(svg, 31, 29, 4, '#0f172a');
      appendPath(svg, 'M9 29 L16 20 L23 27 H31 L25 18 H18 L14 24 H10 Z');
      appendCircle(svg, 21, 10, 4);
      appendPath(svg, 'M20 14 L16 21 L23 22 L27 17 L32 18');
      break;
    case 'cyclist':
      appendCircle(svg, 8, 30, 5, 'none');
      appendCircle(svg, 32, 30, 5, 'none');
      appendPath(svg, 'M8 30 L17 19 L24 30 H8 L20 24 L32 30 M17 19 L14 14 H10 M24 30 L28 19 H32');
      appendCircle(svg, 20, 10, 3.5);
      appendPath(svg, 'M19 14 L16 20 L23 22 L26 17');
      break;
    case 'pedestrian':
      appendCircle(svg, 20, 8, 4);
      appendPath(svg, 'M17 14 H23 L26 22 L23 24 L25 34 H21 L20 27 L18 34 H14 L17 23 L14 20 Z');
      appendPath(svg, 'M16 17 L10 23 M24 17 L30 22', 'none');
      break;
    case 'classic':
    default:
      appendPath(svg, 'M20 2 L37 37 L20 29 L3 37 Z');
      break;
  }

  return svg;
}
