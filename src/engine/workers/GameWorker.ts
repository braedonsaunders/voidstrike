/**
 * Game Worker entry point. Connects WorkerGame to the main thread.
 */

import { initializeDefinitions } from '../definitions/bootstrap';
import { collisionConfig } from '@/data/collisionConfig';
import { setWorkerDebugSettings } from '@/utils/debugLogger';
import { WorkerGame } from './WorkerGame';
import type { MainToWorkerMessage, WorkerToMainMessage } from './types';

let game: WorkerGame | null = null;

const post = (message: WorkerToMainMessage): void => self.postMessage(message);

function reportError(error: unknown): void {
  post({
    type: 'error',
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
}

async function handleMessage(message: MainToWorkerMessage): Promise<void> {
  if (message.type === 'init') {
    // Both must be loaded before the first tick or clients would simulate with
    // different values depending on download speed
    await Promise.all([initializeDefinitions(), collisionConfig.load()]);
    game = new WorkerGame(message.config, post, message.lockstep);
    post({ type: 'ready', step: 'init' });
    return;
  }
  if (message.type === 'setDebugSettings') {
    setWorkerDebugSettings(message.settings);
    return;
  }
  if (!game) throw new Error(`Received ${message.type} before init`);

  switch (message.type) {
    case 'loadTerrain':
      await game.loadTerrain(message.map);
      post({ type: 'ready', step: 'loadTerrain' });
      break;
    case 'spawnEntities':
      game.spawnInitialEntities(message.mapData);
      post({ type: 'ready', step: 'spawnEntities' });
      break;
    case 'start':
    case 'resume':
      game.start();
      break;
    case 'pause':
      game.stop();
      break;
    case 'startSpectating':
      game.startSpectating();
      break;
    case 'setGameSpeed':
      game.setGameSpeed(message.multiplier);
      break;
    case 'command':
      game.issueCommand(message.command);
      break;
    case 'setSelection':
      game.setSelection(message.entityIds);
      break;
    case 'setPerformanceCollection':
      game.setPerformanceCollection(message.enabled);
      break;
    case 'turn':
      game.receiveTurn(message.packet);
      break;
    case 'resendTurns':
      game.resendTurns(message.fromTick);
      break;
    case 'setInputDelay':
      game.setInputDelay(message.ticks);
      break;
    case 'playerLeft':
      game.removePlayer(message.playerId, message.atTick);
      break;
    case 'askKnownTurns':
      game.shareKnownTurns();
      break;
    case 'learnTurns':
      game.learnTurns(message.packets, message.departures);
      break;
    case 'finishHandover':
      game.finishHandover(message.gone);
      break;
    case 'spawnUnit':
      game.spawnUnit(message.unitType, message.x, message.y, message.playerId);
      break;
    case 'destroyEntity':
      game.destroyEntity(message.entityId);
      break;
    case 'debugAction':
      game.applyDebugAction(message.action);
      break;
  }
}

// Handled strictly in order: later messages must wait for terrain to finish loading
let queue: Promise<void> = Promise.resolve();
self.onmessage = (event: MessageEvent<MainToWorkerMessage>) => {
  queue = queue.then(() => handleMessage(event.data)).catch(reportError);
};

// Messages sent before this script had loaded would have been lost
post({ type: 'loaded' });

self.onerror = (event) => {
  reportError(typeof event === 'string' ? event : ((event as ErrorEvent).error ?? event));
};
