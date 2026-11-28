export type OfficeLocation = { projectId: string; documentId: string };
const id = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function readOfficeLocation(hash: string): OfficeLocation | null {
  if (!hash.startsWith('#/studio?')) return null;
  const query = new URLSearchParams(hash.slice('#/studio?'.length));
  const projectId = query.get('project'),
    documentId = query.get('document');
  return projectId && documentId && id.test(projectId) && id.test(documentId)
    ? { projectId, documentId }
    : null;
}

export function rememberOfficeLocation(projectId: string, documentId: string) {
  if (location.hash !== '#/studio' && !readOfficeLocation(location.hash)) return;
  const hash = '#/studio?' + new URLSearchParams({ project: projectId, document: documentId });
  if (location.hash !== hash) history.replaceState(history.state, '', hash);
}
