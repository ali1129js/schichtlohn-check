import { describe, expect, it, vi } from "vitest";
import { decryptBackup, encryptBackup, isEncryptedBackup } from "@/lib/encryptedBackup";
import { exportJson, importJson } from "@/lib/storage";
import { emptyData } from "@/lib/model";

const passphrase = "correct horse battery";

describe("SL-40 encrypted backup", () => {
  it("round trips a backup", async () => {
    const plain = exportJson(emptyData());
    const encrypted = await encryptBackup(plain, passphrase);
    expect(isEncryptedBackup(encrypted)).toBe(true);
    const opened = await decryptBackup(encrypted, passphrase);
    expect(opened.ok).toBe(true);
    if (opened.ok) expect(opened.text).toBe(plain);
  });

  it("uses a different salt and IV for every export", async () => {
    const plain = exportJson(emptyData());
    const a = JSON.parse(await encryptBackup(plain, passphrase)) as { salt: string; iv: string };
    const b = JSON.parse(await encryptBackup(plain, passphrase)) as { salt: string; iv: string };
    expect(a.salt).not.toBe(b.salt);
    expect(a.iv).not.toBe(b.iv);
  });

  it("does not leave readable pay data in the file", async () => {
    const data = emptyData();
    data.settings.baseRate = 15.67;
    const encrypted = await encryptBackup(exportJson(data), passphrase);
    expect(encrypted).not.toContain("15.67");
    expect(encrypted).not.toContain("baseRate");
    expect(encrypted).not.toContain(passphrase);
  });

  it("rejects a wrong passphrase and a modified file with one error", async () => {
    const encrypted = await encryptBackup(exportJson(emptyData()), passphrase);
    const wrong = await decryptBackup(encrypted, "wrong passphrase!");
    expect(wrong).toEqual({ ok: false, error: "The passphrase is wrong or the file was changed." });
    const parsed = JSON.parse(encrypted) as { ciphertext: string };
    parsed.ciphertext = parsed.ciphertext.slice(0, -4) + "AAAA";
    const tampered = await decryptBackup(JSON.stringify(parsed), passphrase);
    expect(tampered.ok).toBe(false);
    if (!tampered.ok) expect(tampered.error).toBe("The passphrase is wrong or the file was changed.");
  });

  it("rejects unreasonable iteration counts before decryption", async () => {
    const parsed = JSON.parse(await encryptBackup(exportJson(emptyData()), passphrase)) as { iterations: number };
    parsed.iterations = 10;
    const result = await decryptBackup(JSON.stringify(parsed), passphrase);
    expect(result.ok).toBe(false);
  });

  it("still imports an old plain backup", () => {
    const result = importJson(exportJson(emptyData()));
    expect(result.ok).toBe(true);
    expect(isEncryptedBackup(exportJson(emptyData()))).toBe(false);
  });

  it("does not make network requests", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await encryptBackup(exportJson(emptyData()), passphrase);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
