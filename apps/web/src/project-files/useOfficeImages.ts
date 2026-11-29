import { useCallback, useRef, useState } from 'react';
import { api } from '../lib/api';
import type { Asset } from '../lib/types';

export function useOfficeImages(projectId: string) {
  const [view, setView] = useState<{ projectId: string; assets: Asset[] }>();
  const pending = useRef<{ projectId: string; uploaded: Map<string, Asset> } | null>(null);

  const loadAssets = useCallback(
    async (signal: AbortSignal) => {
      const request = { projectId, uploaded: new Map<string, Asset>() };
      pending.current = request;
      try {
        const { assets } = await api<{ assets: Asset[] }>('/projects/' + projectId, { signal });
        if (signal.aborted || pending.current !== request) return;
        setView({
          projectId,
          assets: [
            ...request.uploaded.values(),
            ...assets.filter((a) => !request.uploaded.has(a.id)),
          ],
        });
      } finally {
        if (pending.current === request) pending.current = null;
      }
    },
    [projectId],
  );

  const addAsset = useCallback(
    (asset: Asset) => {
      if (asset.projectId !== projectId) return;
      if (pending.current?.projectId === projectId) pending.current.uploaded.set(asset.id, asset);
      setView((previous) => ({
        projectId,
        assets: [
          asset,
          ...(previous?.projectId === projectId
            ? previous.assets.filter((a) => a.id !== asset.id)
            : []),
        ],
      }));
    },
    [projectId],
  );

  return { assets: view?.projectId === projectId ? view.assets : [], loadAssets, addAsset };
}
