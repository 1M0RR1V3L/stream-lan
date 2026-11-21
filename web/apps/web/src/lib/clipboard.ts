// The textarea must be in the document and selected for execCommand to see it.
function legacyCopy(text: string): boolean {
  const area = document.createElement("textarea");

  area.value = text;
  area.readOnly = true;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();

  try {
    // Deprecated, but the only way to copy outside a secure context.
    // oxlint-disable-next-line typescript/no-deprecated
    return document.execCommand("copy");
  } finally {
    area.remove();
  }
}

/** Resolves to whether the text reached the clipboard. */
export async function copyText(text: string): Promise<boolean> {
  // navigator.clipboard is undefined on plain HTTP, which is how a host who opened the
  // page at a LAN address, and every viewer, sees it.
  if (!window.isSecureContext) {
    return legacyCopy(text);
  }

  try {
    await navigator.clipboard.writeText(text);

    return true;
  } catch {
    return legacyCopy(text);
  }
}

/** Resolves to the clipboard text, or "" when the browser cannot or will not share it. */
export async function pasteText(): Promise<string> {
  // Unlike copying, reading has no legacy fallback outside a secure context.
  if (!window.isSecureContext) {
    return "";
  }

  try {
    return await navigator.clipboard.readText();
  } catch {
    return "";
  }
}
