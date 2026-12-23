'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { findMap, useCustomMaps } from '@/data/maps';
import type { EditorMapData } from '@/editor/config/EditorConfig';
import { VOIDSTRIKE_EDITOR_CONFIG } from '@/editor/configs/voidstrike';
import { MapEditor } from '@/editor/core/MapEditor';
import { MapPreviewModal, type PreviewSettings } from '@/editor/core/MapPreviewModal';
import { createBlankMap, toEditorMap, toGameMap } from '@/editor/mapData';
import { loadEditorMapDataFromStorage, useGameSetupStore } from '@/store/gameSetupStore';

interface InitialMap {
  map: EditorMapData;
  isDirty: boolean;
}

async function isUnsaved(map: EditorMapData): Promise<boolean> {
  await useCustomMaps.getState().load();
  const saved = findMap(map.id);
  const describe = (data: EditorMapData): string => JSON.stringify(toGameMap(data));
  return !saved || describe(toEditorMap(saved)) !== describe(map);
}

/**
 * Opens the map named in the address, a new one with `?new=true`, or without
 * either the one that was just being test played.
 */
async function findInitialMap(id: string | null, isNew: boolean): Promise<InitialMap> {
  if (isNew) return { map: createBlankMap(), isDirty: false };
  if (id) {
    await useCustomMaps.getState().load();
    const map = findMap(id);
    if (map) return { map: toEditorMap(map), isDirty: false };
  } else {
    const map = await loadEditorMapDataFromStorage();
    if (map) return { map, isDirty: await isUnsaved(map) };
  }
  return { map: createBlankMap(), isDirty: false };
}

function Loading() {
  return (
    <main className="flex h-screen items-center justify-center bg-black text-void-400">
      Loading editor…
    </main>
  );
}

function EditorPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [initial, setInitial] = useState<InitialMap | null>(null);
  const [testMap, setTestMap] = useState<EditorMapData | null>(null);

  useEffect(() => {
    // The address changes while editing, which should not reload anything
    if (initial) return;
    let isStale = false;
    void findInitialMap(searchParams.get('map'), searchParams.get('new') === 'true').then(
      (found) => {
        if (!isStale) setInitial(found);
      }
    );
    return () => {
      isStale = true;
    };
  }, [initial, searchParams]);

  const handleMapChange = useCallback((id: string) => {
    const query = findMap(id) ? `?map=${encodeURIComponent(id)}` : '?new=true';
    window.history.replaceState(null, '', `/game/setup/editor${query}`);
  }, []);

  const launch = (settings: PreviewSettings): void => {
    if (!testMap) return;
    const setup = useGameSetupStore.getState();
    setup.reset();
    setup.setCustomMap(toGameMap(testMap));
    setup.setEditorMapData(testMap);
    setup.setEditorPreview(true);
    setup.setStartingResources(settings.startingResources);
    setup.setGameSpeed(settings.gameSpeed);
    setup.setFogOfWar(settings.fogOfWar);
    for (let count = 2; count < settings.numPlayers; count++) setup.addPlayerSlot();
    for (const { id, type } of useGameSetupStore.getState().playerSlots) {
      if (type === 'ai') setup.setPlayerSlotAIDifficulty(id, settings.aiDifficulty);
    }
    setup.startGame();
    router.push('/game');
  };

  if (!initial) return <Loading />;
  return (
    <>
      <MapEditor
        config={VOIDSTRIKE_EDITOR_CONFIG}
        initialMap={initial.map}
        isInitiallyDirty={initial.isDirty}
        onBack={() => router.push('/game/setup')}
        onPlay={setTestMap}
        onMapChange={handleMapChange}
      />
      {testMap && (
        <MapPreviewModal
          maxPlayers={testMap.objects.filter(({ type }) => type === 'main_base').length}
          onLaunch={launch}
          onCancel={() => setTestMap(null)}
        />
      )}
    </>
  );
}

export default function MapEditorPage() {
  return (
    <Suspense fallback={<Loading />}>
      <EditorPage />
    </Suspense>
  );
}
