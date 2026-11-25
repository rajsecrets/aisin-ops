// Structured data pieces, built the way tools/structured-data.py builds them, for the layouts' JSON-LD slot.

export type Crumb = readonly [name: string, url: string];

/** BreadcrumbList (structured-data.py breadcrumbs()): positions from 1, the last item is the page itself. */
export const breadcrumbList = (trail: readonly Crumb[]) => ({
  '@type': 'BreadcrumbList',
  '@id': `${trail[trail.length - 1][1]}#breadcrumb`,
  itemListElement: trail.map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })),
});
