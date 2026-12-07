import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Favicon } from "./Favicon";
import { normalizeUrl, type Board, type Item } from "./model";
import { AUTO_LOCK_MS, type Vault } from "./useVault";
import {
  generatePassword,
  hostOf,
  MIN_MASTER_PASSWORD_LENGTH,
  parseSealedVault,
  WrongPasswordError,
  type Login,
} from "./vault";

const CLIPBOARD_CLEAR_MS = 30_000;

interface BookmarkRef {
  item: Item;
  label: string;
}

interface Props {
  vault: Vault;
  boards: readonly Board[];
  focusItemId: string | null;
  onFocusItem: (itemId: string | null) => void;
  onClose: () => void;
  notify: (message: string) => void;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function download(filename: string, contents: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function VaultPanel({ vault, boards, focusItemId, onFocusItem, onClose, notify }: Props) {
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const bookmarks = useMemo<BookmarkRef[]>(
    () =>
      boards.flatMap((board) =>
        board.categories.flatMap((category) =>
          category.items.map((item) => ({ item, label: `${board.name} › ${category.name} › ${item.name}` })),
        ),
      ),
    [boards],
  );

  return (
    <div className="vault-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="vault-panel" role="dialog" aria-modal="true" aria-labelledby="vault-title" ref={dialog}>
        <header className="vault-header">
          <h2 id="vault-title">Saved logins</h2>
          {vault.status === "unlocked" && (
            <button type="button" onClick={vault.lock}>
              Lock
            </button>
          )}
          <button type="button" className="icon-button" aria-label="Close saved logins" onClick={onClose}>
            ✕
          </button>
        </header>
        {vault.status === "none" && <SetupForm vault={vault} />}
        {vault.status === "locked" && <UnlockForm vault={vault} />}
        {vault.status === "unlocked" && (
          <UnlockedView
            vault={vault}
            bookmarks={bookmarks}
            focusItemId={focusItemId}
            onFocusItem={onFocusItem}
            notify={notify}
          />
        )}
      </div>
    </div>
  );
}

function SetupForm({ vault }: { vault: Vault }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (password.length < MIN_MASTER_PASSWORD_LENGTH) return setError(`Use at least ${MIN_MASTER_PASSWORD_LENGTH} characters.`);
    if (password !== confirm) return setError("The two passwords don't match.");
    setBusy(true);
    try {
      await vault.create(password);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <form className="vault-body vault-form" onSubmit={(event) => void submit(event)}>
      <p>
        Choose a master password. Your logins are encrypted with it in this browser and are never sent anywhere.
      </p>
      <p className="vault-warning">
        Nobody can reset or recover this password. If you forget it, the saved logins are gone for good.
      </p>
      <label>
        Master password
        <input
          type="password"
          autoFocus
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      <label>
        Type it again
        <input
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
        />
      </label>
      <p className="vault-hint">A short sentence of four or more random words is strong and easy to remember.</p>
      {error !== null && <p className="field-error">{error}</p>}
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Creating…" : "Create vault"}
      </button>
    </form>
  );
}

function UnlockForm({ vault }: { vault: Vault }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await vault.unlock(password);
    } catch (e) {
      setError(e instanceof WrongPasswordError ? e.message : errorText(e));
      setBusy(false);
    }
  };

  return (
    <form className="vault-body vault-form" onSubmit={(event) => void submit(event)}>
      <p>Enter your master password to see your saved logins.</p>
      <label>
        Master password
        <input
          type="password"
          autoFocus
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      {error !== null && <p className="field-error">{error}</p>}
      <button type="submit" className="primary" disabled={busy || password === ""}>
        {busy ? "Unlocking…" : "Unlock"}
      </button>
      <p className="vault-hint">Locks again after {AUTO_LOCK_MS / 60_000} minutes without activity.</p>
    </form>
  );
}

interface UnlockedProps {
  vault: Vault;
  bookmarks: readonly BookmarkRef[];
  focusItemId: string | null;
  onFocusItem: (itemId: string | null) => void;
  notify: (message: string) => void;
}

type Editing = { kind: "new"; draft: Login } | { kind: "edit"; draft: Login } | null;

