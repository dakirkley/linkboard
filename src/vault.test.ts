import { describe, expect, it } from "vitest";
import {
  deriveKey,
  generatePassword,
  hostOf,
  parseSealedVault,
  seal,
  unlock,
  WrongPasswordError,
  type Login,
} from "./vault";

// Fewer rounds than production so the suite stays fast; the code path is the same.
const ITERATIONS = 100_000;

const sample: Login[] = [
  {
    id: "1",
    site: "Example",
    url: "https://example.com/login",
    username: "test-user",
    password: "not-a-real-password-123",
    notes: "made up for tests",
    itemId: "item-1",
    updatedAt: 1,
  },
];

describe("vault", () => {
  it("round-trips logins through encryption", async () => {
    const key = await deriveKey("correct horse battery staple", undefined, ITERATIONS);
    const sealed = await seal(key, sample);
    const { logins } = await unlock(sealed, "correct horse battery staple");
    expect(logins).toEqual(sample);
  });

  it("keeps nothing readable in the stored form", async () => {
    const key = await deriveKey("correct horse battery staple", undefined, ITERATIONS);
    const stored = JSON.stringify(await seal(key, sample));
    for (const secret of ["test-user", "not-a-real-password", "Example", "example.com", "made up"]) {
      expect(stored).not.toContain(secret);
    }
  });

  it("uses a fresh IV on every save", async () => {
    const key = await deriveKey("correct horse battery staple", undefined, ITERATIONS);
    const a = await seal(key, sample);
    const b = await seal(key, sample);
    expect(a.cipher.iv).not.toBe(b.cipher.iv);
    expect(a.data).not.toBe(b.data);
  });

  it("rejects a wrong master password", async () => {
    const key = await deriveKey("correct horse battery staple", undefined, ITERATIONS);
    const sealed = await seal(key, sample);
    await expect(unlock(sealed, "wrong horse battery staple")).rejects.toBeInstanceOf(WrongPasswordError);
  });

  it("rejects tampered data", async () => {
    const key = await deriveKey("correct horse battery staple", undefined, ITERATIONS);
    const sealed = await seal(key, sample);
    const bytes = atob(sealed.data).split("");
    bytes[0] = String.fromCharCode(bytes[0]!.charCodeAt(0) ^ 1);
    await expect(unlock({ ...sealed, data: btoa(bytes.join("")) }, "correct horse battery staple")).rejects.toBeInstanceOf(
      WrongPasswordError,
    );
  });

  it("validates vault files and refuses weak settings", async () => {
    const key = await deriveKey("correct horse battery staple", undefined, ITERATIONS);
    const sealed = await seal(key, sample);
    expect(parseSealedVault(JSON.parse(JSON.stringify(sealed)))).toEqual(sealed);
    expect(parseSealedVault({ ...sealed, kdf: { ...sealed.kdf, iterations: 10 } })).toBeNull();
    expect(parseSealedVault({ version: 1, boards: [] })).toBeNull();
    expect(parseSealedVault("nope")).toBeNull();
  });

  it("generates passwords of the requested length from the safe alphabet", () => {
    const password = generatePassword(24);
    expect(password).toHaveLength(24);
    expect(password).not.toMatch(/[O0Il1]/);
    expect(generatePassword()).not.toBe(generatePassword());
  });

  it("matches hosts without www", () => {
    expect(hostOf("https://www.Example.com/a")).toBe("example.com");
    expect(hostOf("nonsense")).toBeNull();
  });
});
