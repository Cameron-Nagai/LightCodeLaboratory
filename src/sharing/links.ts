import { createContext } from 'react';
import { diagramLink, diagramToken, maxLinks, type DiagramView } from './schema';

export interface SharingAccount {
  userId: string;
  getToken: () => Promise<string | null>;
}

export const SharingContext = createContext<{ account?: SharingAccount; signIn?: () => void }>({});
const base = import.meta.env.BASE_URL;

export function diagramUrl(id: string) {
  // A URL fragment stays out of HTTP paths, referrers and Web Analytics paths.
  return `${window.location.origin}${base}share#${id}`;
}

async function ownerRequest(account: SharingAccount, init: RequestInit) {
  const token = await account.getToken();
  if (!token) throw new Error('Sign in again to manage diagram links.');
  const response = await fetch(`${base}api/diagram-links`, {
    ...init, credentials: 'omit', redirect: 'error', cache: 'no-store',
    headers: { ...init.headers, Authorization: `Bearer ${token}`, 'X-Workspace-User': account.userId },
  });
  if (response.status === 409) throw new Error('Wait for this project to finish saving to your account, then try again.');
  if (response.status === 429) throw new Error(`You have ${maxLinks} active links. Revoke an old link in Account > Shared diagrams.`);
  if (response.status === 413) throw new Error('This image is too large to host. Share the PNG file instead.');
  if (response.status === 401 || response.status === 403) throw new Error('Sign in again to manage diagram links.');
  if (!response.ok && !(init.method === 'DELETE' && response.status === 404)) {
    throw new Error('Diagram links are unavailable. Please try again.');
  }
  return response;
}

export async function createDiagramLink(account: SharingAccount, projectId: string, view: DiagramView, image: Blob) {
  const response = await ownerRequest(account, {
    method: 'POST', body: image,
    headers: { 'Content-Type': 'image/png', 'X-Diagram-Project': encodeURIComponent(projectId), 'X-Diagram-View': view },
  });
  return diagramLink.parse(await response.json());
}

export async function listDiagramLinks(account: SharingAccount, signal: AbortSignal) {
  const response = await ownerRequest(account, { method: 'GET', signal });
  return diagramLink.array().parse(await response.json());
}

export async function revokeDiagramLink(account: SharingAccount, id: string) {
  await ownerRequest(account, { method: 'DELETE', headers: { 'X-Diagram-Token': id } });
}

export async function loadSharedImage(id: string, signal: AbortSignal): Promise<Blob | undefined> {
  if (!diagramToken.safeParse(id).success) return undefined;
  const response = await fetch(`${base}api/shared-diagram`, {
    signal, headers: { 'X-Diagram-Token': id }, credentials: 'omit',
    cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error',
  });
  if (response.status === 404) return undefined;
  if (!response.ok || response.headers.get('Content-Type') !== 'image/png') throw new Error('Image unavailable');
  return response.blob();
}
