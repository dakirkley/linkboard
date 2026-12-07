import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

// Made-up credentials only.
const MASTER = "purple tiger eats cake";
const USERNAME = "demo-user@example.com";
const PASSWORD = "Fake-Pass-For-Testing-42";

function type(label: string | RegExp, value: string, root: HTMLElement = document.body) {
  fireEvent.change(within(root).getByLabelText(label), { target: { value } });
}

function panel() {
  return screen.getByRole("dialog", { name: "Saved logins" });
}

async function createVault() {
  fireEvent.click(screen.getByRole("button", { name: /^Logins/ }));
  type("Master password", MASTER, panel());
  type("Type it again", MASTER, panel());
  fireEvent.click(within(panel()).getByRole("button", { name: "Create vault" }));
  await within(panel()).findByRole("button", { name: "+ New login" }, { timeout: 10_000 });
}

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("saved logins", () => {
  it("creates a vault, saves a login, and stores only ciphertext", { timeout: 30_000 }, async () => {
    render(<App />);
    await createVault();

    fireEvent.click(within(panel()).getByRole("button", { name: "+ New login" }));
    type("Site name", "Example Bank", panel());
    type("Sign-in page", "example.com/login", panel());
    type("Username or email", USERNAME, panel());
    type("Password", PASSWORD, panel());
    fireEvent.click(within(panel()).getByRole("button", { name: "Save" }));

    await within(panel()).findByText("Example Bank");
    expect(within(panel()).getByText(USERNAME)).toBeTruthy();
    expect(within(panel()).queryByText(PASSWORD)).toBeNull(); // hidden until Show

    fireEvent.click(within(panel()).getByRole("button", { name: "Show" }));
    expect(within(panel()).getByText(PASSWORD)).toBeTruthy();

    fireEvent.click(within(panel()).getAllByRole("button", { name: "Copy" })[1]!);
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(PASSWORD));

    const stored = JSON.stringify({ ...localStorage });
    for (const secret of [USERNAME, PASSWORD, "Example Bank", "example.com/login", MASTER]) {
      expect(stored).not.toContain(secret);
    }
    expect(localStorage.getItem("linkboard:vault:v1")).toContain("AES-GCM");
  });

  it("locks, refuses a wrong master password, and unlocks with the right one", { timeout: 30_000 }, async () => {
    render(<App />);
    await createVault();
    fireEvent.click(within(panel()).getByRole("button", { name: "+ New login" }));
    type("Site name", "Example Mail", panel());
    type("Username or email", USERNAME, panel());
    fireEvent.click(within(panel()).getByRole("button", { name: "Save" }));
    await within(panel()).findByText("Example Mail");

    fireEvent.click(within(panel()).getByRole("button", { name: "Lock" }));
    expect(within(panel()).queryByText("Example Mail")).toBeNull();

    type("Master password", "not the right one", panel());
    fireEvent.click(within(panel()).getByRole("button", { name: "Unlock" }));
    await within(panel()).findByText(/doesn't unlock this vault/, undefined, { timeout: 10_000 });

    type("Master password", MASTER, panel());
    fireEvent.click(within(panel()).getByRole("button", { name: "Unlock" }));
    await within(panel()).findByText("Example Mail", undefined, { timeout: 10_000 });
  });

  it("saves a login from a bookmark and marks the bookmark", { timeout: 30_000 }, async () => {
    render(<App />);
    await createVault();
    fireEvent.click(within(panel()).getByRole("button", { name: "Close saved logins" }));

    fireEvent.click(screen.getByRole("button", { name: "Save a login for GitHub" }));
    // No logins for GitHub yet, so the form opens prefilled and linked.
    expect((within(panel()).getByLabelText("Site name") as HTMLInputElement).value).toBe("GitHub");
    expect((within(panel()).getByLabelText("Linked bookmark") as HTMLSelectElement).selectedOptions[0]!.text).toContain(
      "GitHub",
    );
    type("Username or email", USERNAME, panel());
    fireEvent.click(within(panel()).getByRole("button", { name: "Save" }));
    await within(panel()).findByText(/Linked to .*GitHub/);
    fireEvent.click(within(panel()).getByRole("button", { name: "Close saved logins" }));

    expect(screen.getByRole("button", { name: "Saved logins for GitHub (1)" })).toBeTruthy();
  });

  it("auto-locks after five idle minutes", { timeout: 30_000 }, async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    render(<App />);
    await createVault();
    expect(within(panel()).queryByRole("button", { name: "Unlock" })).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 1);
    });
    expect(await within(panel()).findByRole("button", { name: "Unlock" })).toBeTruthy();
  });
});