function blankLogin(bookmark?: Item): Login {
  return {
    id: crypto.randomUUID(),
    site: bookmark?.name ?? "",
    url: bookmark?.url ?? "",
    username: "",
    password: "",
    notes: "",
    itemId: bookmark?.id ?? null,
    updatedAt: Date.now(),
  };
}

function UnlockedView({ vault, bookmarks, focusItemId, onFocusItem, notify }: UnlockedProps) {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Editing>(null);
  const [showSettings, setShowSettings] = useState(false);
  const focus = bookmarks.find((ref) => ref.item.id === focusItemId) ?? null;
  const focusHost = focus === null ? null : hostOf(focus.item.url);

  const shown = useMemo(() => {
    let list = vault.logins;
    if (focus !== null) {
      list = list.filter(
        (login) => login.itemId === focus.item.id || (focusHost !== null && hostOf(login.url) === focusHost),
      );
    }
    const q = query.trim().toLowerCase();
    if (q !== "") {
      list = list.filter((login) =>
        [login.site, login.url, login.username, login.notes].some((field) => field.toLowerCase().includes(q)),
      );
    }
    return [...list].sort((a, b) => a.site.localeCompare(b.site));
  }, [vault.logins, focus, focusHost, query]);

  // Opening logins from a link that has none goes straight to a new login for it.
  const autoOpened = useRef<string | null>(null);
  useEffect(() => {
    if (focus !== null && shown.length === 0 && editing === null && autoOpened.current !== focus.item.id) {
      autoOpened.current = focus.item.id;
      setEditing({ kind: "new", draft: blankLogin(focus.item) });
    }
  }, [focus, shown.length, editing]);

  const copy = async (value: string, what: string) => {
    try {
      await navigator.clipboard.writeText(value);
      notify(`${what} copied. The clipboard clears in ${CLIPBOARD_CLEAR_MS / 1000} seconds.`);
      setTimeout(() => {
        // Best effort: browsers only allow this while the page has focus.
        void navigator.clipboard.writeText("").catch(() => {});
      }, CLIPBOARD_CLEAR_MS);
    } catch {
      notify("This browser blocked copying. Use Show and copy it by hand.");
    }
  };

  const commit = async (draft: Login) => {
    const next = editing?.kind === "edit"
      ? vault.logins.map((login) => (login.id === draft.id ? draft : login))
      : [...vault.logins, draft];
    try {
      await vault.save(next);
      setEditing(null);
      notify(`Saved the login for ${draft.site || draft.username}.`);
    } catch (e) {
      notify(errorText(e));
    }
  };

  const remove = async (login: Login) => {
    if (!window.confirm(`Delete the saved login for ${login.site || login.username}? This can't be undone.`)) return;
    try {
      await vault.save(vault.logins.filter((other) => other.id !== login.id));
      setEditing(null);
    } catch (e) {
      notify(errorText(e));
    }
  };

  if (editing !== null) {
    return (
      <LoginEditor
        draft={editing.draft}
        isNew={editing.kind === "new"}
        bookmarks={bookmarks}
        onSave={(draft) => void commit(draft)}
        onCancel={() => setEditing(null)}
        onDelete={editing.kind === "edit" ? () => void remove(editing.draft) : null}
      />
    );
  }

  if (showSettings) {
    return <VaultSettings vault={vault} onDone={() => setShowSettings(false)} notify={notify} />;
  }

  return (
    <div className="vault-body">
      <div className="vault-toolbar">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search logins"
          aria-label="Search logins"
        />
        <button
          type="button"
          className="primary"
          onClick={() => setEditing({ kind: "new", draft: blankLogin(focus?.item) })}
        >
          + New login
        </button>
      </div>
      {focus !== null && (
        <p className="vault-filter">
          Showing logins for <strong>{focus.item.name}</strong>.{" "}
          <button type="button" className="link-button" onClick={() => onFocusItem(null)}>
            Show all
          </button>
        </p>
      )}
      {shown.length === 0 ? (
        <p className="vault-empty">
          {vault.logins.length === 0 ? "No saved logins yet." : "No logins match."}
        </p>
      ) : (
        <ul className="login-list">
          {shown.map((login) => (
            <LoginRow
              key={login.id}
              login={login}
              linked={bookmarks.find((ref) => ref.item.id === login.itemId) ?? null}
              onCopy={(value, what) => void copy(value, what)}
              onEdit={() => setEditing({ kind: "edit", draft: login })}
            />
          ))}
        </ul>
      )}
      <footer className="vault-footer">
        <span>
          {vault.logins.length} saved · locks after {AUTO_LOCK_MS / 60_000} idle minutes
        </span>
        <button type="button" className="subtle" onClick={() => setShowSettings(true)}>
          Vault settings
        </button>
      </footer>
    </div>
  );
}

