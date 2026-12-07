import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  deleteSealedVault,
  deriveKey,
  loadSealedVault,
  MIN_MASTER_PASSWORD_LENGTH,
  saveSealedVault,
  seal,
  unlock as unlockSealed,
  type Login,
  type SealedVault,
  type VaultKey,
} from "./vault";

/** Locks the vault after this long with no keyboard, mouse or touch activity. */
export const AUTO_LOCK_MS = 5 * 60 * 1000;

export type VaultStatus = "none" | "locked" | "unlocked";

export interface Vault {
  status: VaultStatus;
  logins: Login[];
  create(password: string): Promise<void>;
  unlock(password: string): Promise<void>;
  lock(): void;
  save(logins: Login[]): Promise<void>;
  changePassword(current: string, next: string): Promise<void>;
  /** The encrypted file as stored, for an encrypted backup. */
  exportSealed(): SealedVault | null;
  /** Replaces the stored vault with an encrypted backup; it starts locked. */
  importSealed(sealed: SealedVault): void;
  destroy(): void;
}

export function useVault(): Vault {
  const [sealed, setSealed] = useState<SealedVault | null>(() => loadSealedVault());
  const [logins, setLogins] = useState<Login[] | null>(null);
  // The key lives only in this ref while unlocked; it is not extractable and is dropped on lock.
  const keyRef = useRef<VaultKey | null>(null);

  const status: VaultStatus = sealed === null ? "none" : logins === null ? "locked" : "unlocked";

  const lock = useCallback(() => {
    keyRef.current = null;
    setLogins(null);
  }, []);

  const persist = useCallback(async (key: VaultKey, next: Login[]) => {
    const nextSealed = await seal(key, next);
    if (!saveSealedVault(nextSealed)) throw new Error("This browser refused to save the vault (storage is blocked or full).");
    setSealed(nextSealed);
  }, []);

  const create = useCallback(
    async (password: string) => {
      if (password.length < MIN_MASTER_PASSWORD_LENGTH) {
        throw new Error(`Use at least ${MIN_MASTER_PASSWORD_LENGTH} characters.`);
      }
      const key = await deriveKey(password);
      await persist(key, []);
      keyRef.current = key;
      setLogins([]);
    },
    [persist],
  );

  const unlock = useCallback(
    async (password: string) => {
      if (sealed === null) throw new Error("There is no vault to unlock.");
      const result = await unlockSealed(sealed, password);
      keyRef.current = result.vaultKey;
      setLogins(result.logins);
    },
    [sealed],
  );

  const save = useCallback(
    async (next: Login[]) => {
      const key = keyRef.current;
      if (key === null) throw new Error("The vault locked. Unlock it and try again.");
      await persist(key, next);
      setLogins(next);
    },
    [persist],
  );

  const changePassword = useCallback(
    async (current: string, next: string) => {
      if (sealed === null || logins === null) throw new Error("Unlock the vault first.");
      if (next.length < MIN_MASTER_PASSWORD_LENGTH) throw new Error(`Use at least ${MIN_MASTER_PASSWORD_LENGTH} characters.`);
      await unlockSealed(sealed, current); // proves the current password
      const key = await deriveKey(next); // new salt too
      await persist(key, logins);
      keyRef.current = key;
    },
    [sealed, logins, persist],
  );

  const importSealed = useCallback(
    (next: SealedVault) => {
      if (!saveSealedVault(next)) throw new Error("This browser refused to save the vault (storage is blocked or full).");
      lock();
      setSealed(next);
    },
    [lock],
  );

  const destroy = useCallback(() => {
    deleteSealedVault();
    lock();
    setSealed(null);
  }, [lock]);

  // Auto-lock when idle, and whenever the page is being unloaded.
  useEffect(() => {
    if (status !== "unlocked") return;
    let timer = setTimeout(lock, AUTO_LOCK_MS);
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(lock, AUTO_LOCK_MS);
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const name of events) window.addEventListener(name, reset, { passive: true });
    window.addEventListener("pagehide", lock);
    return () => {
      clearTimeout(timer);
      for (const name of events) window.removeEventListener(name, reset);
      window.removeEventListener("pagehide", lock);
    };
  }, [status, lock]);

  // Another tab changed or deleted the vault: lock this one so it can't overwrite newer data.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== "linkboard:vault:v1") return;
      lock();
      setSealed(loadSealedVault());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [lock]);

  return {
    status,
    logins: logins ?? [],
    create,
    unlock,
    lock,
    save,
    changePassword,
    exportSealed: () => sealed,
    importSealed,
    destroy,
  };
}

/** What bookmark rows need: whether logins are open, and how to open them for a link. */
export interface VaultLinks {
  unlocked: boolean;
  linkedCount(itemId: string): number;
  openFor(itemId: string): void;
}

export const VaultLinksContext = createContext<VaultLinks>({
  unlocked: false,
  linkedCount: () => 0,
  openFor: () => {},
});

export const useVaultLinks = () => useContext(VaultLinksContext);
