/**
 * Every project gets an identity colour (PARSEC-T-16.2): the dot in the sidebar, its tile on the project header, and
 * later its blocks on the Schedule. Picked from eight theme-aware slots (--project-1…8 in index.css) by project id,
 * so a project keeps its colour without storing one.
 */
export function projectColour(id: number): string {
  return `rgb(var(--project-${(((id - 1) % 8) + 8) % 8 + 1}))`;
}

/** The same colour at an alpha, for tiles and tints. */
export function projectTint(id: number, alpha: number): string {
  return `rgb(var(--project-${(((id - 1) % 8) + 8) % 8 + 1}) / ${alpha})`;
}