function LoginRow({
  login,
  linked,
  onCopy,
  onEdit,
}: {
  login: Login;
  linked: BookmarkRef | null;
  onCopy: (value: string, what: string) => void;
  onEdit: () => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const label = login.site || hostOf(login.url) || "Untitled login";
  const href = normalizeUrl(login.url);

  return (
    <li className="login-row">
      <div className="login-title">
        <Favicon url={login.url} name={label} />
        <strong>{label}</strong>
        {href !== null && (
          <a href={href} target="_blank" rel="noopener noreferrer" className="login-open">
            Open
          </a>
        )}
        <button type="button" className="icon-button" aria-label={`Edit login for ${label}`} onClick={onEdit}>
          ✎
        </button>
      </div>
      <div className="login-field">
        <span className="login-label">Username</span>
        <span className="login-value">{login.username || "—"}</span>
        {login.username !== "" && (
          <button type="button" onClick={() => onCopy(login.username, "Username")}>
            Copy
          </button>
        )}
      </div>
      <div className="login-field">
        <span className="login-label">Password</span>
        <span className="login-value mono">{login.password === "" ? "—" : revealed ? login.password : "••••••••••"}</span>
        {login.password !== "" && (
          <>
            <button type="button" onClick={() => setRevealed(!revealed)} aria-pressed={revealed}>
              {revealed ? "Hide" : "Show"}
            </button>
            <button type="button" onClick={() => onCopy(login.password, "Password")}>
              Copy
            </button>
          </>
        )}
      </div>
      {linked !== null && <p className="login-meta">Linked to {linked.label}</p>}
      {login.notes !== "" && <p className="login-notes">{login.notes}</p>}
    </li>
  );
}

function LoginEditor({
  draft,
  isNew,
  bookmarks,
  onSave,
  onCancel,
  onDelete,
}: {
  draft: Login;
  isNew: boolean;
  bookmarks: readonly BookmarkRef[];
  onSave: (login: Login) => void;
  onCancel: () => void;
  onDelete: (() => void) | null;
}) {
  const [login, setLogin] = useState(draft);
  const [revealed, setRevealed] = useState(isNew);
  const set = (patch: Partial<Login>) => setLogin((current) => ({ ...current, ...patch }));
  const urlOk = login.url.trim() === "" || normalizeUrl(login.url) !== null;
  const empty = login.site.trim() === "" && login.username.trim() === "" && login.password === "";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!urlOk || empty) return;
    const url = login.url.trim() === "" ? "" : normalizeUrl(login.url)!;
    onSave({
      ...login,
      site: login.site.trim() || hostOf(url) || login.username.trim(),
      url,
      username: login.username.trim(),
      notes: login.notes.trim(),
      updatedAt: Date.now(),
    });
  };

  return (
    <form className="vault-body vault-form" onSubmit={submit}>
      <h3>{isNew ? "New login" : "Edit login"}</h3>
      <label>
        Site name
        <input autoFocus value={login.site} onChange={(event) => set({ site: event.target.value })} />
      </label>
      <label>
        Sign-in page
        <input
          value={login.url}
          onChange={(event) => set({ url: event.target.value })}
          placeholder="example.com/login"
          aria-invalid={!urlOk}
        />
      </label>
      <label>
        Username or email
        <input
          value={login.username}
          autoComplete="off"
          onChange={(event) => set({ username: event.target.value })}
        />
      </label>
      <label>
        Password
        <span className="password-input">
          <input
            type={revealed ? "text" : "password"}
            value={login.password}
            autoComplete="new-password"
            onChange={(event) => set({ password: event.target.value })}
          />
          <button type="button" onClick={() => setRevealed(!revealed)} aria-pressed={revealed}>
            {revealed ? "Hide" : "Show"}
          </button>
          <button
            type="button"
            onClick={() => {
              set({ password: generatePassword() });
              setRevealed(true);
            }}
          >
            Generate
          </button>
        </span>
      </label>
      <label>
        Linked bookmark
        <select
          value={login.itemId ?? ""}
          onChange={(event) => set({ itemId: event.target.value === "" ? null : event.target.value })}
        >
          <option value="">None</option>
          {bookmarks.map((ref) => (
            <option key={ref.item.id} value={ref.item.id}>
              {ref.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Notes
        <textarea rows={3} value={login.notes} onChange={(event) => set({ notes: event.target.value })} />
      </label>
      <div className="editor-actions">
        <button type="submit" className="primary" disabled={!urlOk || empty}>
          Save
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        {onDelete !== null && (
          <button type="button" className="danger subtle" onClick={onDelete}>
            Delete
          </button>
        )}
      </div>
    </form>
  );
}

function VaultSettings({ vault, onDone, notify }: { vault: Vault; onDone: () => void; notify: (m: string) => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const change = async (event: FormEvent) => {
    event.preventDefault();
    if (next !== confirm) return setError("The new passwords don't match.");
    setBusy(true);
    setError(null);
    try {
      await vault.changePassword(current, next);
      notify("Master password changed.");
      onDone();
    } catch (e) {
      setError(e instanceof WrongPasswordError ? "The current master password is wrong." : errorText(e));
      setBusy(false);
    }
  };

  const backup = () => {
    const sealed = vault.exportSealed();
    if (sealed === null) return;
    download(`linkboard-logins-encrypted-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(sealed, null, 2));
    notify("Downloaded an encrypted backup. It opens only with your master password.");
  };

  const restore = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    let sealed = null;
    try {
      sealed = parseSealedVault(JSON.parse(await file.text()));
    } catch {
      sealed = null;
    }
    if (sealed === null) return notify(`${file.name} is not a Linkboard logins backup.`);
    if (!window.confirm("Replace the saved logins in this browser with the backup? Logins saved here since that backup will be lost.")) {
      return;
    }
    try {
      vault.importSealed(sealed);
      notify("Backup restored. Unlock it with the master password it was saved with.");
    } catch (e) {
      notify(errorText(e));
    }
  };

  const destroy = () => {
    if (!window.confirm("Delete every saved login in this browser? This can't be undone.")) return;
    vault.destroy();
    notify("Saved logins deleted.");
  };

  return (
    <div className="vault-body">
      <button type="button" className="link-button" onClick={onDone}>
        ‹ Back to logins
      </button>
      <form className="vault-form" onSubmit={(event) => void change(event)}>
        <h3>Change master password</h3>
        <label>
          Current master password
          <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </label>
        <label>
          New master password
          <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </label>
        <label>
          Type the new one again
          <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        {error !== null && <p className="field-error">{error}</p>}
        <button type="submit" className="primary" disabled={busy || current === "" || next === ""}>
          Change password
        </button>
      </form>
      <section className="vault-form">
        <h3>Backup</h3>
        <p className="vault-hint">
          Logins live only in this browser. Clearing site data or switching browsers loses them, so keep an encrypted
          backup somewhere safe.
        </p>
        <div className="editor-actions">
          <button type="button" onClick={backup}>
            Download encrypted backup
          </button>
          <button type="button" onClick={() => fileInput.current?.click()}>
            Restore from backup
          </button>
          <input ref={fileInput} type="file" accept=".json" hidden onChange={(e) => void restore(e)} />
        </div>
      </section>
      <section className="vault-form">
        <h3>Delete vault</h3>
        <button type="button" className="danger" onClick={destroy}>
          Delete all saved logins
        </button>
      </section>
    </div>
  );
}
