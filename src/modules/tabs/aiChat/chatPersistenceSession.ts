import { CHAT_STORAGE_KEY, CHAT_SUMMARY_KEY } from "./helpers.js";

interface ChatStorage {
  set(key: string, value: unknown): Promise<unknown>;
  del(key: string): Promise<unknown>;
}

export interface ChatPersistenceToken {
  readonly privateMode: boolean;
}

export interface ChatPersistenceLease {
  readonly token: ChatPersistenceToken;
  readonly generation: number;
  readonly adapterGeneration: number;
}

interface ChatStorageCoordinator {
  queue: Promise<void>;
  generation: number;
  owners: Map<object, ChatPersistenceToken>;
}

const coordinators = new WeakMap<ChatStorage, ChatStorageCoordinator>();

function coordinatorFor(storage: ChatStorage): ChatStorageCoordinator {
  let coordinator = coordinators.get(storage);
  if (!coordinator) {
    coordinator = { queue: Promise.resolve(), generation: 0, owners: new Map() };
    coordinators.set(storage, coordinator);
  }
  return coordinator;
}

// Privacy admission and mutation ordering are shared by every session using the
// adapter. The adapter must await its underlying mutations, even on slow writes.
export function createChatPersistenceSession(storage: ChatStorage) {
  const coordinator = coordinatorFor(storage);
  const owner = {};
  let generation = 0;
  let committedToken: ChatPersistenceToken | null = null;
  const hasPrivateOwner = (): boolean =>
    [...coordinator.owners.values()].some(token => token.privateMode);
  const isCurrent = (lease: ChatPersistenceLease): boolean =>
    committedToken === lease.token && generation === lease.generation
    && coordinator.generation === lease.adapterGeneration
    && (lease.token.privateMode || !hasPrivateOwner());
  const enqueueMutation = (task: () => Promise<void>): Promise<void> => {
    const queued = coordinator.queue.then(task);
    coordinator.queue = queued.catch(() => {});
    return queued;
  };

  return {
    activate(token: ChatPersistenceToken): void {
      committedToken = token;
      generation += 1;
      coordinator.owners.set(owner, token);
      if (token.privateMode) coordinator.generation += 1;
    },
    invalidate(token: ChatPersistenceToken): void {
      if (committedToken === token) {
        if (token.privateMode) coordinator.generation += 1;
        coordinator.owners.delete(owner);
        committedToken = null;
        generation += 1;
      }
    },
    capture(token: ChatPersistenceToken): ChatPersistenceLease | null {
      return committedToken === token && (token.privateMode || !hasPrivateOwner())
        ? { token, generation, adapterGeneration: coordinator.generation }
        : null;
    },
    isCurrent,
    isCurrentToken(token: ChatPersistenceToken): boolean {
      return committedToken === token && (token.privateMode || !hasPrivateOwner());
    },
    barrier(): Promise<void> {
      return coordinator.queue;
    },
    clear(): Promise<void> {
      return enqueueMutation(async () => {
        await Promise.allSettled([storage.del(CHAT_STORAGE_KEY), storage.del(CHAT_SUMMARY_KEY)]);
      }).catch(() => {});
    },
    write(lease: ChatPersistenceLease, key: string, payload: unknown): Promise<void> {
      return enqueueMutation(async () => {
        if (!isCurrent(lease) || lease.token.privateMode) return;
        if (payload == null) await storage.del(key);
        else await storage.set(key, payload);
      });
    },
  };
}
